import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { all, pass, unknown, fail, race, majority, field, panel } from '../../scripts/complex/gates.mjs'

function measurements(ratio = 1, variation = 0) {
  let i = 0
  function run(cpu) {
    return {
      cold: [200, 202, 205],
      frames: Array(100).fill(16),
      input: Array(20).fill(32),
      peak: 64,
      bytes: 1000,
      cpu,
      trace: String(++i).padStart(64, '0'),
    }
  }
  const series = () =>
    Array.from({ length: 10 }, () => ({
      a: run(100),
      aa: run(100 * (1 + variation)),
      b: run(100 * ratio),
      nativeview: run(99),
      reactnative: run(110),
      flutter: run(120),
    }))
  return { period: 16, workload: 'a'.repeat(64), first: series(), repeat: series() }
}

test('a missing cell never compensates for failure or becomes a pass', async () => {
  assert.equal(all([]), unknown)
  assert.equal(all([pass, unknown]), unknown)
  assert.equal(all([unknown, fail]), fail)
  assert.equal((await field('low', 'N1', undefined, 'x')).status, unknown)
  const sample = measurements()
  sample.first.pop()
  assert.equal(race('low', sample).status, unknown)
  sample.first[1].b.bytes = 1024 ** 2 + 1
  assert.equal(race('low', sample).status, fail)
  const duplicate = measurements()
  duplicate.repeat = duplicate.first
  assert.equal(race('low', duplicate).status, unknown)
})

test('bind field decisions to the build and recordings and reject a single wrong-page event', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'field-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = async (obj) => {
    const data = JSON.stringify(obj)
    const sha = createHash('sha256').update(data).digest('hex')
    await writeFile(join(dir, sha), data)
    return sha
  }
  const build = await store('test package'),
    video = await store('test recording')
  const device = {
    tier: 'low',
    physical: true,
    deviceId: 'e'.repeat(64),
    revision: 'v',
    build,
    ramGiB: 4,
    model: 'test',
    os: 'android',
    host: 'native',
    network: 'offline',
    cache: 'cold',
    temperature: 27,
    scenarios: {},
  }
  const attempts = Array.from({ length: 10 }, (_, i) => ({
    start: 100 + i,
    wrongPage: 0,
    wrongWrite: 0,
    duplicate: 0,
    late: 0,
    missing: 0,
    leaks: 0,
    mismatch: 0,
    steps: 'A B1 B2 replace refuse double system-back root'
      .split(' ')
      .map((name, ms) => ({ name, ms })),
  }))
  const score = async (measurements) => {
    const events = await store({
      attempts,
      tier: 'low',
      deviceId: device.deviceId,
      id: 'N1',
      build,
      video,
      revision: 'v',
      measurements,
    })
    device.scenarios.N1 = { events, video }
    return field('low', 'N1', device, 'v', dir)
  }
  const sample = measurements()
  sample.workload = await store('order data and steps')
  sample.reference = await store('reference package')
  for (const phase of ['first', 'repeat']) {
    for (const [round, block] of sample[phase].entries()) {
      for (const name of ['a', 'aa', 'b']) {
        block[name] = await store({
          ...block[name],
          name,
          tier: 'low',
          id: 'N1',
          phase,
          round,
          deviceId: device.deviceId,
          build: name === 'b' ? build : sample.reference,
          workload: sample.workload,
        })
      }
      for (const peer of ['nativeview', 'reactnative', 'flutter']) delete block[peer]
    }
  }
  const result = await score(sample)
  assert.equal(result.status, pass)
  assert.equal(race('low', result.raw).status, pass)
  assert.equal(race('low', result.raw, true).status, unknown)
  await writeFile(join(dir, sample.reference), 'unrelated reference')
  assert.equal(race('low', (await score(sample)).raw).status, unknown)
  await store('reference package')
  sample.repeat[0].b = sample.first[0].b
  assert.equal(race('low', (await score(sample)).raw).status, unknown)
  attempts[9].steps.pop()
  assert.equal((await score()).status, unknown)
  attempts[0].wrongPage++
  assert.equal((await score()).status, fail)
  await writeFile(join(dir, build), 'unrelated package')
  assert.equal((await score()).status, unknown)
})

test('use measured AA noise, require independent confirmation, keep slow outliers', () => {
  assert.equal(race('low', measurements(1.1)).status, pass)
  assert.equal(race('low', measurements(1.14, 0.15)).status, pass)
  assert.equal(race('low', measurements(1.15, 0.14)).status, fail)
  const once = measurements(1.2)
  delete once.repeat
  assert.equal(race('low', once).status, unknown)
  once.first[2].b.cold[0] = 3501
  assert.equal(race('low', once).status, fail)
  const sparse = measurements()
  sparse.first[9].b.frames.fill(49, 89)
  assert.equal(race('low', sparse).status, fail)
  delete sparse.first[0].a
  assert.equal(race('low', sparse, true).status, fail)
})

test('SOTA compares to the best peer per metric, missing peers and excessive noise block a claim', () => {
  assert.equal(race('mid', measurements(), true).status, pass)
  assert.equal(race('mid', measurements(1.1), true).status, fail)
  const partial = measurements()
  delete partial.first[4].flutter
  assert.equal(race('mid', partial, true).status, unknown)
  assert.equal(race('mid', measurements(1, 0.11), true).status, unknown)
})

test('partial coverage cannot stand in for the ecosystem denominator', () => {
  const results = Object.fromEntries(
    Object.values(panel).flatMap((xs) => xs.slice(0, 6).map((x) => [x, pass])),
  )
  assert.equal(majority(results).status, pass)
  delete results.zustand
  assert.equal(majority(results).status, unknown)
  for (const name of panel.widgets.slice(0, 5)) results[name] = fail
  assert.equal(majority(results).status, fail)
})
