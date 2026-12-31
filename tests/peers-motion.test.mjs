import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { auditMotion, locateFrame } from '../scripts/peers/motion.mjs'
import { motionArchive } from '../scripts/peers/motion-archive.mjs'
import { inspectList } from '../scripts/peers/screen.mjs'
const folder = 'docs/results/peers'
const motion = join(folder, 'motion')
const load = (path) => JSON.parse(readFileSync(join(folder, path)))

test('both visual runs reconstruct all intermediate scroll steps and 1,418 original card measurements', () => {
  const { batches, inspected, cards, unmatched, maxError, images } = motionArchive(
    folder,
    load('android.json').apks,
  )
  assert.deepEqual([inspected, cards, unmatched, maxError], [93, 1418, 0, 0.5])
  for (const phase of ['forward', 'reverse']) {
    const report = auditMotion(join(motion, phase))
    assert.deepEqual(report, batches[phase].audit)
    for (const { records, summary } of Object.values(report.runs)) {
      assert.equal(summary.reversals, 0)
      assert.equal(summary.distinct, summary.interior)
      assert.ok(summary.first < 50 && summary.last >= 290)
      for (const r of records) {
        assert.equal(r.unmatched.length, 0)
        assert.ok(r.deltaPx <= 0.5)
        for (const { top, bottom } of r.cards) assert.ok(top > 142 && bottom < 2361)
      }
    }
  }
  const stalled = batches.stalled.capture.frames.reactnative
  assert.equal(stalled.length, 60)
  const distinct = new Set(stalled.map((f) => f.sha256))
  assert.equal(distinct.size, 3)
  let content
  for (const digest of distinct) {
    const bytes = Buffer.from(images[digest].split(',')[1], 'base64')
    const image = PNG.sync.read(bytes)
    const crop = image.data.subarray(142 * 1080 * 4, 2361 * 1080 * 4)
    assert.ok(crop.equals(content ?? crop))
    content = crop
  }
})

test('a card cut by the white navigation area is excluded, and OCR errors remain visible', () => {
  const frame = readFileSync(join(motion, 'forward/nativeview-01.png'))
  const full = inspectList(frame, 2.625)
  assert.equal(full.cards.at(-1).bottom, 2424)
  const safe = inspectList(frame, 2.625, { topInset: 143, bottomInset: 64 })
  assert.equal(safe.cards.length, full.cards.length - 1)
  const r = load('motion/forward/audit.json').runs.nativeview.records[0]
  assert.deepEqual(safe.cards, r.cards)
  const mixed = r.text.slice()
  mixed[2] = mixed[1]
  const flagged = locateFrame(r.cards, mixed)
  assert.equal(flagged.step, r.step)
  assert.deepEqual(flagged.unmatched, [r.first + 2])
  assert.throws(
    () =>
      locateFrame(
        r.cards,
        mixed.map(() => mixed[0]),
      ),
    /infer/,
  )
  const shifted = structuredClone(r.cards)
  shifted[3].top += 8
  assert.ok(locateFrame(shifted, r.text).deltaPx > 7)
})
