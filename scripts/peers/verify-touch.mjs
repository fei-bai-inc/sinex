import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { validateTouch } from './touch-stats.mjs'

// Compare only matched Sinex releases pixel-for-pixel. Text rasterization
// differs across engines. Every app still needs a valid screenshot digest.
export function verifyScreens(dir) {
  const raw = JSON.parse(readFileSync(join(dir, 'touch.json')))
  validateTouch(raw)
  const read = (r, id) => {
    const suffix = r.round === 1 ? '' : '-' + r.round
    const bytes = readFileSync(join(dir, 'touch-' + id + suffix + '.png'))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), r.pngSha256)
    const image = PNG.sync.read(bytes)
    assert.equal(image.width, r.width)
    assert.ok(image.height >= r.top + Math.round(376 * r.density))
    return image
  }
  const rows = []
  for (const r of raw.runs) {
    const a = read(r, r.name)
    if (!raw.control || r.name !== 'sinex') continue
    const b = read(raw.control.runs[r.round - 1], 'immediate')
    assert.deepEqual([a.width, a.height], [b.width, b.height])
    const top = r.top,
      end = top + Math.round(376 * r.density)
    const result = {
      round: r.round,
      top,
      end,
      width: a.width,
      height: a.height,
      compared: a.width * (end - top),
      above: 0,
      content: 0,
      below: 0,
    }
    for (let p = 0; p < a.data.length; p += 4) {
      if (a.data[p] === b.data[p] && a.data[p + 1] === b.data[p + 1] && a.data[p + 2] === b.data[p + 2])
        continue
      const line = Math.floor(p / (4 * a.width))
      if (line < top) result.above++
      else if (line < end) result.content++
      else result.below++
    }
    rows.push(result)
  }
  return rows
}
