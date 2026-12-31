import type { Frame, Paint } from './portable/protocol.js'

/** Only the last value of a property matters for a frame that has never been
 * presented. Input events and React effects are outside this queue. */
class Pending {
  private changed = new Map<number, Paint>()
  private removed = new Set<number>()
  private order?: readonly number[]
  private known?: Set<number>
  private latest!: Frame

  constructor(private readonly base: readonly number[]) {}

  add(frame: Frame) {
    this.latest = frame
    if (frame.order) this.order = frame.order
    for (const id of frame.removed) {
      if (this.changed.delete(id)) {
        // An element that appeared and disappeared entirely between two
        // deliveries cannot be removed from a host that never saw it.
        this.known ??= new Set(this.base)
        if (!this.known.has(id)) continue
      }
      this.removed.add(id)
    }
    for (const node of frame.changed) {
      this.removed.delete(node.id)
      this.changed.set(node.id, node)
    }
  }

  take(): Frame {
    return {
      ...this.latest,
      order: this.order,
      changed: [...this.changed.values()],
      removed: [...this.removed],
    }
  }
}

/**
 * Backpressure for reliable, ordered transports with a completion callback.
 * One submitted frame and one sparse pending state per surface. The consumer
 * receives contiguous revisions, even when several source commits coalesce.
 * Acknowledge only after the consumer has applied the complete frame.
 */
export function createFrameQueue(
  send: (frame: Frame, acknowledge: () => void, sourceRevision: number) => void,
) {
  let input = 0,
    output = 0
  let base: readonly number[] = []
  let pending: Pending | undefined
  let busy = false,
    dispatching = false,
    closed = false

  function dispose() {
    closed = true
    pending = undefined
    base = []
  }
  function drain(first?: Frame) {
    if (dispatching || closed) return
    dispatching = true
    try {
      while (!busy && !closed && (first || pending)) {
        const current = first ?? pending!.take()
        first = undefined
        pending = undefined
        if (current.order) base = current.order
        const revision = ++output
        busy = true
        send(
          revision === current.revision ? current : { ...current, revision },
          () => {
            if (closed || revision !== output || !busy) return
            busy = false
            if (!dispatching && pending) drain()
          },
          current.revision,
        )
      }
    } catch (error) {
      // Never continue a delta stream after a failed transport write.
      dispose()
      throw error
    } finally {
      dispatching = false
    }
  }
  return {
    commit(frame: Frame) {
      if (closed) throw new Error('Frame queue is closed')
      if (frame.version !== 1 || frame.revision !== input + 1)
        throw new Error('Expected the next Sinex scene revision')
      input = frame.revision
      if (!busy && !dispatching) return drain(frame)
      pending ??= new Pending(base)
      pending.add(frame)
    },
    dispose,
  }
}
