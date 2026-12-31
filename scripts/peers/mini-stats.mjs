import assert from 'node:assert/strict'
import { median, quantile } from './stats.mjs'

export const modes = ['native', 'sinex', 'binding']
export const isList = (experiment) => experiment === 'list' || experiment === 'template'
export function validateExperiment(experiment, platform) {
  const wechatOnly = ['literal', 'split', 'padded', 'plain', 'text', 'direct']
  assert.ok(
    experiment === undefined ||
      isList(experiment) ||
      experiment === 'rows' ||
      (platform === 'wechat' && wechatOnly.includes(experiment)),
    'Unexpected mini-program experiment for this host',
  )
}
export const trialModes = (raw) =>
  raw.experiment === 'template'
    ? ['native', 'sinex', 'template']
    : ['rows', 'list'].includes(raw.experiment)
      ? ['native', 'sinex', 'rows']
      : modes
export const trialLoads = (raw) => (isList(raw.experiment) ? [12, 28] : [1, 24])
export const miniLabels = {
  native: '手写原生',
  sinex: 'Sinex',
  binding: '仅模板',
  rows: 'Sinex rows',
  template: 'Sinex 行模板',
}
export function validateMini(r, platform) {
  assert.equal(r.schema, 1)
  assert.equal(r.platform, platform)
  validateExperiment(r.experiment, platform)
  assert.ok(['Date.now', 'performance.now', 'getPerformance().now'].includes(r.clock))
  assert.ok(r.divisor === 1 || r.divisor === 1000)
  assert.ok(r.size.width > 0 && r.size.height > 0 && r.size.scale > 0)
  assert.ok(Number.isInteger(r.rounds) && r.rounds > 0 && r.rounds <= 12)
  assert.ok(
    Number.isInteger(r.warmup) &&
      r.warmup > 0 &&
      Number.isInteger(r.count) &&
      r.count > 0 &&
      r.count + r.warmup < 200,
  )
  assert.equal(r.trials.length, r.rounds * 6)
  const sizes = new Map()
  const list = isList(r.experiment)
  if (list) {
    assert.deepEqual(r.list, {
      count: 100000,
      pitch: 52,
      block: 12,
      visible: 8,
      guard: 4,
      slots: 28,
      jump: 1212,
    })
    assert.ok((r.count + r.warmup) * r.list.jump + 24 <= r.list.count)
  }
  const order = trialModes(r)
  r.trials.forEach(({ round, mode, cells, verified, samples }, idx) => {
    const expectedRound = 1 + Math.floor(idx / 6)
    assert.equal(round, expectedRound)
    const condition = ([0, 1, 5, 2, 4, 3][idx % 6] + round - 1) % 6
    assert.equal(mode, order[condition % 3])
    assert.equal(cells, trialLoads(r)[condition < 3 ? 0 : 1])
    assert.equal(verified, r.count + r.warmup)
    assert.equal(samples.length, r.count)
    for (const [i, s] of samples.entries()) {
      assert.equal(s.length, list ? 4 : 3)
      const [prep, total, bytes] = s
      assert.ok(
        s.every(Number.isSafeInteger) &&
          prep >= 0 &&
          total >= prep &&
          bytes >= 11 &&
          bytes < (list ? 65536 : 4096),
      )
      if (list) {
        const head = r.size.width < 380 ? 140 : 148
        assert.equal(s[3], head + (r.warmup + i + 1) * (cells === 12 ? 12 : 1212) * 52)
      }
      const key = (mode === 'binding' ? 'sinex' : mode) + cells + (list ? '/' + i : '')
      if (!sizes.has(key)) sizes.set(key, bytes)
      assert.equal(bytes, sizes.get(key), 'Unexpected patch shape')
    }
  })
}
export function miniStats(r, mode, cells) {
  const trials = r.trials.filter((t) => t.mode === mode && t.cells === cells)
  const samples = trials.flatMap((t) => t.samples)
  const ms = (s) => s[1] / 1000
  const totals = samples.map(ms)
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
  return {
    n: samples.length,
    p50: median(totals),
    p95: quantile(totals, 0.95),
    p95ByRound: trials.map((t) => quantile(t.samples.map(ms), 0.95)),
    p99: quantile(totals, 0.99),
    max: Math.max(...totals),
    mean: mean(totals),
    before: mean(samples.map((s) => s[0] / 1000)),
    host: mean(samples.map((s) => (s[1] - s[0]) / 1000)),
    bytes: median(samples.map((s) => s[2])),
    medians: trials.map((t) => median(t.samples.map(ms))),
    means: trials.map((t) => mean(t.samples.map(ms))),
  }
}
