import { validRequest, response, webRequest, type HttpRequest, type HttpResponse } from './http.js'
export type { HttpRequest, HttpResponse } from './http.js'
/** No React, browser globals or I/O are needed at import time. */
export type Platform =
  | 'web'
  | 'ios'
  | 'android'
  | 'macos'
  | 'windows'
  | 'linux'
  | 'wechat'
  | 'douyin'
  | 'alipay'
  | 'baidu'
  | 'kuaishou'
  | (string & {})
export type ErrorCode = 'UNAVAILABLE' | 'INVALID' | 'ABORTED' | 'TIMEOUT' | 'FAILED' | 'BUSY'

export class SinexError extends Error {
  override readonly name = 'SinexError'
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

export interface PageTarget {
  path: string
  query?: Readonly<Record<string, string>>
}
export interface Operations {
  'page.push': [PageTarget, null]
  'page.replace': [PageTarget, null]
  'page.back': [{ delta?: number }, null]
  'page.prefetch': [{ root: string }, null]
  'http.request': [HttpRequest, HttpResponse]
  'clipboard.write': [{ text: string }, null]
  'share.text': [{ text: string }, null]
  'haptics.tap': [{}, null]
  'storage.get': [{ key: string }, string | null]
  'storage.set': [{ key: string; value: string }, null]
  'storage.remove': [{ key: string }, null]
}

export type Method = keyof Operations
export type CallOptions = { signal?: AbortSignal; timeout?: number }
export type Request = { version: 1; id: number; method: string; params: unknown; timeout?: number }
/** Small interface that also works on JS runtimes without DOM event types. */
export interface Cancellation {
  readonly aborted: boolean
  readonly reason: unknown
  addEventListener(type: 'abort', callback: () => void, opts?: { once?: boolean }): void
  removeEventListener(type: 'abort', callback: () => void): void
}

function cancellation() {
  if (typeof AbortController !== 'undefined') return new AbortController()
  const listeners = new Set<() => void>()
  const signal = {
    aborted: false,
    reason: undefined as unknown,
    addEventListener(_type: 'abort', fn: () => void) {
      listeners.add(fn)
    },
    removeEventListener(_type: 'abort', fn: () => void) {
      listeners.delete(fn)
    },
  }
  return {
    signal,
    abort(reason: unknown) {
      if (signal.aborted) return
      signal.aborted = true
      signal.reason = reason
      for (const fn of listeners) fn()
      listeners.clear()
    },
  }
}

export interface Transport {
  platform: Platform
  supports(method: string): boolean
  send(request: Request, signal: Cancellation): Promise<unknown>
}

export interface Runtime {
  readonly platform: Platform
  supports(method: Method): boolean
  invoke<M extends Method>(
    method: M,
    params: Operations[M][0],
    options?: CallOptions,
  ): Promise<Operations[M][1]>
}

export interface ManagedRuntime extends Runtime {
  /** Cancel outstanding calls owned by this runtime and reject new work. */
  dispose(): void
}
export interface OperationContext {
  readonly id: number
  readonly platform: Platform
  readonly timeout: number
  readonly signal: Cancellation
}
type Handler<M extends Method> = (
  params: Operations[M][0],
  context: OperationContext,
) => Operations[M][1] | Promise<Operations[M][1]>
/** Narrow platform integrations can supply just the methods they implement. */
export type OperationHandlers = { [M in Method]?: Handler<M> }

const storageMethods = ['storage.get', 'storage.set', 'storage.remove']
const unavailable = (method: string) =>
  new SinexError('UNAVAILABLE', 'Unsupported operation: ' + method)
const aborted = () => new SinexError('ABORTED', 'Operation cancelled')
const bad = () => new SinexError('INVALID', 'Invalid operation or parameters')

const web: Transport = {
  platform: 'web',
  supports(method) {
    if (typeof window === 'undefined') return false
    const nav = window.navigator
    switch (method) {
      case 'http.request':
        return typeof window.fetch === 'function'
      case 'share.text':
        return !!nav.share
      case 'clipboard.write':
        return !!nav.clipboard?.writeText
      case 'haptics.tap':
        return !!nav.vibrate
      default:
        try {
          return storageMethods.includes(method) && !!window.localStorage
        } catch {
          return false
        }
    }
  },
  async send({ method, params }, signal) {
    if (method === 'http.request') return webRequest(params as HttpRequest, signal)
    const { text, key, value } = params as Record<'text' | 'key' | 'value', string>
    const nav = window.navigator
    const name = 'sinex:' + key
    switch (method) {
      case 'clipboard.write':
        await nav.clipboard.writeText(text)
        break
      case 'share.text':
        await nav.share({ text })
        break
      case 'haptics.tap':
        if (!nav.vibrate(10)) throw unavailable(method)
        break
      case 'storage.get':
        return window.localStorage.getItem(name)
      case 'storage.set':
        window.localStorage.setItem(name, value)
        break
      case 'storage.remove':
        window.localStorage.removeItem(name)
        break
      default:
        throw unavailable(method)
    }
    return null
  },
}

function validate(method: string, params: unknown) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw bad()
  if (method === 'http.request' && !validRequest(params)) throw bad()
  if (method === 'page.prefetch') {
    const { root } = params as { root: string }
    if (typeof root !== 'string' || !/^pages(?:\/[a-zA-Z0-9_-]+)+$/.test(root)) throw bad()
  }
  if (method === 'page.push' || method === 'page.replace') {
    const { path, query } = params as PageTarget
    if (typeof path !== 'string' || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(path)) throw bad()
    if (
      query !== undefined &&
      (!query ||
        typeof query !== 'object' ||
        Array.isArray(query) ||
        Object.entries(query).some(([key, value]) => !key || typeof value !== 'string'))
    )
      throw bad()
  }
  if (method === 'page.back') {
    const { delta = 1 } = params as { delta?: number }
    if (!Number.isSafeInteger(delta) || delta < 1) throw bad()
  }
  const { text, key, value } = params as Record<string, unknown>
  if (
    storageMethods.includes(method) &&
    (typeof key !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(key))
  )
    throw bad()
  if (method === 'storage.set' && (typeof value !== 'string' || value.length > 65536)) throw bad()
  if (
    ['clipboard.write', 'share.text'].includes(method) &&
    (typeof text !== 'string' || text.length > 65536)
  )
    throw bad()
}

/** Isolated runtime. Supply a transport to integrate another host or test the same UI in Node. */
export function createRuntime(
  transport: Transport = web,
  handlers?: OperationHandlers,
): ManagedRuntime {
  let disposed = false,
    serial = 0
  const pending = new Set<() => void>()
  const lookup = <M extends Method>(key: M): Handler<M> | undefined =>
    handlers &&
    Object.prototype.hasOwnProperty.call(handlers, key) &&
    typeof handlers[key] === 'function'
      ? (handlers[key] as Handler<M>)
      : undefined
  return {
    platform: transport.platform,
    supports: (method) => !disposed && (!!lookup(method) || transport.supports(method)),
    dispose() {
      if (disposed) return
      disposed = true
      for (const cancel of pending) cancel()
      pending.clear()
    },
    async invoke(method, params, { signal, timeout = 15000 } = {}) {
      if (disposed || signal?.aborted) throw aborted()
      if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 2147483647) throw bad()
      const handler = lookup(method)
      if (!handler && !transport.supports(method)) throw unavailable(method)
      validate(method, params)
      if (pending.size >= 128) throw new SinexError('BUSY', 'Too many outstanding requests')
      const controller = cancellation()
      const cancel = () => controller.abort(aborted())
      signal?.addEventListener('abort', cancel, { once: true })
      const timer = setTimeout(
        () => controller.abort(new SinexError('TIMEOUT', method + ' timed out')),
        timeout,
      )
      const internal: Cancellation = controller.signal
      pending.add(cancel)
      try {
        const id = ++serial
        const cancelled = new Promise<never>((_, reject) =>
          internal.addEventListener('abort', () => reject(internal.reason), { once: true }),
        )
        const task = handler
          ? handler(params, { id, platform: transport.platform, timeout, signal: internal })
          : transport.send({ version: 1, id, method, params, timeout }, internal)
        // A successful native navigation can synchronously unload this page.
        // Keep the first settlement, even if disposal runs before our next
        // microtask. An abort already raised inside send() takes precedence.
        const value = await Promise.race([cancelled, task])
        if (method === 'storage.get' && value !== null && typeof value !== 'string')
          throw new Error('Invalid storage response')
        if (method === 'http.request') return response(value) as Operations[typeof method][1]
        return value as Operations[typeof method][1]
      } catch (error) {
        if (error instanceof SinexError) throw error
        if (error instanceof Error && error.name === 'AbortError') throw aborted()
        throw new SinexError('FAILED', method + ' failed', { cause: error })
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        pending.delete(cancel)
      }
    },
  }
}
