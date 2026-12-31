// A deterministic transport load test. The visual consumer acknowledges
// after a burst of actions, never on a wall-clock timer. No SDK required.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createMiniState } from 'sinex/mini-testing'
import { readConfig } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'

const root = resolve('examples/studio')
const config = await readConfig(root)
await mkdir('test-results', { recursive: true })
async function bundle(setDataMode) {
  const out = await mkdtemp(resolve('test-results/transport-'))
  try {
    const app = { ...config, mini: { wechat: { setDataMode } } }
    await portable(root, app, 'wechat', false, true, { out, watch() {} })
    return await readFile(join(out, 'pages/home/index.js'), 'utf8')
  } finally {
    await rm(out, { recursive: true, force: true })
  }
}
const direct = await bundle('direct')
const coalesce = await bundle('coalesce')

function exercise(script, burst, scenario) {
  let page
  runInNewContext(
    script,
    {
      Page: (definition) => {
        page = definition
      },
      wx: { getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }) },
      console,
      setTimeout,
      clearTimeout,
    },
    { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
  )
  const state = createMiniState()
  const inTransit = [],
    snapshots = []
  let peak = 0
  const host = {
    setData(patch, complete) {
      inTransit.push([JSON.stringify(patch), complete])
      peak = Math.max(peak, inTransit.length)
    },
  }
  function deliver() {
    while (inTransit.length) {
      const [json, done] = inTransit.shift()
      state.setData(JSON.parse(json))
      done?.()
    }
  }
  function press(id) {
    page.tap.call(host, { currentTarget: { dataset: { id } } })
  }
  page.onLoad.call(host)
  deliver()
  const add = state.byLabel('Increment').id
  const scroll = scenario === 'scroll'
  if (scroll) {
    press(state.byLabel('Explore 100,000 rows').id)
    deliver()
  }
  state.patchBytes.length = 0
  peak = 0
  const events = scroll ? 64 : 128
  for (let n = 1; n <= events; n++) {
    if (scroll) page.onPageScroll.call(host, { scrollTop: 160 + n * 624 })
    else press(add)
    if (n % burst === 0) {
      deliver()
      const expected = scroll ? 'Record ' + (n * 12 + 1) : String(n)
      assert.equal(state.byLabel(expected).text, expected)
      snapshots.push(state.snapshot())
    }
  }
  assert.equal(inTransit.length, 0)
  page.onUnload.call(host)
  const bytes = state.patchBytes
  return {
    snapshots,
    report: {
      patches: bytes.length,
      maxOutstanding: peak,
      totalBytes: bytes.reduce((s, b) => s + b, 0),
      maxBytes: Math.max(...bytes),
    },
  }
}

const rows = []
for (const scenario of ['counter', 'scroll'])
  for (const burst of [1, 2, 4, 8]) {
    const base = exercise(direct, burst, scenario)
    const latest = exercise(coalesce, burst, scenario)
    assert.deepEqual(latest.snapshots, base.snapshots)
    assert.equal(latest.report.maxOutstanding, 1)
    assert.equal(base.report.maxOutstanding, burst)
    if (burst <= 2) assert.equal(latest.report.totalBytes, base.report.totalBytes)
    if (burst >= 4) assert.ok(latest.report.totalBytes < base.report.totalBytes)
    rows.push({
      scenario,
      burst,
      compared: base.snapshots.length,
      direct: base.report,
      coalesce: latest.report,
    })
  }
await writeFile('test-results/mini-transport.json', JSON.stringify(rows, null, 2) + '\n')
console.table(
  rows.map(({ scenario, burst, compared, direct: a, coalesce: b }) => ({
    scenario,
    burst,
    compared,
    before: a.totalBytes,
    after: b.totalBytes,
    peakSend: b.maxBytes,
    outstanding: b.maxOutstanding,
  })),
)
