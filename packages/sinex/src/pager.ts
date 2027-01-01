export interface PageBatch<T> {
  items: readonly T[]
  next: string | null
}

/** Demand-driven cursor reader. A failed page keeps its cursor for retry.
 * Apply each batch before requesting more so the first page can accept input. */
export function createPager<T>(
  read: (cursor: string | undefined, signal: AbortSignal) => Promise<PageBatch<T>>,
) {
  let cursor: string | undefined | null
  let request: Promise<PageBatch<T> | undefined> | undefined
  let controller: AbortController | undefined
  const seen = new Set<string>()
  return {
    next(): Promise<PageBatch<T> | undefined> {
      if (request) return request
      if (cursor === null) return Promise.resolve(undefined)
      const start = cursor
      const token = new AbortController()
      controller = token
      request = Promise.resolve().then(async () => {
        try {
          if (token.signal.aborted) return
          const batch = await read(start, token.signal)
          if (token.signal.aborted) return
          if (batch.next !== null) {
            if (typeof batch.next !== 'string' || seen.has(batch.next))
              throw new Error('Invalid cursor')
            seen.add(batch.next)
          }
          cursor = batch.next
          return batch
        } catch (error) {
          if (!token.signal.aborted) throw error
        } finally {
          if (token === controller) controller = request = undefined
        }
      })
      return request
    },
    cancel() {
      const previous = controller
      controller = request = undefined
      previous?.abort()
    },
    get done() {
      return cursor === null
    },
  }
}
