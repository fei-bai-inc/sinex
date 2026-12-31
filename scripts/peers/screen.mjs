import assert from 'node:assert/strict'
import { PNG } from 'pngjs'

// Detect all complete cards at the same x. Verify both text columns are
// populated in each band, not just the outer shape of an empty placeholder.
export function inspectList(png, density, { topInset = 0, bottomInset = 0 } = {}) {
  const { width, height, data } = PNG.sync.read(png)
  const pad = width / density < 380 ? 14 : 22
  const x = Math.round((pad + 11) * density)
  const cards = []
  let start = -1
  for (let y = 0; y <= height; y++) {
    const p = (y * width + x) * 4
    const white = y < height && data[p] === 255 && data[p + 1] === 255 && data[p + 2] === 255
    if (white && start === -1) start = y
    if (white || start === -1) continue
    // A white card clipped by a white system bar may look full-height when
    // measured only by colour. Require both edges inside the app viewport.
    if (start >= topInset && y <= height - bottomInset && Math.abs((y - start) / density - 50) < 1.5) {
      const ink = [0, 0]
      const from = Math.round((pad + 12) * density)
      for (let row = start + 3; row < y - 3; row++) {
        for (let col = from; col < width - from; col++) {
          const pos = (row * width + col) * 4
          if (data[pos] < 160 && data[pos + 1] < 170 && data[pos + 2] < 180) ink[+(col > width / 2)]++
        }
      }
      assert.ok(
        ink.every((n) => n > 40 * density * density),
        'Missing text in card at y=' + start,
      )
      cards.push({ top: start, bottom: y, ink })
    }
    start = -1
  }
  assert.ok(cards.length >= Math.floor(height / density / 52) - 4, 'Not enough complete rows')
  for (let i = 1; i < cards.length; i++)
    assert.ok(Math.abs(cards[i].top - cards[i - 1].top - 52 * density) <= 1.1, 'Inconsistent row pitch')
  return { width, height, cards }
}
export function compareLists(a, b) {
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  assert.equal(a.cards.length, b.cards.length)
  const maxDelta = Math.max(
    ...a.cards.flatMap(({ top, bottom }, i) => [
      Math.abs(top - b.cards[i].top),
      Math.abs(bottom - b.cards[i].bottom),
    ]),
  )
  assert.ok(maxDelta <= 2, 'Row edges differ by ' + maxDelta + 'px')
  return maxDelta
}
