// Match a responsive, library-authored React Native screen to its expected
// logical boxes. Use real captures for color and text, not JS scene dumps.
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { nativeTop } from './report/hosts.mjs'

const devices = { chromium: 2, webkit: 2 }
if (!process.argv.includes('--web')) {
  devices.ios = Number(process.env.IOS_DPR ?? 3)
  devices.android = Number(process.env.ANDROID_DPR ?? 2.625)
}
const report = {}
for (const state of ['home', 'units', 'filter']) {
  const reference = new Map()
  for (const [platform, scale] of Object.entries(devices)) {
    const name = platform + '-' + state
    const image = PNG.sync.read(readFileSync('test-results/stride/' + name + '.png'))
    const { width, height, data } = image
    const w = width / scale
    assert.ok(w >= 380 && w <= 510, 'Use the portrait reference size for ' + name)
    const delta = (x, y, fill) => {
      const pos = 4 * (Math.floor(y) * width + Math.floor(x))
      return Math.max(...[16, 8, 0].map((bits, k) => Math.abs(data[pos + k] - ((fill >> bits) & 255))))
    }
    const top = ['ios', 'android'].includes(platform) ? nativeTop(platform, width, height, scale) : 0
    assert.ok(delta(2, top + 3, 0xf4f5f1) <= 2, name + ' expected paper background')
    const rectangles = {}
    const ink = {}
    function check(id, x, y, x2, y2, fill) {
      const midX = ((x + x2) * scale) / 2
      const midY = top + ((y + y2) * scale) / 2
      function edge(horizontal, start, direction) {
        const expected = start * scale + (horizontal ? 0 : top)
        for (let n = -Math.ceil(3 * scale); n <= Math.ceil(3 * scale); n++) {
          const p = Math.floor(expected) + n * direction
          const d = horizontal ? delta(p, midY, fill) : delta(midX, p, fill)
          if (d <= 2) return Math.abs(p + Number(direction < 0) - expected) / scale
        }
        throw Error(name + ' missing ' + id + ' edge at ' + start)
      }
      const e = Math.max(edge(true, x, 1), edge(true, x2, -1), edge(false, y, 1), edge(false, y2, -1))
      const d = delta(midX, top + (y + 3) * scale, fill)
      assert.ok(e <= 1.01, name + ' ' + id + ' geometry drift ' + e)
      assert.ok(d <= 2, name + ' ' + id + ' color drift ' + d)
      rectangles[id] = { edge: +e.toFixed(3), channel: d }
    }
    check('units', w - 79, 19, w - 14, 57, 0xe4e9e0)
    check('week', 14, 76, w - 14, 289, 0x162621)
    check('first', 14, 396, w - 14, 464, 0xffffff)
    check('marker', 28, 413, 34, 447, state === 'filter' ? 0xffb07d : 0xc3bbff)
    const column = (w - 128) / 7
    for (const [i, km] of [5.4, 0, 8.6, 4.2, 6.1, 0, 12.1].entries()) {
      const x = 34 + i * (column + 10)
      const h = km ? Math.round((72 * km) / 12.1) : 72
      check('bar' + i, x, 247 - h, x + column, 247, km ? 0xc4fa77 : 0x31453d)
    }
    // All four crops below are left anchored regardless of screen width.
    for (const [id, x, y, r, b, bg] of [
      ['title', 10, 12, 238, 61, 0xf4f5f1],
      ['total', 29, 120, 262, 170, 0x162621],
      ['count', 10, 299, 220, 332, 0xf4f5f1],
      ['place', 44, 406, 210, 431, 0xffffff],
    ]) {
      const bounds = [Infinity, Infinity, 0, 0]
      let count = 0
      for (let j = top + Math.floor(y * scale); j < top + b * scale; j++)
        for (let i = Math.floor(x * scale); i < r * scale; i++) {
          if (delta(i, j, bg) < 65) continue
          bounds[0] = Math.min(bounds[0], i / scale)
          bounds[1] = Math.min(bounds[1], (j - top) / scale)
          bounds[2] = Math.max(bounds[2], (i + 1) / scale)
          bounds[3] = Math.max(bounds[3], (j + 1 - top) / scale)
          count++
        }
      const area = count / (scale * scale)
      assert.ok(area > 100, name + ' missing ' + id)
      if (platform === 'chromium') reference.set(id, { bounds, area })
      const ref = reference.get(id)
      const e = Math.max(...bounds.map((v, k) => Math.abs(v - ref.bounds[k])))
      const ratio = area / ref.area
      assert.ok(
        e <= 2.01 && ratio > 0.6 && ratio < 1.4,
        name + ' ' + id + ' ink drift ' + e + ' coverage ' + ratio,
      )
      ink[id] = { offset: +e.toFixed(3), coverage: +ratio.toFixed(3) }
    }
    report[name] = { scale, width, height, top, rectangles, ink }
    console.log(
      name,
      'edges',
      Math.max(...Object.values(rectangles).map((v) => v.edge)),
      'ink',
      Math.max(...Object.values(ink).map((v) => v.offset)),
    )
  }
}
const file = process.argv.includes('--web') ? 'web-parity' : 'parity'
writeFileSync('test-results/stride/' + file + '.json', JSON.stringify(report, null, 2) + '\n')
