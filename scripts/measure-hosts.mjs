// Read captured pixels only. Browser color management converts tagged images
// into the same sRGB observation space, without altering the archived images.
import { strict as assert } from 'node:assert'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import {
  loadDesktop,
  loadHosts,
  loadWidths,
  verifyDesktop,
  verifyHostMeasurements,
  verifyWidths,
} from './report/hosts.mjs'

async function measure({ url, frame, w }) {
  const { id, os, width, height, scale: s, top } = frame
  const image = new Image()
  image.src = url
  await image.decode()
  if (image.naturalWidth !== width || image.naturalHeight !== height)
    throw Error('Unexpected dimensions')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  ctx.drawImage(image, 0, 0)
  const data = ctx.getImageData(0, 0, width, height).data
  const mini = os === 'wechat' || os === 'douyin'
  const rgb = (c) => [c >> 16, (c >> 8) & 255, c & 255]
  const round = (n) => Number(n.toFixed(3))
  const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const fail = (msg) => {
    throw Error(os + ' ' + id + ' ' + msg)
  }
  function pixel(x, y) {
    x = Math.floor(x)
    y = Math.floor(y)
    if (x < 0 || y < 0 || x >= width || y >= height) fail('sample outside screenshot ' + [x, y])
    const i = 4 * (width * y + x)
    return [data[i], data[i + 1], data[i + 2]]
  }
  const delta = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
  const rectangles = {},
    ink = {},
    observations = {}
  // Project a measured color onto the line between the adjacent fills. The
  // half-coverage crossing tolerates subpixel edges and JPEG chroma subsampling.
  function fraction(p, color, outside) {
    let dot = 0,
      len = 0
    for (let i = 0; i < 3; i++) {
      const d = color[i] - outside[i]
      dot += d * (p[i] - outside[i])
      len += d * d
    }
    return dot / len
  }
  function box(name, left, y1, right, y2, fill, outside, above = outside) {
    const c = rgb(fill)
    function edge(axis, where, dir, along, back) {
      const bg = rgb(back)
      const at = where * s + (axis === 'x' ? 0 : top)
      const offsets = []
      for (let line = -2; line <= 2; line++) {
        const a = along * s + (axis === 'x' ? top : 0) + line
        const coverage = (p) => fraction(axis === 'x' ? pixel(p, a) : pixel(a, p), c, bg)
        const radius = Math.ceil(4 * s)
        for (let d = -radius; d <= radius; d++) {
          const p = Math.floor(at) + dir * d
          const first = coverage(p - dir),
            last = coverage(p)
          if (first < 0.5 && last >= 0.5 && coverage(p + dir) > 0.45) {
            offsets.push((p + 0.5 - (dir * (last - 0.5)) / (last - first) - at) / s)
            break
          }
        }
      }
      if (offsets.length < 3) fail(name + ' missing ' + axis + ' edge at ' + where)
      return round(median(offsets))
    }
    const x = left + Math.min((right - left) / 2, 32)
    const y = y1 + Math.min((y2 - y1) / 2, 22)
    const offsets = [
      edge('x', left, 1, y, outside),
      edge('y', y1, 1, x, above),
      edge('x', right, -1, y, outside),
      edge('y', y2, -1, x, outside),
    ]
    const diff = []
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        diff.push(delta(pixel(x * s + i, top + (y1 + Math.min(7, (y2 - y1) / 2)) * s + j), c))
    rectangles[name] = { offsets, edge: Math.max(...offsets.map(Math.abs)), channel: median(diff) }
  }
  // Measure the visible extent of a glyph group. For text fields ignore a
  // narrow blinking caret that spans almost the full line height.
  function text(name, x1, y1, x2, y2, background, originX = 0, originY = top, field = false) {
    const bg = rgb(background),
      bounds = [Infinity, Infinity, -Infinity, -Infinity]
    let count = 0
    for (let x = Math.round(x1 * s); x < Math.round(x2 * s); x++) {
      const rows = []
      let longest = 0,
        run = 0
      for (let y = Math.round(originY + y1 * s); y < Math.round(originY + y2 * s); y++) {
        if (delta(pixel(x, y), bg) < 60) {
          run = 0
          continue
        }
        longest = Math.max(longest, ++run)
        rows.push(y)
      }
      if (!rows.length || (field && longest >= 16 * s)) continue
      bounds[0] = Math.min(bounds[0], x / s - originX)
      bounds[1] = Math.min(bounds[1], (rows[0] - originY) / s)
      bounds[2] = Math.max(bounds[2], (x + 1) / s - originX)
      bounds[3] = Math.max(bounds[3], (rows.at(-1) + 1 - originY) / s)
      count += rows.length
    }
    if (count < 10 * s * s) fail('missing ink ' + name)
    ink[name] = { bounds: bounds.map(round), area: round(count / (s * s)) }
  }
  function runs(y1, y2, predicate) {
    const spans = []
    let active = false
    for (let y = Math.round(y1); y < Math.round(y2); y++) {
      const match = predicate(y)
      if (match && !active) spans.push([y, y])
      if (match) spans.at(-1)[1] = y + 1
      active = match
    }
    return spans
  }
  const surface = 0xf5f7fb,
    blue = 0x3058f4,
    white = 0xffffff,
    night = 0x121623
  if (os === 'macos' && w === 960) {
    // 920-point container, 22-point insets, 18-point gap. The cards are
    // adjacent at this width. The narrow layout places tasks below the counter.
    box('counter', 42, 84, 471, 296, blue, surface)
    box('increment', 66, 226, 312, 272, white, blue)
    box('reset', 324, 226, 447, 272, 0x2545bd, blue)
    box('tasks', 489, 84, 918, 350, white, surface)
    box('newTask', 509, 286, 816, 330, surface, white)
    box('list', 42, 368, 918, 414, white, surface)
  } else if (['studio-zh', 'studio-first', 'studio-dark'].includes(id)) {
    const dark = id === 'studio-dark'
    const bg = dark ? night : surface,
      card = dark ? 0x202738 : white,
      accent = dark ? 0x416cf6 : blue
    box('counter', 22, 84, w - 22, 296, accent, bg)
    box('increment', 46, 226, 46 + ((w - 104) * 2) / 3, 272, white, accent)
    box('reset', 58 + ((w - 104) * 2) / 3, 226, w - 46, 272, 0x2545bd, accent)
    box('tasks', 22, 314, w - 22, 580, card, bg)
    box('newTask', 42, 516, w - 124, 560, bg, card)
    box('list', 22, 598, w - 22, 644, card, bg)
    text('mark', 18, 24, 59, 63, bg)
    text('title', 60, 24, 160, 63, bg)
    text('caption', 41, 101, 198, 130, accent)
    text('number', 41, 131, 148, 215, accent)
    text('heading', 37, 330, 200, 361, card)
    text('checkbox', 72, 368, 285, 413, card)
    text('footer', w / 2 - 106, 651, w / 2 + 106, 688, bg, w / 2)
  }
  if (id === 'studio-edit' || id === 'studio-wrap') {
    const edit = id === 'studio-edit',
      fill = rgb(edit ? blue : 0x606d83)
    const spans = runs(
      top + s * (edit ? 320 : 170),
      height,
      (y) =>
        [60, 93].every((d) => delta(pixel(width - d * s, y), fill) < 14) &&
        delta(pixel(width - 144 * s, y), rgb(surface)) < 12,
    )
    const button = spans.find(([a, b]) => b - a > 9 * s)
    if (!button) fail('missing Add button')
    observations.addTop = button[0]
    if (edit) text('entry', 50, 7, 124, 37, surface, 0, button[0], true)
    else
      for (let n = 0; n < 3; n++)
        text('line' + (n + 1), 72, 0, w - 42, 21, white, 0, button[0] - (69 - 21 * n) * s)
  }
  if (id === 'studio-list' || id === 'studio-scroll') {
    if (id === 'studio-list') {
      box('back', 22, 84, w - 22, 130, blue, surface)
      text('record1', 30, 155, 166, 191, white)
    }
    const spans = runs(
      top + 60 * s,
      height - (mini ? 34 : 50) * s,
      (y) => pixel(width / 2, y)[0] >= 251,
    ).filter(([a, b]) => b - a >= 46 * s)
    const pitches = spans.slice(1).map(([a], i) => round((a - spans[i][0]) / s))
    observations.rows = spans.length
    observations.pitch = pitches
    if (id === 'studio-list' && spans.length) observations.firstTop = round((spans[0][0] - top) / s)
  }
  if (id.startsWith('stride-')) {
    const page = 0xf4f5f1,
      week = 0x162621,
      track = 0x31453d
    box('units', w - 79, 19, w - 14, 57, 0xe4e9e0, page)
    box('week', 14, 76, w - 14, 289, week, page)
    box('first', 14, 396, w - 14, 464, white, page)
    box('marker', 28, 413, 34, 447, id === 'stride-filter' ? 0xffb07d : 0xc3bbff, white)
    const column = (w - 128) / 7
    for (const [i, km] of [5.4, 0, 8.6, 4.2, 6.1, 0, 12.1].entries()) {
      const x = 34 + i * (column + 10)
      const h = km ? Math.round((72 * km) / 12.1) : 72
      box('bar' + i, x, 247 - h, x + column, 247, km ? 0xc4fa77 : track, week, h < 72 ? track : week)
    }
    text('title', 10, 12, 238, 61, page)
    text('total', 29, 120, 262, 170, week)
    text('count', 10, 299, 220, 332, page)
    text('place', 44, 406, 210, 431, white)
  }
  if (id === 'palette-home') {
    const page = 0xfaf9f5
    for (const [i, c] of [0x345ddd, 0xa5e4ca, 0x204f46, 0xfad573, 0xd8e9ef].entries()) {
      const y = i === 0 ? 141 : 295 + 98 * (i - 1)
      box('swatch' + (i + 1), 20, y, w - 20, y + (i === 0 ? 146 : 90), c, page)
    }
    text('title', 15, 15, 130, 70, page)
    text('name', 30, 148, 140, 202, 0x345ddd)
    text('label', 30, 241, 180, 278, 0x345ddd)
  }
  if (mini && (id === 'studio-bottom' || id === 'before-wrap')) {
    // The indicator can overlap the center of the old footer. Read the two
    // outer ends of the ink to include that faulty frame in the measurement.
    const footer = runs(height - 85 * s, height - 3 * s, (y) => {
      let n = 0
      for (let x = Math.floor(width / 2 - 78 * s); x < width / 2 - 60 * s; x++)
        if (pixel(x, y)[0] < 175) n++
      return n >= 2
    })
    if (!footer.length) fail('missing footer')
    observations.footerClearance = round((height - footer.at(-1)[1]) / s)
  }
  if (mini && ['palette-detail', 'before-detail', 'studio-dark', 'before-dark'].includes(id)) {
    const detail = id.endsWith('detail'),
      bg = rgb(detail ? 0x345ddd : night)
    const gap = runs(height - 50 * s, height - 3 * s, (y) =>
      [0.25, 0.75].every((x) => delta(pixel(x * width, y), bg) > 35),
    )
    observations.bottomGap = round(Math.max(0, ...gap.map(([a, b]) => (b - a) / s)))
    if (id === 'palette-detail') {
      const usable = os === 'douyin' ? 707 : 719
      box('next', 24, usable - 126, w - 24, usable - 80, 0xfaf9f5, 0x345ddd)
      text('index', 18, 14, 150, 57, 0x345ddd)
      text('copy', 151, 7, 228, 37, 0x345ddd, 0, top + (352 + (usable - 707) / 2) * s)
      const border = runs(height - 90 * s, height - 30 * s, (y) =>
        [0.31, 0.69].every((x) => pixel(x * width, y)[0] > 148),
      )
      if (!border.length) fail('missing bottom button border')
      observations.lastButtonClearance = round((height - border.at(-1)[1]) / s)
    }
  }
  if (os === 'ios' || os === 'android') {
    // Include the actual system bands. Occupancy allows for OS icons and
    // clocks while catching a white clear or an inset-sized content leak.
    const dark = id === 'studio-dark'
    const bottom = os === 'ios' ? 102 : 63
    const bg = rgb(
      dark ? night : id === 'before-bars' ? white : id.startsWith('stride-') ? 0xf4f5f1 : surface,
    )
    function band(y1, y2, x1, x2) {
      let matches = 0,
        contrast = 0
      for (let y = y1; y < y2; y++)
        for (let x = 0; x < width; x++) {
          const i = 4 * (y * width + x),
            r = data[i],
            g = data[i + 1],
            b = data[i + 2]
          if (Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2])) <= 2) matches++
          if (
            x > x1 * width &&
            x < x2 * width &&
            (dark ? Math.min(r, g, b) > 160 : Math.max(r, g, b) < 125)
          )
            contrast++
        }
      return { fill: round(matches / (width * (y2 - y1))), contrast }
    }
    observations.status = band(0, top, 0.06, 0.25)
    // The system keyboard owns the lower band while a field is being edited.
    if (!['studio-edit', 'stride-filter'].includes(id))
      observations.navigation = band(height - bottom, height, 0.38, 0.62)
  }
  return { rectangles, ink, observations }
}

const from = 'docs/results'
const { screens, states, frames, devices } = loadHosts(from)
const desktop = loadDesktop(from, screens).frames
const widths = loadWidths(from, screens)
const browser = await chromium.launch()
const results = {}
const extra = {}
const pairs = {}
try {
  const page = await browser.newPage()
  for (const [key, frame] of Object.entries({ ...frames, ...desktop, ...widths })) {
    try {
      const w = frame.logicalWidth ?? devices[frame.os]?.width ?? frame.width / frame.scale
      const raw = await page.evaluate(measure, { url: screens[key], frame, w })
      const target = widths[key] ? pairs : desktop[key] ? extra : results
      target[key] = { sha256: frame.sha256, ...raw }
    } catch (e) {
      console.error(key, e.message)
      process.exitCode = 1
    }
  }
} finally {
  await browser.close()
}
mkdirSync('test-results', { recursive: true })
for (const [id, { keys }] of Object.entries(states)) {
  const reference = results[keys[2] ?? keys[0]]
  for (const entry of [...keys.map((key) => results[key]), extra['desktop/' + id]]) {
    if (!entry || !reference) continue
    for (const [item, val] of Object.entries(entry.ink)) {
      const ref = reference.ink[item]
      val.offset = +Math.max(...val.bounds.map((v, i) => Math.abs(v - ref.bounds[i]))).toFixed(3)
      val.coverage = +(val.area / ref.area).toFixed(3)
    }
  }
}
function save(name, samples, geometry) {
  const output = JSON.stringify(samples, null, 2) + '\n'
  writeFileSync('test-results/' + name + '.json', output)
  const path = from + '/' + name + '.json'
  if (process.argv.includes('--record')) writeFileSync(path, output)
  else {
    const previous = JSON.parse(readFileSync(path, 'utf8'))
    for (const [key, frame] of Object.entries(geometry))
      assert.equal(previous[key]?.sha256, frame.sha256, key + ' changed since the last recording')
  }
}
console.table(verifyHostMeasurements(frames, results))
console.table(verifyDesktop(desktop, extra, results))
console.table(verifyWidths(widths, pairs, frames, results))
save('mini-visual', results, frames)
save('desktop-visual', extra, desktop)
save('same-width', pairs, widths)
