import type { ReactNode } from 'react'
import { createSurface, DisplayList } from './renderer.js'
import type { Adapter, Color, Frame, Paint, Viewport } from './portable/protocol.js'

/** Standard synchronous Canvas 2D subset. No document, window or HTML canvas required. */
export interface CanvasPort<Picture> {
  fillStyle: unknown
  strokeStyle: unknown
  globalAlpha: number
  lineWidth: number
  font: string
  textAlign: string
  textBaseline: string
  save(): void
  restore(): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void
  rect(x: number, y: number, w: number, h: number): void
  clip(): void
  fill(): void
  stroke(): void
  clearRect(x: number, y: number, w: number, h: number): void
  fillRect(x: number, y: number, w: number, h: number): void
  fillText(text: string, x: number, y: number): void
  measureText?(text: string): { fontBoundingBoxAscent?: number; fontBoundingBoxDescent?: number }
  drawImage(image: Picture, x: number, y: number, w: number, h: number): void
}

export interface CanvasFrame {
  drawn: number
  /** Affected rectangle in backing-store pixels. */
  damage: { x: number; y: number; width: number; height: number }
  offset: number
}
export interface CanvasOptions<Picture> extends Partial<
  Pick<Adapter, 'page' | 'platform' | 'runtime' | 'trace'>
> {
  viewport: Viewport
  fontFamily?: string
  background?: Color
  /** Set backing store dimensions. The port applies device scale when painting. */
  resizeBuffer?(width: number, height: number): void
  /** Return a decoded local image. Call invalidate() when an asynchronous load finishes. */
  image?(key: string): { source: Picture; width: number; height: number } | undefined
  /** Request a future, asynchronous host refresh. Without this, updates coalesce in a microtask. */
  requestFrame?(draw: () => void): void
  now?(): number
  onFrame?(stats: CanvasFrame): void
  onCommit?(frame: Frame, display: DisplayList): void
  /** Ask a platform editor to take focus. Forward committed text with edit() and submit(). */
  onInput?(field: Paint): void
  dispose?(): void
}
interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Transition {
  from: Paint
  start: number
}

function path(ctx: CanvasPort<unknown>, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  if (radius <= 0) {
    ctx.rect(x, y, w, h)
    return
  }
  const right = x + w,
    bottom = y + h
  ctx.moveTo(x + radius, y)
  ctx.lineTo(right - radius, y)
  ctx.arcTo(right, y, right, bottom, radius)
  ctx.lineTo(right, bottom - radius)
  ctx.arcTo(right, bottom, x, bottom, radius)
  ctx.lineTo(x + radius, bottom)
  ctx.arcTo(x, bottom, x, y, radius)
  ctx.lineTo(x, y + radius)
  ctx.arcTo(x, y, right, y, radius)
  ctx.closePath()
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
function tint(a: Color, b: Color, t: number): Color {
  if (a === b) return b
  const first = parseInt(a.slice(1).padEnd(8, 'f'), 16)
  const second = parseInt(b.slice(1).padEnd(8, 'f'), 16)
  let result = 0
  for (let bits = 24; bits >= 0; bits -= 8)
    result = result * 256 + Math.round(lerp((first >>> bits) & 255, (second >>> bits) & 255, t))
  return ('#' + result.toString(16).padStart(8, '0')) as Color
}

function tween(p: Paint, state: Transition | undefined, now: number) {
  if (!state || !p.transitionMs || now >= state.start + p.transitionMs) return p
  const from = state.from,
    t = Math.max(0, (now - state.start) / p.transitionMs)
  const out = {
    ...p,
    fill: tint(from.fill, p.fill, t),
    border: tint(from.border, p.border, t),
    ink: tint(from.ink, p.ink, t),
    radius: lerp(from.radius, p.radius, t),
  }
  if (p.animateLayout)
    for (const name of ['x', 'y', 'w', 'h'] as const) out[name] = lerp(from[name], p[name], t)
  return out
}

function animated(from: Paint, to: Paint) {
  return (
    from.fill !== to.fill ||
    from.border !== to.border ||
    from.ink !== to.ink ||
    from.radius !== to.radius ||
    (to.animateLayout && (from.x !== to.x || from.y !== to.y || from.w !== to.w || from.h !== to.h))
  )
}

function paintNode<Picture>(
  ctx: CanvasPort<Picture>,
  p: Paint,
  offset: number,
  settings: CanvasOptions<Picture>,
  metrics: Map<string, number | null>,
) {
  const { x, w, h } = p,
    y = p.y - offset
  const border = Math.min(p.borderWidth, w / 2, h / 2)
  if (p.fill !== '#00000000') {
    ctx.fillStyle = p.fill
    if (p.radius) {
      path(ctx, x, y, w, h, p.radius)
      ctx.fill()
    } else ctx.fillRect(x, y, w, h)
  }
  if (border) {
    ctx.lineWidth = border
    ctx.strokeStyle = p.border
    path(ctx, x + border / 2, y + border / 2, w - border, h - border, p.radius - border / 2)
    ctx.stroke()
  }
  const innerWidth = w - 2 * border,
    innerHeight = h - 2 * border
  if (innerWidth <= 0 || innerHeight <= 0) return
  if (p.source) {
    const pic = settings.image?.(p.source)
    if (!pic || !(pic.width > 0 && pic.height > 0)) return
    const ratio = (p.fit === 'cover' ? Math.max : Math.min)(
      innerWidth / pic.width,
      innerHeight / pic.height,
    )
    const dw = p.fit === 'stretch' ? innerWidth : pic.width * ratio
    const dh = p.fit === 'stretch' ? innerHeight : pic.height * ratio
    ctx.save()
    if (p.fit === 'contain') path(ctx, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh, p.radius)
    else path(ctx, x + border, y + border, innerWidth, innerHeight, p.radius)
    ctx.clip()
    ctx.drawImage(pic.source, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
    ctx.restore()
    return
  }
  const text = p.text || p.placeholder
  if (!text || !p.size) return
  ctx.save()
  const pad = (p.inset ?? 0) + border
  path(ctx, x + border, y + border, innerWidth, innerHeight, Math.max(0, p.radius - border))
  ctx.clip()
  const family = settings.fontFamily ?? 'SinexManrope,SinexFallback,sans-serif'
  const font = (p.bold ? '700 ' : '400 ') + p.size + 'px ' + family
  ctx.font = font
  let shift = metrics.get(font)
  if (shift === undefined) {
    const m = ctx.measureText?.('Hg')
    const ascent = m?.fontBoundingBoxAscent,
      descent = m?.fontBoundingBoxDescent
    shift = typeof ascent === 'number' && typeof descent === 'number' ? (ascent - descent) / 2 : null
    if (metrics.size >= 128) metrics.clear()
    metrics.set(font, shift)
  }
  ctx.textBaseline = shift === null ? 'middle' : 'alphabetic'
  ctx.fillStyle = p.ink
  if (!p.text) ctx.globalAlpha = 0.55
  ctx.textAlign = p.align === 'center' ? 'center' : p.align === 'end' ? 'right' : 'left'
  ctx.fillText(
    text,
    x + (p.align === 'center' ? w / 2 : p.align === 'end' ? w - pad : pad),
    y + h / 2 + (shift ?? 0),
  )
  ctx.restore()
}

function extent(a: Box | undefined, b: Box): Box {
  if (!a) return { x: b.x, y: b.y, w: b.w, h: b.h }
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

export interface CanvasAdapter extends Adapter {
  readonly display: DisplayList
  readonly offset: number
  setOffset(y: number): number
  resize(viewport: Viewport): void
  hit(x: number, y: number): Paint | undefined
  invalidate(): void
  flush(): void
}

/** Retained frame consumer. All coordinates supplied by the host are logical viewport units. */
export function canvasAdapter<Picture>(
  ctx: CanvasPort<Picture>,
  options: CanvasOptions<Picture>,
): CanvasAdapter {
  const display = new DisplayList()
  const metrics = new Map<string, number | null>()
  const transitions = new Map<number, Transition>()
  const clock = options.now ?? Date.now
  const schedule =
    options.requestFrame ??
    ((draw) => {
      void Promise.resolve().then(draw)
    })
  let size: Viewport,
    offset = 0,
    closed = false,
    queued = false,
    full = true,
    dirty: Box | undefined
  function enqueue() {
    if (queued || closed) return
    queued = true
    schedule(() => {
      queued = false
      flush()
    })
  }
  function resize(next: Viewport) {
    if (closed) return
    if (![next.width, next.height, next.scale].every((n) => Number.isFinite(n) && n > 0))
      throw new Error('Invalid canvas viewport')
    size = { ...next }
    options.resizeBuffer?.(Math.ceil(size.width * size.scale), Math.ceil(size.height * size.scale))
    full = true
    if (display.revision) enqueue()
  }
  function setOffset(y: number) {
    if (closed || !Number.isFinite(y)) return offset
    const next = Math.max(0, Math.min(y, display.contentHeight - size.height))
    if (next !== offset) {
      offset = next
      full = true
      enqueue()
    }
    return offset
  }
  function flush() {
    if (closed || !display.revision || (!full && !dirty && !transitions.size)) return
    const now = clock()
    for (const [id, state] of transitions) {
      const next = display.get(id)!
      if (!full) dirty = extent(extent(dirty, state.from), next)
      if (now >= state.start + next.transitionMs) transitions.delete(id)
    }
    if (transitions.size) enqueue()
    const { width, height, scale } = size
    // Snap damage outwards to complete device pixels, including antialiasing.
    const d = full ? undefined : dirty
    full = false
    dirty = undefined
    const left = d ? Math.max(0, Math.floor(d.x * scale) - 2) : 0
    const top = d ? Math.max(0, Math.floor((d.y - offset) * scale) - 2) : 0
    const right = Math.min(Math.ceil(width * scale), d ? Math.ceil((d.x + d.w) * scale) + 2 : Infinity)
    const bottom = Math.min(
      Math.ceil(height * scale),
      d ? Math.ceil((d.y + d.h - offset) * scale) + 2 : Infinity,
    )
    if (right <= left || bottom <= top) return
    const damage = { x: left, y: top, width: right - left, height: bottom - top }
    let drawn = 0
    ctx.save()
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.beginPath()
      ctx.rect(left, top, damage.width, damage.height)
      ctx.clip()
      ctx.clearRect(left, top, damage.width, damage.height)
      ctx.globalAlpha = 1
      ctx.fillStyle = options.background ?? '#ffffff'
      ctx.fillRect(left, top, damage.width, damage.height)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      // Match DOM glyph advances without requiring textRendering on non-browser ports.
      if ('textRendering' in ctx) ctx.textRendering = 'geometricPrecision'
      for (const item of display) {
        const p = tween(item, transitions.get(item.id), now)
        if (
          p.w <= 0 ||
          p.h <= 0 ||
          p.x * scale >= right ||
          (p.x + p.w) * scale <= left ||
          (p.y - offset) * scale >= bottom ||
          (p.y + p.h - offset) * scale <= top
        )
          continue
        paintNode(ctx, p, offset, options, metrics)
        drawn++
      }
    } finally {
      ctx.restore()
    }
    options.onFrame?.({ drawn, damage, offset })
  }
  resize(options.viewport)
  return {
    platform: options.platform ?? 'canvas',
    runtime: options.runtime,
    page: options.page,
    trace: options.trace,
    display,
    get offset() {
      return offset
    },
    setOffset,
    resize,
    flush,
    hit: (x, y) =>
      closed || x < 0 || y < 0 || x >= size.width || y >= size.height
        ? undefined
        : display.hit(x, y + offset),
    invalidate() {
      metrics.clear()
      full = true
      enqueue()
    },
    commit(frame) {
      if (closed) throw new Error('Canvas is disposed')
      // Save old boxes before replacing them so moves and shrinkage erase their tails.
      const previous = frame.changed.map((node) => display.get(node.id))
      display.apply(frame)
      if (frame.order) full = true
      for (const id of frame.removed) transitions.delete(id)
      const now = clock()
      for (const [i, node] of frame.changed.entries()) {
        const old = previous[i]
        const prior = transitions.get(node.id)
        if (!full) {
          if (prior) dirty = extent(dirty, prior.from)
          if (old) dirty = extent(dirty, old)
          dirty = extent(dirty, node)
        }
        if (old && node.transitionMs && options.requestFrame) {
          const from = tween(old, prior, now)
          if (animated(from, node)) {
            transitions.set(node.id, { from, start: now })
            continue
          }
        }
        transitions.delete(node.id)
      }
      setOffset(offset)
      options.onCommit?.(frame, display)
      enqueue()
    },
    dispose() {
      if (closed) return
      closed = true
      transitions.clear()
      metrics.clear()
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, Math.ceil(size.width * size.scale), Math.ceil(size.height * size.scale))
      ctx.restore()
      options.dispose?.()
    },
  }
}

export function mountCanvas<Picture>(
  ctx: CanvasPort<Picture>,
  children: ReactNode,
  options: CanvasOptions<Picture>,
) {
  let sentOffset = 0
  const host = canvasAdapter(ctx, {
    ...options,
    onCommit(frame, display) {
      options.onCommit?.(frame, display)
      // Content may shrink programmatically. Notify React after its current
      // commit, even on a host that never emits a separate scroll event.
      if (sentOffset !== host.offset)
        void Promise.resolve().then(() => {
          if (sentOffset !== host.offset) surface.scroll((sentOffset = host.offset))
        })
    },
  })
  const surface = createSurface(host, options.viewport)
  try {
    surface.render(children)
  } catch (error) {
    surface.unmount()
    throw error
  }
  return {
    ...surface,
    display: host.display,
    get offset() {
      return host.offset
    },
    invalidate: host.invalidate,
    flush: host.flush,
    hit: host.hit,
    tap(x: number, y: number) {
      const node = host.hit(x, y)
      if (!node) return false
      if (node.role !== 'input') return surface.press(node.id)
      options.onInput?.(node)
      return !!options.onInput
    },
    scroll(y: number) {
      surface.scroll((sentOffset = host.setOffset(y)))
    },
    resize(next: Viewport) {
      host.resize(next)
      surface.resize(next)
      surface.scroll((sentOffset = host.offset))
    },
  }
}
