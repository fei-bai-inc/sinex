import { createElement, type ComponentType } from 'react'
import { createSurface } from './renderer.js'
import { createRuntime, SinexError, type Runtime } from './runtime.js'
import { createFrameWriter } from './binary.js'
import type { Surface } from './portable/protocol.js'
import { NavigationHost, type SystemNavigation } from './system-navigation.js'

interface Globals {
  __sxSend(buffer: ArrayBuffer, length: number): void
  __sxEvent(type: string, x: number, y: number, scale: number): void
  __sxInput(id: number, text: string, sequence: number): void
  __sxLink(url: string): void
  __sxCanBack?(value: boolean): void
  __sxPlatform: string
  __sxStorage?(id: number, method: string, key: string, value: string): void
  __sxHttp?(id: number, request: string, timeout: number): void
  __sxCancelHttp?(id: number): void
  __sxReply(id: number, success: boolean, data: string | null): void
}

function capabilities(host: Globals) {
  const pending = new Map<number, (ok: boolean, data: string | null) => void>()
  host.__sxReply = (id, success, data) => pending.get(id)?.(success, data)
  return createRuntime({
    platform: host.__sxPlatform,
    supports: (method) =>
      method === 'http.request'
        ? !!host.__sxHttp
        : !!host.__sxStorage && ['storage.get', 'storage.set', 'storage.remove'].includes(method),
    send({ id, method, params, timeout }, signal) {
      const { key, value } = params as { key: string; value?: string }
      const http = method === 'http.request'
      return new Promise<unknown>((resolve, reject) => {
        const abort = () => {
          pending.delete(id)
          reject(signal.reason)
          if (http) host.__sxCancelHttp?.(id)
        }
        signal.addEventListener('abort', abort, { once: true })
        pending.set(id, (ok, data) => {
          pending.delete(id)
          signal.removeEventListener('abort', abort)
          if (!ok) {
            reject(
              http && data === 'HTTP_TIMEOUT'
                ? new SinexError('TIMEOUT', 'http.request timed out')
                : new Error(data ?? 'Native operation failed'),
            )
            return
          }
          try {
            resolve(http ? JSON.parse(data!) : data)
          } catch (error) {
            reject(error)
          }
        })
        try {
          if (http) host.__sxHttp!(id, JSON.stringify(params), Math.ceil(timeout ?? 15000))
          else host.__sxStorage!(id, method, key, value ?? '')
        } catch (error) {
          pending.delete(id)
          signal.removeEventListener('abort', abort)
          reject(error)
        }
      })
    },
  })
}

export function runNative(App: ComponentType, runtime?: Runtime) {
  const globals = globalThis as unknown as Globals
  let surface: Surface | undefined
  let owned: ReturnType<typeof capabilities> | undefined
  let owner: SystemNavigation | undefined
  let launch: string | undefined
  let closed = false
  function attach(next: SystemNavigation) {
    if (owner) throw new Error('Only one active system navigation owner per surface')
    owner = next
    const update = () => globals.__sxCanBack?.(next.canBack())
    const unsubscribe = next.subscribe(update)
    if (launch) {
      const url = launch
      launch = undefined
      next.link(url)
    }
    update()
    return () => {
      unsubscribe()
      owner = undefined
      globals.__sxCanBack?.(false)
    }
  }
  globals.__sxLink = (url) => {
    if (closed) return
    if (owner) owner.link(url)
    else launch = url
  }
  globals.__sxInput = (id, text, sequence) => {
    surface?.edit(id, text, sequence)
  }
  globals.__sxEvent = (type, x, y, scale) => {
    if (closed) return
    if (type === 'size') {
      const size = { width: x, height: y, scale }
      if (surface) surface.resize(size)
      else {
        surface = createSurface(
          {
            platform: globals.__sxPlatform,
            runtime: runtime ?? (owned = capabilities(globals)),
            dispose: () => owned?.dispose(),
            commit: createFrameWriter(globals.__sxSend),
          },
          size,
        )
        surface.render(createElement(NavigationHost.Provider, { value: attach }, createElement(App)))
      }
    } else if (type === 'press') surface?.press(x)
    else if (type === 'submit') surface?.submit(x)
    else if (type === 'scroll') surface?.scroll(x)
    else if (type === 'back') owner?.back()
    else if (type === 'close') {
      closed = true
      launch = undefined
      surface?.unmount()
      surface = undefined
    }
  }
}
