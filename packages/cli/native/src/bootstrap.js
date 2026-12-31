// The host blocks until the next deadline or input. No polling while idle.
;(() => {
  let serial = 0
  const timers = new Map()
  const schedule = (callback, delay, repeat, args) => {
    delay = Math.max(0, Number(delay) || 0)
    const id = ++serial
    timers.set(id, { callback, args, repeat, delay, due: __sxNow() + delay })
    return id
  }
  globalThis.setTimeout = (fn, ms, ...args) => schedule(fn, ms, false, args)
  globalThis.setInterval = (fn, ms, ...args) => schedule(fn, Math.max(ms || 0, 1), true, args)
  globalThis.clearTimeout = globalThis.clearInterval = (id) => timers.delete(id)
  globalThis.queueMicrotask = (fn) => Promise.resolve().then(fn)
  globalThis.performance = { now: __sxNow }
  const log = (...args) => __sxLog(args.map(String).join(' '))
  globalThis.console = { log, warn: log, info: log, error: log, debug: log }
  globalThis.__sxTick = () => {
    const now = __sxNow()
    const latest = serial
    for (const [id, timer] of timers) {
      if (id > latest) break
      if (timer.due <= now) {
        if (timer.repeat) timer.due = now + timer.delay
        else timers.delete(id)
        timer.callback(...timer.args)
      }
    }
  }
  globalThis.__sxWait = () => {
    let next = Infinity
    for (const timer of timers.values()) next = Math.min(next, timer.due)
    return Number.isFinite(next) ? Math.max(0, Math.ceil(next - __sxNow())) : -1
  }
})()
