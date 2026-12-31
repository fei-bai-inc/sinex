import { miniAdapter } from './mini.js'
import { createFrameQueue, type Frame, type Paint } from './renderer.js'
import { css } from './portable/css.js'

export type RowPart = 'view' | 'text'
type Field = { style: string; dy: number }
type Values = { id: number; y: number; [column: string]: string | number }

export function validateRowTemplate(parts: readonly RowPart[]) {
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    parts.length > 16 ||
    Array.from(parts).some((r) => r !== 'view' && r !== 'text')
  )
    throw new Error('A mini row template needs 1–16 passive view or text elements')
}

/** A hint, never a requirement. Repeat a matching suffix of passive elements
 * in paint order. All other elements keep the ordinary indexed template.
 * The row text, style, position and key always come from the actual scene. */
export function withRowTemplate(parts: readonly RowPart[]): typeof miniAdapter {
  validateRowTemplate(parts)
  const roles = [...parts]
  const width = roles.length
  return (page, platform, runtime, options = {}) => {
    if (options.dataFormat !== 'indexed' || !options.compact)
      throw new Error('Row templates require the compact indexed data format')
    const live = new Map<number, Paint>()
    const styles = new WeakMap<Paint, string>()
    let order: readonly number[] = []
    let previous = new Map<number, Paint>()
    let pattern: Field[] = []
    let rows: Values[] = []
    let patch: Record<string, unknown> = {}
    const rest = miniAdapter({ setData: (fields) => Object.assign(patch, fields) }, platform, runtime, {
      ...options,
      setDataMode: 'direct',
    })

    function write(frame: Frame, done?: () => void) {
      if (frame.order) order = frame.order
      for (const id of frame.removed) live.delete(id)
      for (const p of frame.changed) live.set(p.id, p)
      const at = (i: number) => live.get(order[i]!)!
      const fields: Field[] = []
      const records: Values[] = []
      let start = order.length
      // Compare each whole row to the final row. Never round or approximate
      // coordinates. A custom accessibility name or control stays in rest.
      scan: while (start >= width) {
        const base = start - width
        const { id, y } = at(base)
        const record: Values = { id, y }
        for (let i = 0; i < width; i++) {
          const p = at(base + i)
          if (
            p.role !== roles[i] ||
            p.disabled ||
            p.checked ||
            p.transitionMs ||
            p.label !== p.text ||
            (p.role === 'view' ? p.text !== '' : p.text === '')
          )
            break scan
          // A full-bleed background participates in the safe-area colour.
          if (
            base + i === 0 &&
            p.role === 'view' &&
            p.x === 0 &&
            p.y === 0 &&
            p.w >= frame.width &&
            p.h >= frame.height
          )
            break scan
          let style = styles.get(p)
          if (style === undefined) {
            style = css(p, true, true)
            styles.set(p, style)
          }
          const dy = p.y - y
          if (y + dy !== p.y) break scan
          if (!records.length) fields.push({ style, dy })
          else if (dy !== fields[i]!.dy || style !== fields[i]!.style) break scan
          if (p.role === 'text') record['t' + i] = p.text
        }
        records.push(record)
        start = base
      }
      if (records.length < 3) {
        records.length = fields.length = 0
        start = order.length
      }
      records.reverse()

      // A node can move between the two templates without appearing in
      // frame.changed. Diff membership independently of the renderer.
      const prefix = order.slice(0, start)
      const retained = new Map<number, Paint>()
      const changed: Paint[] = []
      let sameOrder = prefix.length === previous.size
      const old = previous.keys()
      for (const id of prefix) {
        const p = live.get(id)!
        if (previous.get(id) !== p) changed.push(p)
        retained.set(id, p)
        if (sameOrder && old.next().value !== id) sameOrder = false
      }
      const removed = [...previous.keys()].filter((id) => !retained.has(id))
      previous = retained
      patch = {}
      rest.commit({ ...frame, changed, removed, order: sameOrder ? undefined : prefix })
      if (
        pattern.length !== fields.length ||
        fields.some((v, i) => v.style !== pattern[i]!.style || v.dy !== pattern[i]!.dy)
      )
        patch.rowFields = pattern = fields
      if (rows.length !== records.length || records.some((row, i) => row.id !== rows[i]!.id)) {
        patch.rowValues = records
      } else {
        for (let i = 0; i < rows.length; i++) {
          const row = records[i]!
          for (const key of Object.keys(row)) {
            if (row[key] !== rows[i]![key]) patch['rowValues[' + i + '].' + key] = row[key]
          }
        }
      }
      rows = records
      if (!Object.keys(patch).length) done?.()
      else if (done) page.setData(patch, done)
      else page.setData(patch)
    }

    const queue = options.setDataMode === 'coalesce' ? createFrameQueue(write) : undefined
    return {
      platform,
      runtime,
      page: options.location,
      commit: queue ? queue.commit : write,
      dispose() {
        queue?.dispose()
        rest.dispose?.()
        live.clear()
        previous.clear()
        order = []
        pattern = []
        rows = []
        patch = {}
      },
    }
  }
}
