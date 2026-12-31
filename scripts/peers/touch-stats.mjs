import assert from 'node:assert/strict'
import { contentLayer, median, names, order, quantile } from './stats.mjs'

// DOWN can draw a press state. Count only post-release buffers and expose
// both ends of the observed interval. No attempt to infer photon latency.
export function touchRows(r) {
  const times = r.actualNs.map(BigInt)
  assert.ok(times.length && times.every((n, i) => i === 0 || n > times[i - 1]))
  let previous = 0n
  const rows = r.steps.map((step, i) => {
    const { downNs, upNs, verifiedNs, cells, mask } = step
    const [down, up, verified] = [downNs, upNs, verifiedNs].map(BigInt)
    assert.ok(previous < down && down < up && up < verified)
    assert.equal(cells, (i % 4 === 0 || i % 4 === 3) !== r.reverse ? 1 : 24)
    assert.ok(Number.isInteger(mask))
    if (i) assert.notEqual(mask, r.steps[i - 1].mask)
    previous = verified
    // The screenshot is asynchronous. The visible result can latch after the
    // request but before readback finishes. Keep this interval open until the
    // next DOWN (or the final ring read) so a slow update cannot be hidden.
    const next = r.steps[i + 1]
    const until = next ? BigInt(next.downNs) : times.at(-1) + 1n
    const frames = times.filter((t) => t >= up && t < until)
    assert.ok(frames.length, 'Missing presentation after release at step ' + i)
    const ms = (t) => Number(t - up) / 1e6
    return {
      cells,
      first: ms(frames[0]),
      last: ms(frames.at(-1)),
      frames: frames.length,
      readMs: ms(verified),
    }
  })
  assert.ok(times[0] < BigInt(r.steps[0].downNs))
  return rows.slice(4)
}
export function touchStats(report, name, cells) {
  const trials = report.runs
    .filter((r) => r.name === name)
    .map((r) =>
      touchRows(r)
        .map((s, i) => ({ ...s, round: r.round, step: i + 5 }))
        .filter((s) => s.cells === cells),
    )
  const rows = trials.flat()
  const last = rows.map((s) => s.last)
  const first = rows.map((s) => s.first)
  return {
    n: last.length,
    first50: median(first),
    first95: quantile(first, 0.95),
    p50: median(last),
    p95: quantile(last, 0.95),
    p99: quantile(last, 0.99),
    max: Math.max(...last),
    multiple: rows.filter((s) => s.frames > 1).length,
    afterRequest: rows.filter((s) => s.last > s.readMs).length,
    over50: last.filter((t) => t > 50).length,
    medians: trials.map((group) => median(group.map((s) => s.last))),
    events: rows,
  }
}
export function validateTouch(report) {
  assert.ok(Date.parse(report.completed) > Date.parse(report.started))
  assert.ok(report.runs.length && report.runs.length % 16 === 0)
  assert.equal(new Set(names.map((n) => report.apks[n].sha256)).size, 4)
  for (const n of names) {
    assert.ok(report.apks[n].bytes > 0)
    assert.match(report.apks[n].sha256, /^[a-f0-9]{64}$/)
  }
  const first = report.runs[0]
  function validateRun(r) {
    assert.equal(r.reverse, r.round % 2 === 0)
    assert.equal(contentLayer(r.layer, r.name, true), r.layer)
    assert.ok(r.width > 0 && r.density > 0 && r.top >= 0)
    if (r.host) assert.ok(r.host.cores > 0 && r.host.busyPct >= 0 && r.host.busyPct <= 100)
    assert.deepEqual(
      [r.width, r.density, r.top, r.refreshNs],
      [first.width, first.density, first.top, first.refreshNs],
    )
    assert.match(r.pngSha256, /^[a-f0-9]{64}$/)
    assert.equal(r.verified, 37)
    assert.equal(r.steps.length, 36)
    assert.ok(r.overlaps.length && r.overlaps.every((n) => Number.isInteger(n) && n > 0))
    assert.equal(touchRows(r).length, 32)
  }
  report.runs.forEach((r, i) => {
    assert.equal(r.round, 1 + Math.floor(i / 4))
    assert.equal(r.name, order(r.round - 1)[i % 4])
    validateRun(r)
  })
  if (report.control) {
    assert.equal(report.control.runs.length, report.runs.length / 4)
    const original = report.control.apks.sinex
    assert.match(original.sha256, /^[a-f0-9]{64}$/)
    assert.ok(original.bytes > 0)
    assert.notEqual(original.sha256, report.apks.sinex.sha256)
    report.control.runs.forEach((r, i) => {
      assert.equal(r.name, 'sinex')
      assert.equal(r.round, i + 1)
      validateRun(r)
      const other = report.runs.find((t) => t.name === 'sinex' && t.round === r.round)
      assert.equal(
        Date.parse(r.started) < Date.parse(other.started),
        r.round % 4 === 1 || r.round % 4 === 0,
      )
      assert.deepEqual(
        r.steps.map((x) => x.mask),
        other.steps.map((x) => x.mask),
        'Input outcomes differ',
      )
    })
  }
}
