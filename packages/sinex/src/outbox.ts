import type { Runtime } from './runtime.js'

/** One durable, serial writer per storage key. The server must enforce the
 * same business ID on every retry, including a crash after a successful PUT. */
export function createOutbox(
  runtime: Runtime,
  key: string,
  put: (id: string, body: string) => Promise<void>,
) {
  let tail = Promise.resolve()
  function run(id?: string, body?: string) {
    const task = tail.then(async () => {
      const stored = await runtime.invoke('storage.get', { key })
      if (stored !== null) {
        const pending = JSON.parse(stored)
        if (
          !pending ||
          typeof pending.id !== 'string' ||
          !pending.id ||
          typeof pending.body !== 'string'
        )
          throw new Error('Invalid outbox record')
        if (pending.confirmed === true) {
          if (id === undefined) return
          if (pending.id === id) {
            if (pending.body !== body) throw new Error('Conflicting payload for a confirmed write')
            return
          }
          await runtime.invoke('storage.set', { key, value: JSON.stringify({ id, body }) })
        } else {
          if (id !== undefined && (pending.id !== id || pending.body !== body))
            throw new Error('Another write is pending')
          id = pending.id
          body = pending.body
        }
      } else if (id !== undefined) {
        await runtime.invoke('storage.set', { key, value: JSON.stringify({ id, body }) })
      }
      if (id === undefined || body === undefined) return
      await put(id, body)
      await runtime.invoke('storage.set', { key, value: JSON.stringify({ id, body, confirmed: true }) })
    })
    tail = task.catch(() => {})
    return task
  }
  return {
    submit(id: string, body: string) {
      if (!id) throw new TypeError('A stable write id is required')
      return run(id, body)
    },
    resume: () => run(),
  }
}
