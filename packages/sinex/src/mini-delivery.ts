import { createFrameQueue } from './frame-queue.js'
import type { MiniHost, MiniOptions } from './mini.js'
import type { Frame } from './portable/protocol.js'

type Patch = Record<string, unknown>
const limit = 1024 * 1024

// JSON numbers never need more than 24 bytes. Strings need at most six per
// UTF-16 code unit, including isolated surrogates. Avoid encoding typical
// sparse edits twice, but count the actual UTF-8 bytes near the boundary.
function bound(value: unknown): number {
  if (typeof value === 'string') return 2 + 6 * value.length
  if (!value || typeof value !== 'object') return 24
  let total = 2
  if (Array.isArray(value)) {
    for (const part of value) {
      total += 1 + bound(part)
      if (total > limit) break
    }
  } else {
    for (const key in value) {
      total += 4 + key.length * 6 + bound((value as Patch)[key])
      if (total > limit) break
    }
  }
  return total
}
function oversized(patch: Patch) {
  if (bound(patch) <= limit) return false
  const json = JSON.stringify(patch)
  let bytes = json.length
  for (let i = 0; bytes <= limit && i < json.length; i++) {
    const c = json.charCodeAt(i)
    if (c < 128) continue
    if (c >= 0xd800 && c < 0xdc00) i++
    bytes += c < 2048 ? 1 : 2
  }
  return bytes > limit
}

export interface MiniProjection {
  diff(frame: Frame): Patch
  full(): Patch
  dispose(): void
}

/** setData is ordered and atomic. If its callback disappears, replace all
 * visible state in one write and use direct delivery for the rest of this page. */
export function miniDelivery(page: MiniHost, options: MiniOptions, projection: MiniProjection) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let revision = 0
  let closed = false
  let direct = options.setDataMode !== 'coalesce'
  let reset = false
  let attempt = 0
  function write(patch: Patch, done?: () => void) {
    if (!Object.keys(patch).length) return done?.()
    if (oversized(patch)) {
      reset = true
      const message = 'Page update exceeds 1 MiB'
      const css = 'left:0px;top:0px;width:280px;height:44px;'
      patch = {
        nodes: [options.dataFormat === 'indexed'
          ? [0, 0, 0, 'text', message, null, false, false]
          : { id: 0, text: message, label: message, role: 'text', css, checked: false, disabled: false }],
        order: [0], height: 44, rowFields: [], rowValues: [], 'styles[0]': css,
      }
      options.onDeliveryError?.(new RangeError(message))
    }
    const token = ++attempt
    const acknowledge = () => {
      if (closed || token !== attempt) return
      ++attempt
      clearTimeout(timer)
      done?.()
    }
    if (!direct) {
      timer = setTimeout(() => {
        if (closed || token !== attempt) return
        direct = reset = true
        acknowledge()
        // A waiting commit already consumed the reset and sent the latest state.
        if (!closed && attempt === token + 1) {
          reset = false
          write(projection.full())
        }
      }, 500)
    }
    try {
      if (direct) {
        page.setData(patch)
        done?.()
      } else page.setData(patch, acknowledge)
    } catch (error) {
      clearTimeout(timer)
      reset = true
      if (!options.onDeliveryError) throw error
      options.onDeliveryError(error)
      acknowledge()
    }
  }
  function send(frame: Frame, done?: () => void) {
    const delta = projection.diff(frame)
    const patch = reset ? projection.full() : delta
    reset = false
    write(patch, done)
  }
  const queue = direct ? undefined : createFrameQueue(send)
  return {
    commit(frame: Frame) {
      if (closed) throw new Error('Mini delivery is closed')
      if (frame.version !== 1 || frame.revision !== revision + 1)
        throw new Error('Expected the next Sinex scene revision')
      revision++
      if (queue) queue.commit(frame)
      else send(frame)
    },
    dispose() {
      closed = true
      clearTimeout(timer)
      queue?.dispose()
      projection.dispose()
    },
  }
}
