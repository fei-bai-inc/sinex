// Keep the offline report builder dependency-free. The test suite independently
// reads every pixel band and reconstructs these steps via motion.mjs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { names } from './stats.mjs'

export function motionArchive(root, apks) {
  const images = {}
  const batches = {}
  let inspected = 0,
    cards = 0,
    unmatched = 0,
    maxError = 0
  for (const phase of ['forward', 'reverse', 'stalled']) {
    const folder = join(root, 'motion', phase)
    const load = (name) => JSON.parse(readFileSync(join(folder, name + '.json')))
    const capture = load('capture')
    assert.deepEqual(capture.apks, apks)
    const failed = phase === 'stalled'
    const audit = failed ? null : load('audit')
    const keys = Object.keys(capture.frames)
    assert.deepEqual(keys, failed ? ['reactnative'] : phase === 'forward' ? names : names.toReversed())
    assert.equal(Boolean(capture.finished), !failed)
    batches[phase] = { capture, audit }
    for (const id of keys) {
      const frames = capture.frames[id]
      if (failed) {
        assert.ok(frames.at(-1).after >= 24000 && frames.every((f) => !f.done))
      } else {
        const run = audit.runs[id]
        assert.equal(run.records.length, frames.length)
        assert.equal(run.records.at(-1).step, 329)
        assert.equal(run.summary.reversals, 0)
        assert.ok(run.summary.distinct >= 8)
      }
      for (const [i, frame] of frames.entries()) {
        const { file, sha256 } = frame
        assert.equal(file, id + '-' + String(i + 1).padStart(2, '0') + '.png')
        assert.match(sha256, /^[0-9a-f]{64}$/)
        const image = readFileSync(join(folder, failed ? sha256 + '.png' : file))
        assert.equal(createHash('sha256').update(image).digest('hex'), sha256)
        assert.equal(image.readUInt32BE(16), 1080)
        assert.equal(image.readUInt32BE(20), 2424)
        images[sha256] ??= 'data:image/png;base64,' + image.toString('base64')
        if (failed) continue
        const record = audit.runs[id].records[i]
        assert.equal(record.file, file)
        if (record.step <= 0 || record.step >= 329) continue
        inspected++
        cards += record.cards.length
        unmatched += record.unmatched.length
        maxError = Math.max(maxError, record.deltaPx)
      }
    }
  }
  assert.ok(inspected > 0 && cards >= inspected * 13)
  return { images, batches, inspected, cards, unmatched, maxError }
}
