import type { Frame, Paint, ScrollRange } from './portable/protocol.js'

function validRange(range: ScrollRange) {
  return (
    Number.isFinite(range.start) &&
    range.start >= 0 &&
    (range.end === null || (Number.isFinite(range.end) && range.end >= range.start))
  )
}

/** Optional retained-state helper for new hosts that draw a whole scene on demand. */
export class DisplayList {
  private readonly nodes = new Map<number, Paint>()
  private ids: readonly number[] = []
  private last = 0
  width = 0
  height = 0
  contentHeight = 0
  scrollRange?: ScrollRange
  scrollCoverage?: ScrollRange
  get revision() {
    return this.last
  }
  get size() {
    return this.nodes.size
  }
  get(id: number) {
    return this.nodes.get(id)
  }
  apply(frame: Frame) {
    if (frame.version !== 1 || frame.revision !== this.last + 1)
      throw new Error('Expected the next Sinex scene revision')
    const range = frame.scrollRange
    const coverage = frame.scrollCoverage
    if (
      ![frame.width, frame.height, frame.contentHeight].every((n) => Number.isFinite(n) && n > 0) ||
      frame.contentHeight < frame.height
    )
      throw new Error('Invalid viewport')
    if (range && !validRange(range)) throw new Error('Invalid scroll range')
    if (
      coverage &&
      (!range ||
        !validRange(coverage) ||
        (range.start !== range.end &&
          (range.start < coverage.start || (range.end ?? Infinity) > (coverage.end ?? Infinity))))
    )
      throw new Error('Invalid scroll coverage')
    if (frame.order) {
      const available = new Set(this.nodes.keys())
      for (const id of frame.removed) if (!available.delete(id)) throw new Error('Unknown removal')
      for (const change of frame.changed) available.add(change.id)
      if (frame.order.length !== available.size || !frame.order.every((id) => available.delete(id)))
        throw new Error('Invalid paint order')
    } else if (frame.removed.length || frame.changed.some((p) => !this.nodes.has(p.id)))
      throw new Error('Missing paint order')
    this.last = frame.revision
    this.width = frame.width
    this.height = frame.height
    this.contentHeight = frame.contentHeight
    this.scrollRange = range
    this.scrollCoverage = coverage
    if (frame.order) this.ids = frame.order
    for (const id of frame.removed) this.nodes.delete(id)
    for (const p of frame.changed) this.nodes.set(p.id, p)
  }
  *[Symbol.iterator](): IterableIterator<Paint> {
    for (const id of this.ids) yield this.nodes.get(id)!
  }
  hit(x: number, y: number) {
    for (let i = this.ids.length - 1; i >= 0; i--) {
      const p = this.nodes.get(this.ids[i]!)!
      if (
        !p.disabled &&
        (p.role === 'checkbox' || p.role === 'button' || p.role === 'input') &&
        x >= p.x &&
        y >= p.y &&
        x < p.x + p.w &&
        y < p.y + p.h
      )
        return p
    }
  }
  snapshot() {
    // Keep test or plugin snapshots independent of any mutable host records.
    return {
      width: this.width,
      height: this.height,
      contentHeight: this.contentHeight,
      scrollRange: this.scrollRange && { ...this.scrollRange },
      scrollCoverage: this.scrollCoverage && { ...this.scrollCoverage },
      nodes: [...this].map((p) => ({ ...p })),
    }
  }
}
