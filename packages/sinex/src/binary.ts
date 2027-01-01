import type { Frame, Color } from './portable/protocol.js'

function rgba(hex: Color) {
  const value = Number.parseInt(hex.slice(1), 16)
  return hex.length === 7 ? ((value << 8) | 255) >>> 0 : value
}

// QuickJS does not require a TextEncoder polyfill. Encode directly into the transaction.
function utf8(bytes: Uint8Array, index: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    let c = text.codePointAt(i)!
    if (c > 0xffff) i++
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd
    if (c < 128) {
      bytes[index++] = c
      continue
    }
    if (c < 2048) bytes[index++] = 192 | (c >> 6)
    else {
      if (c < 65536) bytes[index++] = 224 | (c >> 12)
      else {
        bytes[index++] = 240 | (c >> 18)
        bytes[index++] = 128 | ((c >> 12) & 63)
      }
      bytes[index++] = 128 | ((c >> 6) & 63)
    }
    bytes[index++] = 128 | (c & 63)
  }
  return index
}

/** SX01 for ordinary scenes, SX02/SX03 for windowed lists. Little-endian fields. */
export function encodeFrame(frame: Frame): ArrayBuffer {
  let result: ArrayBuffer | undefined
  createFrameWriter((bytes, length) => {
    result = bytes.slice(0, length)
  })(frame)
  return result!
}

/** The sink must consume [0,length) synchronously. The next commit reuses this allocation. */
export function createFrameWriter(sink: (buffer: ArrayBuffer, length: number) => void) {
  let bytes = new Uint8Array(256)
  let data = new DataView(bytes.buffer)
  return function write(frame: Frame) {
    if (frame.scrollCoverage && !frame.scrollRange) throw new Error('Missing scroll range')
    let capacity =
      (frame.scrollCoverage ? 64 : frame.scrollRange ? 48 : 32) +
      4 * ((frame.order?.length ?? 0) + frame.removed.length)
    for (const p of frame.changed)
      capacity +=
        56 +
        ((p.source ?? p.text).length + (p.label === p.text ? 0 : p.label.length)) * 3 +
        (p.role === 'input' ? 12 + (p.placeholder?.length ?? 0) * 3 : 0)
    if (capacity > bytes.length) {
      bytes = new Uint8Array(Math.max(capacity, Math.min(1024 * 1024, bytes.length * 2)))
      data = new DataView(bytes.buffer)
    }
    let cursor = 0
    function u32(value: number) {
      data.setUint32(cursor, value, true)
      cursor += 4
    }
    function f32(value: number) {
      data.setFloat32(cursor, value, true)
      cursor += 4
    }
    function string(value: string) {
      const start = cursor
      cursor = utf8(bytes, cursor + 4, value)
      data.setUint32(start, cursor - start - 4, true)
    }
    u32(frame.scrollCoverage ? 0x33305853 : frame.scrollRange ? 0x32305853 : 0x31305853)
    u32(frame.revision)
    f32(frame.width)
    f32(frame.height)
    f32(frame.contentHeight)
    u32(frame.order?.length ?? 0xffffffff)
    u32(frame.removed.length)
    u32(frame.changed.length)
    if (frame.scrollRange) {
      // Exact JS thresholds avoid missing a boundary at fractional row heights.
      data.setFloat64(cursor, frame.scrollRange.start, true)
      data.setFloat64(cursor + 8, frame.scrollRange.end ?? Infinity, true)
      cursor += 16
      if (frame.scrollCoverage) {
        data.setFloat64(cursor, frame.scrollCoverage.start, true)
        data.setFloat64(cursor + 8, frame.scrollCoverage.end ?? Infinity, true)
        cursor += 16
      }
    }
    if (frame.order) for (const id of frame.order) u32(id)
    for (const id of frame.removed) u32(id)
    for (const p of frame.changed) {
      u32(p.id)
      f32(p.x)
      f32(p.y)
      f32(p.w)
      f32(p.h)
      u32(rgba(p.fill))
      u32(rgba(p.border))
      u32(rgba(p.ink))
      f32(p.radius)
      f32(p.borderWidth)
      f32(p.size)
      u32(
        (p.bold ? 1 : 0) |
          (p.align === 'center' ? 2 : p.align === 'end' ? 4 : 0) |
          (p.disabled ? 8 : 0) |
          (p.role === 'button' ? 16 : p.role === 'checkbox' ? 32 : 0) |
          (p.checked ? 64 : 0) |
          (p.role === 'image' ? 128 : 0) |
          (p.transitionMs << 8) |
          (p.fit === 'cover' ? 1 << 24 : p.fit === 'stretch' ? 2 << 24 : 0) |
          (!p.label ? 1 << 26 : 0) |
          (p.animateLayout ? 1 << 27 : 0) |
          (p.role === 'input' ? 1 << 28 : 0) |
          (p.autoCorrect === false ? 1 << 29 : 0) |
          (p.role === 'text' && !p.text ? 1 << 30 : 0),
      )
      string(p.source ?? p.text)
      string(p.label === p.text ? '' : p.label)
      if (p.role === 'input') {
        u32(p.editSequence ?? 0)
        f32(p.inset ?? 0)
        string(p.placeholder ?? '')
      }
    }
    sink(bytes.buffer, cursor)
    // Avoid pinning a one-off large mount for the lifetime of a surface.
    if (bytes.length > 1024 * 1024) {
      bytes = new Uint8Array(256)
      data = new DataView(bytes.buffer)
    }
  }
}
