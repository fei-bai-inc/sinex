import { createElement, type ComponentType } from 'react'
import {
  createSurface,
  type Adapter,
  type Surface,
  type Paint,
  type Frame,
  type Viewport,
} from './renderer.js'
import {
  SinexError,
  createRuntime,
  type ManagedRuntime,
  type OperationHandlers,
  type Runtime,
  type PageTarget,
} from './runtime.js'
import { miniDelivery, type MiniProjection } from './mini-delivery.js'
import type { PageLocation } from './portable/protocol.js'
import { css } from './portable/css.js'
import { columns, type MiniTuple, type MiniDataFormat } from './mini-schema.js'
import { miniRequest, type MiniHttp, type HttpRequest } from './http.js'

// The CLI can remove the dense-order branch for fixed slot-based templates.
// Standalone adapters and pages with several templates support all formats.
declare const SINEX_FLAT: boolean
// Only generic library consumers and opt-in pages need an adapter override.
declare const __sinex_static__: true | undefined

export interface MiniHost {
  setData(patch: Record<string, unknown>, complete?: () => void): void
}
export interface MiniOptions {
  /** The generated template reserves the reported gesture strip below the content. */
  safeBottom?: boolean
  /** Enable only on hosts that reliably acknowledge setData after applying it. */
  setDataMode?: 'direct' | 'coalesce'
  /** Report a rejected write or a patch that cannot be published atomically. */
  onDeliveryError?(reason: unknown): void
  /** Must match the template. The default uses ordinary object properties. */
  dataFormat?: MiniDataFormat
  /** The CLI generates the shared stylesheet, and aliases identical text and labels. */
  compact?: boolean
  storage?: 'positional' | 'options'
  requestHeaders?: 'header' | 'headers'
}
type Patch = Record<string, unknown>

// The vertical coordinate is usually the only CSS difference between rows.
// Keep a reference-counted table so dynamic themes and scrolling through
// thousands of distinct styles cannot grow it beyond the peak live set.
class StyleTable {
  private lookup = new Map<string, number>()
  private css: string[] = []
  private counts: number[] = []
  private free: number[] = []
  snapshot(patch: Patch) {
    for (let i = 0; i < this.css.length; i++) patch['styles[' + i + ']'] = this.css[i]
  }
  release(i: number) {
    if (--this.counts[i]!) return
    this.lookup.delete(this.css[i]!)
    this.free.push(i)
  }
  retain(style: string, patch: Patch, old?: number) {
    if (old !== undefined) {
      if (this.css[old] === style) return old
      this.release(old)
    }
    const found = this.lookup.get(style)
    if (found !== undefined) {
      this.counts[found]!++
      return found
    }
    const i = this.free.pop() ?? this.css.length
    this.lookup.set(style, i)
    this.counts[i] = 1
    if (this.css[i] !== style) {
      this.css[i] = style
      patch['styles[' + i + ']'] = style
    }
    return i
  }
}
type Row = {
  source?: string
  mode?: string
  placeholder?: string
  id: number
  text: string
  css: string
  role: string
  label: string | null
  disabled: boolean
  checked: boolean
}

function row(
  p: Paint,
  compact: boolean,
  patch: Patch,
  table?: StyleTable,
  old?: number,
): Row | MiniTuple {
  const { id, y, role, text, disabled, checked } = p
  const source = p.source && '/sinex-assets/' + p.source + '.png'
  const mode = p.fit === 'cover' ? 'aspectFill' : p.fit === 'stretch' ? 'scaleToFill' : 'aspectFit'
  const label = compact && text !== '' && p.label === text ? null : p.label
  const style = css(p, compact, !!table)
  if (table) {
    const slot = table.retain(style, patch, old)
    // Allocate the final tuple once. Growing thousands of eight-cell arrays
    // on first mount would keep unused capacity for the life of the page.
    if (role === 'input')
      return [id, slot, y, role, text, label, disabled, checked, p.placeholder ?? '']
    if (source) return [id, slot, y, role, text, label, disabled, checked, source, mode]
    return [id, slot, y, role, text, label, disabled, checked]
  }
  return {
    ...(source ? { source, mode } : {}),
    ...(role === 'input' ? { placeholder: p.placeholder } : {}),
    id,
    text,
    css: style,
    role,
    label,
    disabled,
    checked,
  }
}

/**
 * Keep payload slots stable across inserts, moves and virtual scrolling. Only the compact
 * paint order changes for retained rows. Each delivered scene is one atomic patch.
 */
export function miniAdapter(
  page: MiniHost,
  platform: string,
  runtime?: Runtime,
  options: MiniOptions & { location?: PageLocation } = {},
): Adapter {
  return {
    platform,
    runtime,
    page: options.location,
    ...miniDelivery(page, options, miniProjection(options)),
  }
}

export function miniProjection(options: MiniOptions): MiniProjection {
  const slots = new Map<number, number>()
  let order: number[] = []
  const nodes = new Map<number, Row | MiniTuple>()
  let table = options.dataFormat === 'indexed' ? new StyleTable() : undefined
  const free: number[] = []
  let highWater = 0
  let height = 0
  let first: number | undefined
  let background: Paint | undefined
  let safeBar = 0
  let safePage = ''
  function diff(frame: Frame) {
    const patch: Patch = {}
    const inset = frame.bottomInset ?? 0
    const extent = frame.contentHeight + inset
    if (extent !== height) patch.height = height = extent
    if (frame.order && first !== frame.order[0]) {
      first = frame.order[0]
      background = undefined
    }
    const compact =
      frame.order &&
      ((typeof SINEX_FLAT === 'boolean' ? SINEX_FLAT : options.dataFormat === 'rows') ||
        highWater === 0 ||
        frame.order.length * 2 < highWater ||
        frame.changed.length >= frame.order.length * 0.8)
    for (const id of frame.removed) {
      const old = nodes.get(id)
      if (Array.isArray(old)) table!.release(old[columns.style])
      nodes.delete(id)
      free.push(slots.get(id)!)
      slots.delete(id)
    }
    for (const p of frame.changed) {
      if (p.id === first) background = p
      const prev = nodes.get(p.id)
      const next = row(
        p,
        !!options.compact,
        patch,
        table,
        Array.isArray(prev) ? prev[columns.style] : undefined,
      )
      nodes.set(p.id, next)
      if (compact) continue
      if (Array.isArray(prev) && Array.isArray(next)) {
        const prefix = 'nodes[' + slots.get(p.id) + ']'
        if (prev.length !== next.length) patch[prefix] = next
        else
          for (let i = 0; i < next.length; i++)
            if (prev[i] !== next[i]) patch[prefix + '[' + i + ']'] = next[i]
      } else if (prev && !Array.isArray(prev) && !Array.isArray(next)) {
        const prefix = 'nodes[' + slots.get(p.id) + '].'
        for (const key of Object.keys(next) as (keyof Row)[]) {
          if (prev[key] !== next[key]) patch[prefix + key] = next[key]
        }
      } else {
        const slot = free.pop() ?? highWater++
        slots.set(p.id, slot)
        patch['nodes[' + slot + ']'] = next
      }
    }
    if (frame.order) {
      if (compact) {
        free.length = 0
        highWater = frame.order.length
        slots.clear()
        const dense = new Array<Row | MiniTuple>(highWater)
        order = new Array<number>(highWater)
        for (let i = 0; i < highWater; i++) {
          const id = frame.order[i]!
          slots.set(id, i)
          dense[i] = nodes.get(id)!
          order[i] = i
        }
        patch.nodes = dense
      } else order = frame.order.map((id) => slots.get(id)!)
      patch.order = order
    }
    // Keep native page scrolling and its coordinate system. The extra extent
    // lets the last line scroll above the system indicator, even on long lists.
    if (inset || safeBar) {
      const bg = background
      const fill =
        bg?.role === 'view' &&
        bg.x === 0 &&
        bg.y === 0 &&
        bg.w >= frame.width &&
        bg.h >= frame.height &&
        !bg.radius &&
        bg.fill !== '#00000000'
          ? bg.fill
          : '#ffffff'
      // On some hosts 100vh extends past windowHeight. Let the surrounding
      // page bleed into this gap without stretching or repositioning any node.
      const style = inset ? 'min-height:100vh;background-color:' + fill + ';' : ''
      if (safeBar !== inset) patch.safeBar = safeBar = inset
      if (safePage !== style) patch.safePage = safePage = style
    }
    return patch
  }
  return {
    diff,
    full() {
      const all = new Array<Row | MiniTuple>(highWater)
      for (const [id, slot] of slots) all[slot] = nodes.get(id)!
      const patch: Patch = { nodes: all, order, height, safeBar, safePage }
      table?.snapshot(patch)
      return patch
    },
    dispose() {
      order = []
      nodes.clear()
      slots.clear()
      background = undefined
      free.length = 0
      table = undefined
    },
  }
}

type Completion = { success: () => void; fail: (reason: unknown) => void }
interface MiniWindow {
  windowWidth: number
  windowHeight: number
  pixelRatio: number
  screenHeight?: number
  screenTop?: number
  safeArea?: { bottom: number }
}

/** safeArea is in screen coordinates. A bottom tab bar can already have
 * removed the entire inset from a smaller page window. Avoid subtracting twice. */
export function miniViewport(
  info: MiniWindow,
  size: Pick<MiniWindow, 'windowWidth' | 'windowHeight'> = info,
  safeBottom = true,
): Viewport {
  const { windowWidth: width, windowHeight: height } = size
  const { screenHeight, screenTop, safeArea } = info
  const viewport = { width, height, scale: info.pixelRatio || 1 }
  if (
    !safeBottom ||
    !safeArea ||
    !screenHeight ||
    !Number.isFinite(screenHeight) ||
    screenHeight < height ||
    !(safeArea.bottom > 0 && safeArea.bottom < screenHeight) ||
    width !== info.windowWidth ||
    height !== info.windowHeight
  )
    return viewport
  const end =
    screenTop !== undefined && screenTop >= 0
      ? Math.min(screenHeight, screenTop + height)
      : screenHeight
  const bottomInset = end - safeArea.bottom
  if (!(bottomInset > 0 && bottomInset < height)) return viewport
  return { ...viewport, height: height - bottomInset, bottomInset }
}

export interface MiniAPI extends MiniHttp {
  navigateTo?: (options: Completion & { url: string }) => void
  redirectTo?: (options: Completion & { url: string }) => void
  navigateBack?: (options: Completion & { delta: number }) => void
  loadSubpackage?: (options: Completion & { name: string }) => { abort?(): void } | void
  getStorageSync?: (key: string | { key: string }) => unknown
  setStorageSync?: (key: string | { key: string; data: string }, data?: string) => void
  removeStorageSync?: (key: string | { key: string }) => void
  getWindowInfo?: () => MiniWindow
  getSystemInfoSync: () => MiniWindow
}

export interface MiniHooks {
  methods?: OperationHandlers
  onShow?(): void
  onHide?(): void
  dispose?(): void
}
export type MiniExtension<API extends MiniAPI = MiniAPI> = (context: {
  api: API
  platform: string
  page: MiniHost
  path: string
  query: Readonly<Record<string, string>>
}) => MiniHooks

function pageUrl(target: PageTarget) {
  const query = Object.entries(target.query ?? {})
    .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(value))
    .join('&')
  return target.path + (query ? '?' + query : '')
}

export function miniRuntime(
  api: MiniAPI,
  platform: string,
  storage: MiniOptions['storage'] = platform === 'alipay' ? 'options' : 'positional',
  requestHeaders: MiniOptions['requestHeaders'] = platform === 'alipay' ? 'headers' : 'header',
  methods?: OperationHandlers,
) {
  const options = storage === 'options'
  let navigating = false
  function pageCall(
    signal: import('./runtime.js').Cancellation,
    start: (callbacks: Completion) => void,
  ) {
    if (navigating) throw new SinexError('BUSY', 'Page navigation already in progress')
    navigating = true
    return new Promise<null>((resolve, reject) => {
      let active = true
      function release() {
        if (!active) return
        active = navigating = false
        signal.removeEventListener('abort', release)
      }
      signal.addEventListener('abort', release, { once: true })
      try {
        start({
          success() {
            release()
            resolve(null)
          },
          fail(reason) {
            release()
            reject(reason)
          },
        })
      } catch (error) {
        release()
        reject(error)
      }
    })
  }
  return createRuntime(
    {
      platform,
      supports: (method) =>
        method === 'http.request'
          ? typeof api.request === 'function'
          : method === 'storage.get'
            ? !!api.getStorageSync
            : method === 'storage.set'
              ? !!api.setStorageSync
              : method === 'storage.remove' && !!api.removeStorageSync,
      async send({ method, params, timeout }, signal) {
        if (method === 'http.request')
          return miniRequest(
            api,
            requestHeaders === 'headers',
            params as HttpRequest,
            signal,
            timeout ?? 15000,
          )
        const pair = params as { key: string; value?: string }
        const key = 'sinex:' + pair.key
        if (method === 'storage.get') {
          const raw = api.getStorageSync!(options ? { key } : key)
          const data = options ? (raw as { data?: unknown } | null)?.data : raw
          return typeof data === 'string' && data.length ? JSON.parse(data) : null
        }
        if (method === 'storage.set') {
          const data = JSON.stringify(pair.value)
          if (options) api.setStorageSync!({ key, data })
          else api.setStorageSync!(key, data)
        } else api.removeStorageSync!(options ? { key } : key)
        return null
      },
    },
    {
      'page.push': api.navigateTo
        ? (target, { signal }) =>
            pageCall(signal, (cb) => api.navigateTo!({ url: pageUrl(target), ...cb }))
        : undefined,
      'page.replace': api.redirectTo
        ? (target, { signal }) =>
            pageCall(signal, (cb) => api.redirectTo!({ url: pageUrl(target), ...cb }))
        : undefined,
      'page.back': api.navigateBack
        ? ({ delta = 1 }, { signal }) => pageCall(signal, (cb) => api.navigateBack!({ delta, ...cb }))
        : undefined,
      'page.prefetch': api.loadSubpackage
        ? ({ root }, { signal }) =>
            new Promise<null>((resolve, reject) => {
              const request = api.loadSubpackage!({
                name: root,
                success: () => resolve(null),
                fail: reject,
              })
              if (request?.abort) {
                if (signal.aborted) request.abort()
                else signal.addEventListener('abort', () => request.abort!(), { once: true })
              }
            })
        : undefined,
      ...methods,
    },
  )
}

export function createMiniPage<API extends MiniAPI>(
  App: ComponentType,
  api: API,
  platform: string,
  runtime?: Runtime,
  options: MiniOptions & {
    path?: string
    extension?: MiniExtension<API>
    adapter?: typeof miniAdapter
  } = {},
) {
  if (runtime && options.extension) throw new Error('Use one runtime or a per-page extension')
  // An event can outlive onUnload and target the very same Page object.
  const identifiers = new WeakMap<MiniHost, { last: number }>()
  const instances = new WeakMap<
    MiniHost,
    { surface: Surface; hidden: boolean; hooks?: MiniHooks; owned?: ManagedRuntime }
  >()
  function active(page: MiniHost) {
    const instance = instances.get(page)
    return instance?.hidden ? undefined : instance?.surface
  }
  function unload(page: MiniHost) {
    const instance = instances.get(page)
    if (!instance) return
    instances.delete(page)
    try {
      instance.surface.unmount()
    } finally {
      instance.owned?.dispose()
      instance.hooks?.dispose?.()
    }
  }
  const device = () => api.getWindowInfo?.() ?? api.getSystemInfoSync()
  return {
    data: { nodes: [], order: [], styles: [], height: 0, safeBar: 0, safePage: '' },
    onLoad(this: MiniHost, query: Record<string, string> = {}) {
      unload(this)
      const info = device()
      const location = Object.freeze({
        path: options.path ?? '/pages/home/index',
        query: Object.freeze({ ...query }),
      })
      const hooks = options.extension?.({ api, platform, page: this, ...location })
      const owned = runtime
        ? undefined
        : miniRuntime(api, platform, options.storage, options.requestHeaders, hooks?.methods)
      try {
        const nodeIds = identifiers.get(this) ?? { last: 0 }
        identifiers.set(this, nodeIds)
        const adapter = ((typeof __sinex_static__ === 'undefined' && options.adapter) || miniAdapter)(
          {
            setData: (patch, complete) => {
              if (instances.get(this)?.surface !== app) return
              if (complete) this.setData(patch, complete)
              else this.setData(patch)
            },
          },
          platform,
          runtime ?? owned,
          { ...options, location },
        )
        const app: Surface = createSurface(
          { ...adapter, nodeIds },
          miniViewport(info, info, options.safeBottom ?? false),
        )
        instances.set(this, { surface: app, hidden: false, hooks, owned })
        app.render(createElement(App))
      } catch (error) {
        if (instances.has(this)) unload(this)
        else {
          owned?.dispose()
          hooks?.dispose?.()
        }
        throw error
      }
    },
    onShow(this: MiniHost) {
      const instance = instances.get(this)
      if (instance) {
        instance.hidden = false
        instance.hooks?.onShow?.()
      }
    },
    onHide(this: MiniHost) {
      const instance = instances.get(this)
      if (instance) {
        instance.hidden = true
        instance.hooks?.onHide?.()
      }
    },
    onResize(this: MiniHost, event: { size?: { windowWidth: number; windowHeight: number } }) {
      const info = device()
      instances.get(this)?.surface.resize(miniViewport(info, event.size, options.safeBottom ?? false))
    },
    onPageScroll(this: MiniHost, event: { scrollTop: number }) {
      active(this)?.scroll(event.scrollTop)
    },
    tap(this: MiniHost, event: { currentTarget: { dataset: { id: number | string } } }) {
      active(this)?.press(Number(event.currentTarget.dataset.id))
    },
    input(
      this: MiniHost,
      event: { currentTarget: { dataset: { id: number | string } }; detail: { value: string } },
    ) {
      return active(this)?.edit(Number(event.currentTarget.dataset.id), event.detail.value)
    },
    submit(this: MiniHost, event: { currentTarget: { dataset: { id: number | string } } }) {
      active(this)?.submit(Number(event.currentTarget.dataset.id))
    },
    onUnload(this: MiniHost) {
      unload(this)
    },
  }
}
