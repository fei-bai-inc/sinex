import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { strict as assert } from 'node:assert'
import { nativeTop } from './report/hosts.mjs'

// The reference is the shared screen's design geometry in logical pixels, excluding OS insets.
// Compare straight edges, solid fills and visible ink bounds separately. Raster coverage
// varies with antialiasing, so an identical byte-for-byte image is not assumed.
const canvas = process.argv.includes('--canvas')
const sources = canvas
  ? { 'chromium-canvas': 1, 'webkit-canvas': 1 }
  : { 'chromium-portable': 1, 'webkit-portable': 1 }
if (!canvas && !process.argv.includes('--web')) {
  sources['native/ios'] = Number(process.env.IOS_DPR ?? 3)
  sources['native/android'] = Number(process.env.ANDROID_DPR ?? 2.625)
}
const reference = (width) => [
  ['counter', [22, 84, width - 22, 296], 0x3058f4],
  ['increment', [46, 226, 46 + ((width - 104) * 2) / 3, 272], 0xffffff],
  ['reset', [58 + ((width - 104) * 2) / 3, 226, width - 46, 272], 0x2545bd],
  ['tasks', [22, 314, width - 22, 580], 0xffffff],
  ['newTask', [42, 516, width - 124, 560], 0xf5f7fb],
  ['list', [22, 598, width - 22, 644], 0xffffff],
]
const report = {}
for (const [source, scale] of Object.entries(sources))
  for (const zh of [false, true]) {
    const name = source + (zh ? '-zh' : '')
    const { data, width, height } = PNG.sync.read(readFileSync('test-results/' + name + '.png'))
    assert.ok(
      scale > 0 && width / scale >= 380 && width / scale < 720,
      'Unsupported portrait geometry: ' + name,
    )
    function difference(x, y, color) {
      const i = 4 * (Math.floor(y) * width + Math.floor(x))
      return Math.max(
        Math.abs(data[i] - (color >> 16)),
        Math.abs(data[i + 1] - ((color >> 8) & 255)),
        Math.abs(data[i + 2] - (color & 255)),
      )
    }
    const safe = source.startsWith('native/') ? nativeTop(source.slice(7), width, height, scale) : 0
    assert.ok(
      difference(2, safe + 3, 0xf5f7fb) <= 2,
      'Missing light theme or unexpected safe area: ' + name,
    )
    assert.ok(height - safe >= 688 * scale, 'Screenshot is too short: ' + name)
    const table = {}
    for (const [id, [left, top, right, bottom], color] of reference(width / scale)) {
      function edge(horizontal, ref, direction) {
        const start = ref * scale + (horizontal ? 0 : safe)
        for (let d = -5; d <= 5; d += 1 / scale) {
          const p = Math.floor(start + direction * d * scale)
          const x = horizontal ? p : (left + 31) * scale
          const y = horizontal ? safe + (top + 22) * scale : p
          if (difference(x, y, color) <= 2)
            return Math.abs(p + (direction === 1 ? 0 : 1) - start) / scale
        }
        throw Error(name + ' missing ' + id + ' boundary near ' + ref)
      }
      const error = Math.max(
        edge(true, left, 1),
        edge(true, right, -1),
        edge(false, top, 1),
        edge(false, bottom, -1),
      )
      const delta = difference((left + 27) * scale, safe + (top + 8) * scale, color)
      assert.ok(delta <= 2, name + ' ' + id + ' color drift ' + delta)
      assert.ok(error <= 1.01, name + ' ' + id + ' geometry drift ' + error)
      table[id] = { maxLogicalOffset: Number(error.toFixed(3)), maxChannelDelta: delta }
    }
    const ink = {}
    const center = width / scale / 2
    // Each crop isolates one item on a solid background. Compare the four extremes
    // against a 390 x 844, 1x Chromium reference. The footer is anchored at the center.
    const samples = [
      ['mark', [18, 24, 59, 63], 0xf5f7fb, [23, 31, 52, 58], 473],
      ['title', [60, 24, 160, 63], 0xf5f7fb, [67, 34, 141, 56], 750],
      [
        'caption',
        [41, 101, 198, 130],
        0x3058f4,
        zh ? [46, 111, 147, 124] : [46, 112, 175, 123],
        zh ? 600 : 722,
      ],
      ['number', [41, 131, 148, 215], 0x3058f4, [50, 154, 83, 201], 944],
      [
        'heading',
        [37, 330, 200, 361],
        0xffffff,
        zh ? [43, 339, 113, 356] : [42, 341, 157, 359],
        zh ? 472 : 736,
      ],
      [
        'checkbox',
        [72, 368, 285, 413],
        0xffffff,
        zh ? [74, 381, 180, 395] : [74, 383, 252, 398],
        zh ? 547 : 692,
      ],
      [
        'footer',
        [center - 106, 651, center + 106, 688],
        0xf5f7fb,
        // "React + Zustand / Sinex UI", Manrope 13 at 1x. The advance
        // including side bearings is 156.234 logical pixels.
        [center - 77, 666, center + 77, 676],
        493,
      ],
    ]
    for (const [id, [l, t, r, b], background, expected, area] of samples) {
      const bounds = [Infinity, Infinity, 0, 0]
      let count = 0
      for (let y = safe + Math.round(t * scale); y < safe + Math.round(b * scale); y++) {
        for (let x = Math.round(l * scale); x < Math.round(r * scale); x++) {
          if (difference(x, y, background) < 60) continue
          bounds[0] = Math.min(bounds[0], x / scale)
          bounds[1] = Math.min(bounds[1], (y - safe) / scale)
          bounds[2] = Math.max(bounds[2], (x + 1) / scale)
          bounds[3] = Math.max(bounds[3], (y - safe + 1) / scale)
          count++
        }
      }
      const deviation = Math.max(...bounds.map((value, i) => Math.abs(value - expected[i])))
      const coverage = count / (scale * scale * area)
      assert.ok(deviation <= 2.01, name + ' ' + id + ' ink bounds drift ' + deviation)
      assert.ok(coverage > 0.6 && coverage < 1.4, name + ' ' + id + ' ink coverage ' + coverage)
      ink[id] = {
        bounds: bounds.map((v) => Number(v.toFixed(3))),
        maxLogicalOffset: Number(deviation.toFixed(3)),
        relativeArea: Number(coverage.toFixed(3)),
      }
    }
    report[name] = { width, height, scale, safeTopPixels: safe, rectangles: table, ink }
    console.log(
      name +
        ' · max edge offset ' +
        Math.max(...Object.values(table).map((item) => item.maxLogicalOffset)) +
        ' logical px, max fill delta ' +
        Math.max(...Object.values(table).map((item) => item.maxChannelDelta)) +
        '/255' +
        ', max ink offset ' +
        Math.max(...Object.values(ink).map((item) => item.maxLogicalOffset)) +
        ' logical px',
    )
  }
// The software keyboard scrolls the viewport by a different amount on each OS.
// Find the enabled Add button, then check that the adjacent field has visible text.
for (const [source, scale] of Object.entries(sources)) {
  const name = source + '-edit'
  const { width, height, data } = PNG.sync.read(readFileSync('test-results/' + name + '.png'))
  let top = 0
  for (let y = Math.round(320 * scale); y < height; y++) {
    const p = 4 * (width * y + Math.round(width - 56 * scale))
    if (
      Math.abs(data[p] - 48) < 4 &&
      Math.abs(data[p + 1] - 88) < 4 &&
      Math.abs(data[p + 2] - 244) < 4
    ) {
      top = y
      break
    }
  }
  assert.ok(top > 0, name + ' missing enabled Add control')
  let count = 0,
    left = width,
    right = 0,
    caret = 0
  // Entry has no vertical stroke longer than 13 logical px. The solid caret is
  // 19 px tall on the GPU hosts and may blink off in a browser screenshot.
  for (let x = Math.round(50 * scale); x < Math.round(124 * scale); x++) {
    let ink = 0,
      run = 0,
      longest = 0
    for (let y = top + Math.round(8 * scale); y < top + Math.round(36 * scale); y++) {
      const p = 4 * (width * y + x)
      if (data[p] > 165 || data[p + 1] > 170 || data[p + 2] > 180) {
        run = 0
        continue
      }
      longest = Math.max(longest, ++run)
      ink++
    }
    if (longest >= 16 * scale) {
      caret++
      continue
    }
    if (ink) {
      count += ink
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
    }
  }
  const span = (right - left) / scale
  const area = count / (scale * scale)
  assert.ok(
    Math.abs(span - 38) <= 1.5 && Math.abs(left / scale - 55) <= 1.5 && area > 95 && area < 265,
    name + ' expected visible Entry, got x ' + left / scale + ' width ' + span + ' area ' + area,
  )
  if (name.startsWith('native/'))
    assert.ok(caret / scale >= 1 && caret / scale < 2.1, name + ' missing or oversized caret')
  report[name] = {
    width,
    height,
    scale,
    textX: Number((left / scale).toFixed(3)),
    textWidth: Number(span.toFixed(3)),
    textArea: Number(area.toFixed(3)),
    caretWidth: Number((caret / scale).toFixed(3)),
  }
  console.log(
    name +
      ' · edited text width ' +
      span.toFixed(2) +
      ' logical px, caret ' +
      (caret / scale).toFixed(2),
  )
}
// Submitting the long task creates exactly three 21px text boxes. Anchor to
// the muted Add button below them, so keyboard dismissal can leave any offset.
for (const [source, scale] of Object.entries(sources)) {
  const name = source + '-wrap'
  const { width, height, data } = PNG.sync.read(readFileSync('test-results/' + name + '.png'))
  const muted = (x, y) => {
    const p = 4 * (width * y + Math.round(width - x * scale))
    return (
      Math.abs(data[p] - 96) <= 3 &&
      Math.abs(data[p + 1] - 109) <= 3 &&
      Math.abs(data[p + 2] - 131) <= 3
    )
  }
  let top = 0
  for (let y = Math.round(170 * scale); y < height; y++) {
    if (muted(60, y) && muted(93, y) && muted(60, y + 3)) {
      top = y
      break
    }
  }
  assert.ok(top > 0, name + ' missing disabled button')
  const reference = [
    [75, 5, 343, 20, 1089],
    [75, 5, 313, 16, 946],
    [74, 5, 208, 16, 565],
  ]
  const lines = reference.map(([l, t, r, b, area], index) => {
    const y0 = top - (69 - 21 * index) * scale
    let count = 0,
      bounds = [Infinity, Infinity, 0, 0]
    for (let y = Math.round(y0); y < Math.round(y0 + 21 * scale); y++) {
      for (let x = Math.round(72 * scale); x < width - 42 * scale; x++) {
        if (data[4 * (width * y + x)] >= 188) continue
        bounds[0] = Math.min(bounds[0], x / scale)
        bounds[1] = Math.min(bounds[1], (y - y0) / scale)
        bounds[2] = Math.max(bounds[2], (x + 1) / scale)
        bounds[3] = Math.max(bounds[3], (y + 1 - y0) / scale)
        count++
      }
    }
    const error = Math.max(...bounds.map((value, i) => Math.abs(value - [l, t, r, b][i])))
    const coverage = count / (area * scale * scale)
    assert.ok(
      error <= 2.01,
      name + ' wrap line ' + index + ' drift ' + error + ' at ' + bounds.join(','),
    )
    assert.ok(coverage > 0.6 && coverage < 1.4, name + ' line ' + index + ' area ' + coverage)
    return {
      bounds: bounds.map((x) => Number(x.toFixed(3))),
      maxLogicalOffset: Number(error.toFixed(3)),
      relativeArea: Number(coverage.toFixed(3)),
    }
  })
  report[name] = { width, height, scale, lines }
  console.log(
    name +
      ' · 3 lines, max ink offset ' +
      Math.max(...lines.map((line) => line.maxLogicalOffset)) +
      ' logical px',
  )
}
writeFileSync(
  'test-results/' +
    (canvas ? 'canvas-parity' : process.argv.includes('--web') ? 'browser-parity' : 'parity') +
    '.json',
  JSON.stringify(report, null, 2) + '\n',
)
