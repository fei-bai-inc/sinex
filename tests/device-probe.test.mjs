import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { miniPrograms } from '@sinex/cli'
import { validate } from '../packages/cli/dist/config.js'
import { buildProbe } from '../packages/cli/dist/probe.js'
import { probeHarness } from './support/device-probe.mjs'

const custom = {
  name: 'portable',
  api: 'vendor',
  directive: 'v',
  markup: 'vml',
  stylesheet: 'vss',
  tap: 'onPress',
}
const config = validate({
  id: 'dev.test.probe',
  name: 'Probe test',
  entry: 'must-not-read.tsx',
  fontPreset: 'zh-Hans',
  miniPrograms: [custom],
  assets: { icon: 'must-not-copy.png' },
  miniPages: [{ path: 'pages/account/index', entry: 'private.tsx' }],
  mini: {
    portable: {
      project: { appid: 'local-test-id' },
      dataFormat: 'plain',
      app: { permission: 'test' },
      setDataMode: 'coalesce',
      extension: 'missing.ts',
    },
  },
})

async function build(t, target) {
  const root = await mkdtemp(resolve('tests/probe-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const paths = await buildProbe(root, config, target)
  assert.deepEqual(await readdir(join(root, 'dist')), ['_probe'])
  return paths
}
const text = (dir, path) => readFile(join(dir, path), 'utf8')
const file = 'pages/home/index.'
const body = (app) =>
  app.state
    .snapshot()
    .nodes.map((n) => n.text)
    .join(' ')
test('device probes measure each acknowledged update in five dialects and an external plain dialect', async (t) => {
  const paths = await build(t)
  const list = [...miniPrograms, custom]
  assert.equal(paths.length, list.length)
  for (const [i, d] of list.entries()) {
    const out = paths[i]
    assert.ok(out.endsWith(join('_probe', d.name)))
    assert.deepEqual(JSON.parse(await text(out, 'app.json')).pages, ['pages/home/index'])
    assert.doesNotMatch(await text(out, 'app.json'), /permission/)
    if (d === custom)
      assert.equal(JSON.parse(await text(out, 'project.config.json')).appid, 'local-test-id')
    assert.match(await text(out, file + d.markup), new RegExp(d.tap + '="tap"'))
    assert.doesNotMatch(await text(out, file + d.stylesheet), /@font-face[^}]*SinexFallback/)
    const app = probeHarness(await text(out, file + 'js'), d.api, { coarse: i === 1 })
    try {
      assert.match(body(app), /Device test/)
      assert.equal(app.patches.length, 0)
      app.mode(i === 0 ? 'duplicate' : 'normal')
      app.tap('Run test')
      app.flush()
      assert.match(body(app), /Test complete/)
      assert.equal(app.patches.length, 224)
      assert.equal(app.messages.length, 1)
      const m = app.messages[0]
      assert.equal(m.version, 1)
      assert.equal(m.platform, d.name)
      assert.equal(m.format, d === custom ? 'plain' : 'indexed')
      assert.equal(m.clock, i === 1 ? 'Date.now' : 'performance.now')
      assert.equal(m.warmup, 12)
      assert.deepEqual(
        m.results.map((r) => r.cells),
        [1, 24],
      )
      for (const [j, row] of m.results.entries()) {
        assert.equal(row.samples, 100)
        assert.equal(row.totalMs.p95, 7)
        assert.equal(row.setDataMs.p99, 7)
        assert.equal(row.jsonBytes.max, Math.max(...app.patches.slice(j * 112 + 12, (j + 1) * 112)))
      }
      assert.ok(m.results[1].jsonBytes.p95 > m.results[0].jsonBytes.p95 * 10)
      app.late()
      assert.equal(app.step(), false)
      if (i === 0) {
        app.mode('sync')
        app.tap('Run again')
        app.flush()
        assert.equal(app.messages.length, 2)
        assert.equal(app.messages[1].results[1].setDataMs.p99, 0)
      }
    } finally {
      app.unload()
    }
  }
  await assert.rejects(buildProbe(process.cwd(), config, 'macos'), /Expected a mini-program/)
})
test('callbacks that time out, fail or lose page data never produce a success report', async (t) => {
  const [out] = await build(t, 'wechat')
  const script = await text(out, file + 'js')
  for (const [mode, pattern] of [
    ['never', /No setData callback/],
    ['drop', /Page data did not match/],
    ['throw', /rejected setData/],
  ]) {
    const app = probeHarness(script, 'wx')
    app.mode(mode)
    app.tap('Run test')
    app.flush()
    app.late()
    app.flush()
    assert.equal(app.messages.length, 0)
    assert.match(body(app), pattern)
    assert.match(body(app), /Run test/)
    app.unload()
  }
})
test('hide, resize and unload invalidate pending samples and late completions', async (t) => {
  const [out] = await build(t, 'wechat')
  const script = await text(out, file + 'js')
  const app = probeHarness(script, 'wx')
  for (const action of ['hide', 'rotate', 'unload']) {
    app.mode('never')
    app.tap('Run test')
    assert.ok(app.step())
    app[action]()
    const commits = app.state.patchBytes.length
    app.late()
    app.flush()
    assert.equal(app.state.patchBytes.length, commits)
    assert.equal(app.messages.length, 0)
    if (action === 'hide') assert.match(body(app), /foreground/)
    if (action === 'rotate') assert.match(body(app), /viewport changed/)
  }
})
