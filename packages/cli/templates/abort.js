// Injected lexical bindings, never replacements for host globals. Query clients
// use these when the embedded engine has no DOM AbortController.
function cancelled(name = 'AbortError') {
  const error = new Error(name === 'AbortError' ? 'Operation aborted' : 'Operation timed out')
  error.name = name
  return error
}
class Signal {
  constructor() {
    this.aborted = false
    this.reason = undefined
    this.onabort = null
    this.listeners = new Set()
  }
  addEventListener(type, callback) {
    if (type === 'abort' && !this.aborted && callback) this.listeners.add(callback)
  }
  removeEventListener(type, callback) {
    if (type === 'abort') this.listeners.delete(callback)
  }
  throwIfAborted() {
    if (this.aborted) throw this.reason
  }
  cancel(reason = cancelled()) {
    if (this.aborted) return
    this.aborted = true
    this.reason = reason
    const event = { type: 'abort', target: this, currentTarget: this }
    if (this.onabort) this.listeners.add(this.onabort)
    for (const callback of this.listeners) {
      try {
        if (typeof callback === 'function') callback.call(this, event)
        else callback.handleEvent(event)
      } catch (error) {
        console.error(error)
      }
    }
    this.listeners.clear()
  }
  static abort(reason) {
    const signal = new Signal()
    signal.cancel(reason)
    return signal
  }
  static timeout(ms) {
    const signal = new Signal()
    setTimeout(() => signal.cancel(cancelled('TimeoutError')), ms)
    return signal
  }
  static any(signals) {
    const result = new Signal()
    const listeners = []
    for (const signal of signals) {
      const listener = () => {
        for (const [item, fn] of listeners) item.removeEventListener('abort', fn)
        result.cancel(signal.reason)
      }
      if (signal.aborted) {
        listener()
        break
      }
      listeners.push([signal, listener])
      signal.addEventListener('abort', listener, { once: true })
    }
    return result
  }
}
const host = typeof globalThis === 'object' ? globalThis : {}
export const AbortSignal = host.AbortSignal ?? Signal
export const AbortController =
  host.AbortController ??
  class {
    constructor() {
      this.signal = new Signal()
    }
    abort(reason) {
      this.signal.cancel(reason)
    }
  }
