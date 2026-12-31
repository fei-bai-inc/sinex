import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presentation } from '../scripts/surface-stats.mjs'

test('SurfaceFlinger comparison uses only the last 120 actual intervals, preserving nanoseconds', () => {
  const start = 12345678901234567n
  const step = 16666666n
  const row = (n) => '0\t' + (start + n * step) + '\t0'
  const input = [
    '16666666',
    '0\t0\t0',
    row(-50n),
    row(0n),
    ...Array.from({ length: 119 }, (_, i) => row(BigInt(i + 1))),
    row(119n),
    row(121n),
    '9\t9223372036854775807\t9',
  ]
  const stats = presentation(input.join('\n'))
  assert.equal(stats.intervals, 120)
  assert.equal(stats.actualNs[0], String(start))
  assert.equal(stats.over1_5Periods, 1)
  assert.equal(stats.p95us, 16666.666)
  assert.equal(stats.maxUs, 33333.332)
  assert.equal(stats.intervalUs.length, 120)
})
test('SurfaceFlinger comparison rejects incomplete, reversed or invalid traces', () => {
  assert.throws(() => presentation('16666666\n0 7 0'), /121/)
  assert.throws(() => presentation('16666666\n0 32 0\n0 24 0'), /Unordered/)
  assert.throws(() => presentation('0\n0 7 0'), /period/)
})
