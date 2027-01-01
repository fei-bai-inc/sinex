// Test-only entry point. Never import it from a deployed page.
import { adapterTrace, assertAdapterState, type AdapterNode } from './conformance.js'
import { columns, recoveryStyle, type MiniTuple } from './mini-schema.js'
import type { createMiniPage } from './mini.js'
import type { Viewport } from './portable/protocol.js'

interface Row {
  id: number
  role: AdapterNode['role']
  text: string
  label: string | null
  css: string
  checked: boolean
  disabled: boolean
  placeholder?: string
  mode?: string
  source?: string
}
export interface MiniState {
  err?: string
  rowFields?: { style: string; dy: number }[]
  rowValues?: { id: number; y: number; [column: string]: string | number }[]
  safeBar?: number
  safePage?: string
  nodes: (Row | MiniTuple)[]
  order: number[]
  styles: string[]
  height: number
}
export type MiniNode = AdapterNode & Pick<Row, 'css' | 'mode' | 'source'>

function expand(data: MiniState, record: Row | MiniTuple): Row {
  if (!Array.isArray(record)) return record
  const css = data.styles[record[columns.style]]
  if (typeof css !== 'string') throw new Error('Missing mini style for node ' + record[columns.id])
  const role = record[columns.role] as Row['role']
  return {
    id: record[columns.id],
    role,
    label: record[columns.label],
    text: record[columns.text],
    checked: record[columns.checked],
    disabled: record[columns.disabled],
    css: css + 'top:' + record[columns.y] + 'px;',
    placeholder: role === 'input' ? record[columns.extra] : undefined,
    source: role === 'image' ? record[columns.extra] : undefined,
    mode: record[columns.mode],
  }
}

/** Resolve host data after its setData callback. Only the ordered live slots count. */
export function readMiniState(data: MiniState) {
  const ids = new Set<number>()
  const ordered = data.order.map((slot) => {
    const raw = data.nodes[slot]
    if (!raw) throw new Error('Missing mini slot ' + slot)
    return expand(data, raw)
  })
  if (data.err)
    ordered.push({
      id: 0,
      role: 'button',
      label: data.err,
      text: data.err,
      css: recoveryStyle,
      checked: false,
      disabled: false,
    })
  const rowIds = new Set<number>()
  for (const values of data.rowValues ?? []) {
    if (!data.rowFields?.length || rowIds.has(values.id)) throw new Error('Invalid repeated row')
    rowIds.add(values.id)
    for (const [i, field] of data.rowFields.entries()) {
      const text = values['t' + i] ?? ''
      if (typeof text !== 'string') throw new Error('Invalid repeated text')
      ordered.push({
        // Passive nodes never report input events. Only the row key crosses
        // the bridge. Give the remaining columns unique test-only IDs.
        id: i === 0 ? values.id : -ordered.length - 1,
        role: text ? 'text' : 'view',
        css: field.style + 'top:' + (values.y + field.dy) + 'px;',
        label: text,
        text,
        disabled: false,
        checked: false,
      })
    }
  }
  const nodes = ordered.map((row): MiniNode => {
    if (ids.has(row.id)) throw new Error('Duplicate mini id ' + row.id)
    ids.add(row.id)
    const props = Object.fromEntries(row.css.split(';').map((s) => s.split(':')))
    function px(key: string) {
      const value = props[key] ?? ''
      const n = Number(value.slice(0, -2))
      if (!value.endsWith('px') || !Number.isFinite(n))
        throw new Error('Bad mini geometry for node ' + row.id + ': ' + key)
      return n
    }
    return {
      ...row,
      label: row.label ?? row.text,
      x: px('left'),
      y: px('top'),
      w: px('width'),
      h: px('height'),
    }
  })
  return { contentHeight: data.height, nodes }
}

// This is the entire path grammar emitted by miniAdapter. Use real JSON
// round-trips so a mutable reference can't fix up a previously sent patch.
const pattern =
  /^(nodes|styles)\[(0|[1-9]\d*)\](?:\[(\d)\]|\.(id|role|text|label|checked|disabled|css|placeholder|source|mode))?$/
function apply(data: MiniState, path: string, value: unknown) {
  if (
    path === 'err' ||
    path === 'rowFields' ||
    path === 'rowValues' ||
    path === 'order' ||
    path === 'height' ||
    path === 'nodes' ||
    path === 'safeBar' ||
    path === 'safePage'
  ) {
    Reflect.set(data, path, value)
    return
  }
  const repeated = /^rowValues\[(0|[1-9]\d*)\]\.(y|t(?:[0-9]|1[0-5]))$/.exec(path)
  if (repeated) {
    const row = data.rowValues?.[Number(repeated[1])]
    const field = repeated[2]!
    if (!row || !Object.hasOwn(row, field) || typeof row[field] !== typeof value)
      throw new Error('Invalid repeated row field ' + path)
    Reflect.set(row, field, value)
    return
  }
  const match = pattern.exec(path)
  if (!match) throw new Error('Unexpected mini path ' + path)
  const [, table, index, field, name] = match
  const slots = table === 'nodes' ? data.nodes : data.styles
  const i = Number(index)
  if (i > slots.length) throw new Error('Sparse mini path ' + path)
  if (field === undefined && name === undefined) {
    Reflect.set(slots, i, value)
    return
  }
  const old = slots[i]
  if (!old || typeof old !== 'object' || Array.isArray(old) !== (field !== undefined))
    throw new Error('Wrong mini field target ' + path)
  Reflect.set(old, field ?? name!, value)
}

/** In-memory MiniHost for testing a page, an adapter or a captured patch stream. */
export function createMiniState() {
  const data: MiniState = { nodes: [], order: [], styles: [], height: 0 }
  const patchBytes: number[] = []
  const encoder = new TextEncoder()
  function setData(patch: Record<string, unknown>, complete?: () => void) {
    const json = JSON.stringify(patch)
    for (const [key, value] of Object.entries(JSON.parse(json))) apply(data, key, value)
    patchBytes.push(encoder.encode(json).byteLength)
    complete?.()
  }
  function snapshot() {
    return readMiniState(data)
  }
  function byLabel(label: string, role?: AdapterNode['role']) {
    const matches = snapshot().nodes.filter((n) => n.label === label && (!role || n.role === role))
    if (matches.length !== 1)
      throw new Error('Expected one mini node labeled ' + label + ', got ' + matches.length)
    return matches[0]!
  }
  return { data, setData, snapshot, patchBytes, byLabel }
}

/** Run the emitted page of AdapterProbe through host callbacks, independently
 * of the reference renderer. The size callback updates the host's mock device. */
export function verifyMiniPage(
  page: ReturnType<typeof createMiniPage>,
  setViewport: (size: Viewport) => void,
) {
  const host = createMiniState()
  const target = (label: string) => ({
    currentTarget: { dataset: { id: String(host.byLabel(label).id) } },
  })
  const trace = adapterTrace()
  let peakNodes = 0
  let open = false
  try {
    for (const { action, expected, step } of trace) {
      const before = host.patchBytes.length
      switch (action.type) {
        case 'mount':
          setViewport(action.size)
          page.onLoad.call(host, {})
          open = true
          page.onShow.call(host)
          break
        case 'press':
          page.tap.call(host, target(action.label))
          break
        case 'edit':
          page.input.call(host, { ...target(action.label), detail: { value: action.text } })
          break
        case 'submit':
          page.submit.call(host, target(action.label))
          break
        case 'resize':
          setViewport(action.size)
          page.onResize.call(host, {
            size: { windowWidth: action.size.width, windowHeight: action.size.height },
          })
          break
        case 'scroll':
          page.onPageScroll.call(host, { scrollTop: action.y })
          break
        case 'unmount':
          page.onHide.call(host)
          page.onUnload.call(host)
          open = false
          page.onPageScroll.call(host, { scrollTop: 240 })
          if (host.patchBytes.length !== before) throw new Error('setData after mini unload')
          continue
      }
      const actual = host.snapshot()
      assertAdapterState(step, expected, actual)
      if (host.patchBytes.length !== before + 1) throw new Error('Expected one mini patch at ' + step)
      peakNodes = Math.max(peakNodes, actual.nodes.length)
    }
    return { steps: trace.length, peakNodes, patchBytes: host.patchBytes }
  } finally {
    if (open) page.onUnload.call(host)
  }
}
