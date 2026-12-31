import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { miniPrograms } from '../packages/cli/dist/index.js'
import { buildPeer } from '../scripts/peers/mini-build.mjs'
import { replay } from '../scripts/peers/mini-test.mjs'
import {
  contentLayer,
  order,
  readRing,
  mergeRings,
  presentationStats,
  androidStats,
  scrollSensitivity,
  quantile,
  median,
} from '../scripts/peers/stats.mjs'

test('mini builds preserve existing samples, their project and the input fingerprints', async () => {
  const { mkdirSync, readFileSync, readdirSync, writeFileSync } = await import('node:fs')
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const cwd = mkdtempSync(join(tmpdir(), 'sinex-preserve-trial-'))
  try {
    const root = join(cwd, 'test-results/peers/mini/done')
    mkdirSync(root, { recursive: true })
    const files = ['wechat.json', 'wechat-inputs.json']
    for (const file of files) writeFileSync(join(root, file), 'previous ' + file)
    const script = fileURLToPath(new URL('../scripts/peers/mini.mjs', import.meta.url))
    for (const args of [[], ['wechat', '--collect'], ['wechat', '--experiment=list']]) {
      const r = spawnSync(process.execPath, [script, '--output=done', ...args], {
        encoding: 'utf8',
        timeout: 10000,
        cwd,
      })
      assert.equal(r.status, 1)
      assert.match(r.stderr, /Choose a new --output/)
      assert.deepEqual(readdirSync(root).sort(), files.toSorted())
      for (const file of files) assert.equal(readFileSync(join(root, file), 'utf8'), 'previous ' + file)
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('scroll sensitivity omits exactly one paired round and pools intervals again', async () => {
  const { readFileSync } = await import('node:fs')
  const file = 'docs/results/peers/android.json'
  const r = JSON.parse(readFileSync(file))
  const before = JSON.stringify(r)
  const cases = scrollSensitivity(r)
  assert.equal(cases.length, 12)
  for (const { omitted, stats } of cases) {
    const rest = { ...r, runs: r.runs.filter((x) => x.round !== omitted) }
    assert.equal(rest.runs.length, r.runs.length - 4)
    for (const [name, s] of Object.entries(stats)) {
      const summary = androidStats(rest, name).summary
      assert.equal(s.n, summary.n)
      assert.equal(s.p95Ms, summary.p95)
      assert.equal(s.pooledP99Ms, summary.pooledP99)
      assert.equal(s.omittedSlow, androidStats(r, name).summary.slow - summary.slow)
    }
  }
  assert.equal(cases[1].stats.sinex.omittedSlow, 47)
  assert.equal(cases[1].stats.sinex.pooledP99Ms.toFixed(2), '26.65')
  assert.equal(JSON.stringify(r), before)
  assert.deepEqual(scrollSensitivity({ runs: r.runs.slice(0, 4) }), [])
  assert.throws(() => scrollSensitivity({ runs: r.runs.slice(0, -1) }), /Incomplete round/)
  assert.throws(() => scrollSensitivity({ runs: [...r.runs, r.runs[0]] }), /Repeated peer/)
})

test('balanced Android schedule and correct Flutter BLAST surface, not launch window', () => {
  const schedule = Array.from({ length: 4 }, (_, i) => order(i))
  const pairs = schedule.flatMap((row) => row.slice(1).map((n, i) => row[i] + '-' + n))
  assert.equal(new Set(pairs).size, 12)
  for (let i = 0; i < 4; i++) assert.equal(new Set(schedule.map((r) => r[i])).size, 4)
  const id = 'dev.sinex.peer.flutter/io.flutter.embedding.android.FlutterActivity'
  const target = '45a1 SurfaceView[' + id + '](BLAST)#53'
  const lines = [id + '#43', '45a1 SurfaceView[' + id + ']#52', target]
    .map((layer) => 'RequestedLayerState{' + layer + ' parentId=32}')
    .join('\n')
  assert.equal(contentLayer(lines, 'flutter'), target)
  assert.equal(contentLayer(id + '#43', 'flutter'), undefined)
  assert.throws(() => contentLayer(lines + '\n' + target, 'flutter'))
})
test('overlapping frame rings preserve the actual present column, exact timestamps and lost-sample errors', () => {
  const t = 9800000000000000n
  const input = (times) =>
    '16666666\n' +
    times.map((i) => '0 ' + (t + BigInt(i)) + ' 100').join('\n') +
    '\n0 9223372036854775807 0'
  const a = readRing(input([1, 2, 3, 3, 4]))
  const b = readRing(input([3, 4, 5]))
  const c = readRing(input([6, 7]))
  assert.deepEqual(mergeRings([a, b]), {
    refreshNs: 16666666,
    actualNs: [1, 2, 3, 4, 5].map((n) => String(t + BigInt(n))),
    overlaps: [2],
  })
  assert.throws(() => mergeRings([a, c]))
  assert.throws(() => readRing(input([5, 4])))
  assert.throws(() => mergeRings([a, readRing(input([2, 4, 6]))]))
})
test('time-window statistics retain a long stall and use the same boundaries for all peers', () => {
  const actualNs = Array.from({ length: 334 }, (_, i) =>
    String(9900000000000000n + 16666666n * BigInt(i + (i >= 100 ? 3 : 0))),
  )
  const s = presentationStats({ actualNs, refreshNs: 16666666 })
  assert.equal(s.slow, 1)
  assert.equal(s.max, 66.666664)
  assert.ok(s.fps > 59 && s.fps < 60)
  assert.equal(quantile([4, 3, 2, 1], 0.5), 2)
  assert.equal(median([4, 3, 2, 1]), 2.5)
  assert.throws(() => presentationStats({ actualNs: actualNs.slice(0, 15), refreshNs: 16666666 }))
})
test('all five compiled mini-program peers agree and reject background, dropped or corrupt callbacks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sinex-peers-'))
  try {
    for (const d of miniPrograms) {
      const out = await buildPeer(d, { root, count: 3, warmup: 2, rounds: 6 })
      replay(out, d)
      replay(out, d, { hide: true })
      replay(out, d, { missingCallback: true })
      replay(out, d, { corrupt: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('virtual window trials verify every retained row, patch and offset on five dialects', async () => {
  const { readFileSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const { validateMini } = await import('../scripts/peers/mini-stats.mjs')
  const root = mkdtempSync(join(tmpdir(), 'sinex-list-probe-'))
  try {
    for (const d of miniPrograms) {
      const out = await buildPeer(d, { root, count: 3, warmup: 2, rounds: 2, experiment: 'list' })
      const run = replay(out, d)
      assert.equal(run.trials.length, 12)
      assert.deepEqual(
        run.trials.map((t) => t.cells).sort((a, b) => a - b),
        [...Array(6).fill(12), ...Array(6).fill(28)],
      )
      const altered = structuredClone(run)
      altered.trials[0].samples[0][3] += 52
      assert.throws(() => validateMini(altered, d.name))
      replay(out, d, { corrupt: true })
      replay(out, d, { missingCallback: true })
      if (!['wechat', 'douyin'].includes(d.name)) continue
      for (const batch of [1, 2]) {
        const path = 'docs/results/peers/probes/' + d.name + '-list-' + batch
        const measured = JSON.parse(readFileSync(path + '.json'))
        validateMini(measured, d.name)
        const inputs = JSON.parse(readFileSync(path + '-inputs.json'))
        for (const ext of [d.markup, d.stylesheet]) {
          const file = 'pages/home/index.' + ext
          assert.equal(
            createHash('sha256')
              .update(readFileSync(join(out, file)))
              .digest('hex'),
            inputs[file],
          )
        }
      }
    }
    await assert.rejects(buildPeer(miniPrograms[0], { root, experiment: 'list', count: 81, warmup: 4 }))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('full-height list crops keep both columns across all eight rows and deep offsets', async () => {
  const { readFileSync } = await import('node:fs')
  const { PNG } = await import('pngjs')
  for (const batch of [1, 2]) {
    const { first, area, shots } = JSON.parse(
      readFileSync('docs/results/peers/probes/dy-list-images-' + batch + '.json'),
    )
    assert.equal(first, batch === 1 ? 1 : 70297)
    const [a, b] = ['native', 'sinex'].map((id) => {
      const { image, rows, ids } = shots[id]
      for (let n = first; n < first + 8; n++)
        assert.equal(ids[rows.indexOf(n)], String(n).padStart(6, '0'))
      return PNG.sync.read(Buffer.from(image.split(',')[1], 'base64'))
    })
    assert.deepEqual(
      [a.width, b.width, area.x, area.y, area.width, area.height],
      [786, 786, 0, 342, 786, 832],
    )
    let pixels = 0,
      max = 0
    const ink = [Array(16).fill(0), Array(16).fill(0)]
    for (let y = 0; y < area.height; y++)
      for (let x = 0; x < a.width; x++) {
        const p = ((y + area.y) * a.width + x) * 4
        let diff = 0
        for (let i = 0; i < 3; i++) diff = Math.max(diff, Math.abs(a.data[p + i] - b.data[p + i]))
        if (diff) pixels++
        max = Math.max(max, diff)
        for (let i = 0; i < 2; i++) {
          const image = i ? b : a
          if (image.data[p] < 180 && image.data[p + 1] < 180 && image.data[p + 2] < 180)
            ink[i][Math.floor(y / 104) * 2 + Number(x >= 393)]++
        }
      }
    assert.ok(ink.flat().every((n) => n > 500))
    assert.deepEqual([pixels, max], [area.pixels, area.max])
    assert.ok(max <= 2)
  }
})

for (const [file, mode] of [
  ['douyin-captures', 'sinex'],
  ['probes/dy-captures', 'rows'],
])
  test('mini-program screenshots preserve the published grid and RGB values in ' + mode, async () => {
    const { readFileSync } = await import('node:fs')
    const { PNG } = await import('pngjs')
    const { area, shots } = JSON.parse(readFileSync('docs/results/peers/' + file + '.json'))
    const [a, b] = [shots.native, shots[mode]].map((shot) =>
      PNG.sync.read(Buffer.from(shot.image.split(',')[1], 'base64')),
    )
    assert.deepEqual([a.width, a.height], [b.width, b.height])
    assert.equal(area.width, a.width)
    assert.ok(area.y + area.height <= a.height && area.height >= 640)
    let changed = 0,
      dark = 0
    for (let y = area.y; y < area.y + area.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const p = (y * a.width + x) * 4
        if (
          a.data[p] !== b.data[p] ||
          a.data[p + 1] !== b.data[p + 1] ||
          a.data[p + 2] !== b.data[p + 2]
        )
          changed++
        if (a.data[p] < 100 && a.data[p + 1] < 120 && a.data[p + 2] < 120) dark++
      }
    }
    assert.ok(dark > 9000)
    assert.equal(dark, area.dark)
    assert.equal(changed, area.pixels)
    assert.equal(changed, 0)
  })
test('touch result excludes DOWN, distinguishes first feedback from settled presentation and keeps long tails', async () => {
  const { touchRows } = await import('../scripts/peers/touch-stats.mjs')
  const actualNs = ['0'],
    steps = []
  for (let i = 0; i < 8; i++) {
    const t = i * 1000000000 + 1000
    steps.push({
      cells: i % 4 === 0 || i % 4 === 3 ? 1 : 24,
      mask: i,
      downNs: String(t),
      upNs: String(t + 80000000),
      verifiedNs: String(t + 300000000),
    })
    actualNs.push(String(t + 16000000), String(t + 100000000), String(t + 165000000))
  }
  const r = { actualNs, steps, reverse: false }
  const rows = touchRows(r)
  assert.equal(rows.length, 4)
  assert.deepEqual(rows[0], { cells: 1, first: 20, last: 85, frames: 2, readMs: 220 })
  const late = actualNs.toSpliced(16, 0, String(4_305_001_000))
  const delayed = touchRows({ ...r, actualNs: late })[0]
  assert.equal(delayed.readMs, 220)
  assert.equal(delayed.last, 225)
  assert.equal(delayed.frames, 3)
  assert.throws(() => touchRows({ ...r, actualNs: actualNs.slice(0, -2) }), /Missing presentation/)
  assert.throws(() => touchRows({ ...r, reverse: true }))
})

test('WeChat variations reproduce the recorded WXML, serialize the intended fields and never change app builds', async () => {
  const { readFileSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const root = mkdtempSync(join(tmpdir(), 'sinex-we-probes-'))
  const d = miniPrograms.find((d) => d.name === 'wechat')
  try {
    for (const [i, experiment] of ['literal', 'split', 'padded', 'plain', 'text', 'direct'].entries()) {
      const out = await buildPeer(d, { root, count: 3, warmup: 2, rounds: 2, experiment })
      const file = 'pages/home/index.wxml'
      const hash = createHash('sha256')
        .update(readFileSync(join(out, file)))
        .digest('hex')
      const expected = JSON.parse(
        readFileSync('docs/results/peers/probes/wx-' + (i + 1) + '-inputs.json'),
      )
      assert.equal(hash, expected[file])
      replay(out, d)
    }
    await assert.rejects(buildPeer(d, { root, experiment: 'missing' }))
    await assert.rejects(
      buildPeer(
        miniPrograms.find((p) => p.name === 'douyin'),
        { root, experiment: 'split' },
      ),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('archived scroll measurements reconstruct from all four screenshots and reject a real blank preflight', async () => {
  const { readFileSync } = await import('node:fs')
  const { inspectList, compareLists } = await import('../scripts/peers/screen.mjs')
  const { validateAndroid } = await import('../scripts/peers/stats.mjs')
  const read = (name) => readFileSync('docs/results/peers/' + name)
  const data = JSON.parse(read('android.json'))
  validateAndroid(data)
  const ref = data.warmups[0].screen
  const repeat = JSON.parse(read('confirm/android.json'))
  validateAndroid(repeat)
  assert.deepEqual(repeat.apks, data.apks)
  assert.equal(repeat.runs.length, 16)
  for (const [report, prefix] of [
    [data, ''],
    [repeat, 'confirm/scroll-'],
  ]) {
    for (const r of report.runs.slice(0, 4)) {
      const screen = inspectList(read(prefix + r.name + '.png'), report.density)
      assert.deepEqual(screen, r.screen)
      assert.equal(compareLists(ref, screen), 0)
    }
  }
  const pilot = 'preflight/reactnative-12-invalid'
  assert.ok(presentationStats(JSON.parse(read(pilot + '.json'))).intervals.length > 50)
  assert.throws(
    () => inspectList(read(pilot + '.png'), data.density),
    /Missing text|Not enough complete rows/,
  )
  const altered = structuredClone(data)
  altered.runs[5].actualNs.splice(10, 1)
  assert.throws(() => validateAndroid(altered))
})

test('pacing trial retains every pair, all APK inputs and the slowest intervals', async () => {
  const { readFileSync } = await import('node:fs')
  const { paceStats } = await import('../scripts/peers/stats.mjs')
  const study = JSON.parse(readFileSync('docs/results/peers/probes/pace.json'))
  const [base, candidate] = paceStats(study)
  assert.equal(base.rounds, 8)
  assert.equal(candidate.rounds, 8)
  assert.equal(candidate.cpuMs, 695)
  assert.ok(candidate.worst > 230 && candidate.p95 > base.p95)
  const wrong = structuredClone(study)
  wrong.proof.paced.files['assets/app.js'] = 'different'
  assert.throws(() => paceStats(wrong))
  study.records.splice(4, 1)
  assert.throws(() => paceStats(study))
})

test('release comparison pairs equal inputs, checks hashes and keeps the original long stall visible', async () => {
  const { readFileSync } = await import('node:fs')
  const { validateTouch, touchStats } = await import('../scripts/peers/touch-stats.mjs')
  const read = (key) => JSON.parse(readFileSync('docs/results/peers/' + key + '.json'))
  const original = read('touch-first')
  const proof = read('apk-pair')
  const data = read('touch')
  validateTouch(original)
  validateTouch(data)
  assert.equal(original.apks.sinex.sha256, proof.immediate.sha256)
  assert.equal(data.apks.sinex.sha256, proof.batched.sha256)
  assert.equal(data.control.apks.sinex.sha256, original.apks.sinex.sha256)
  assert.equal(data.control.runs.length, 8)
  const s = touchStats(original, 'sinex', 24)
  const slow = s.events.find((r) => r.last === s.max)
  assert.deepEqual([slow.round, slow.step], [7, 22])
  assert.ok(slow.first > 1100)
  assert.equal(s.n, 128)
  const broken = structuredClone(data)
  broken.control.runs[0].steps[11].mask ^= 1
  assert.throws(() => validateTouch(broken), /Input outcomes differ/)
  const reversed = structuredClone(data)
  reversed.control.runs[0].started = reversed.runs[0].started
  assert.throws(() => validateTouch(reversed))
})

test('both generated mini templates keep input, image and action bindings on every dialect', async () => {
  const { readFileSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const root = mkdtempSync(join(tmpdir(), 'sinex-text-probes-'))
  try {
    for (const d of miniPrograms) {
      const out = await buildPeer(d, { root, count: 4, warmup: 2, rounds: 2, experiment: 'rows' })
      const xml = readFileSync(join(out, 'pages/home/index.' + d.markup), 'utf8')
      const files = { wechat: ['wx-7', 'wx-8'], douyin: ['dy-1', 'dy-2'] }[d.name] ?? []
      for (const file of files) {
        const expected = JSON.parse(readFileSync('docs/results/peers/probes/' + file + '-inputs.json'))
        assert.equal(
          createHash('sha256').update(xml).digest('hex'),
          expected['pages/home/index.' + d.markup],
        )
      }
      const attr = d.directive + (d.separator ?? ':')
      assert.ok(xml.includes(attr + 'for="' + (d.loop === 'in' ? 'item in nodes' : '{{nodes}}') + '"'))
      assert.equal(xml.includes(attr + 'key="id"'), d.keyed !== false)
      for (const expr of [
        '{{item.css}}',
        '{{item.text}}',
        '{{item.placeholder}}',
        '{{item.source}}',
        'data-id="{{item.id}}"',
        '{{item.checked}}',
        'nodes[item][4]',
        (d.input ?? 'bindinput') + '="input"',
        d.tap + '="tap"',
      ])
        assert.ok(xml.includes(expr), expr)
      replay(out, d)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('all independent repeat captures match their run and the recorded per-region pixel counts', async () => {
  const { readFileSync } = await import('node:fs')
  const { verifyScreens } = await import('../scripts/peers/verify-touch.mjs')
  const folder = 'docs/results/peers/confirm'
  const pixels = verifyScreens(folder)
  assert.deepEqual(pixels, JSON.parse(readFileSync(join(folder, 'pixels.json'))))
  assert.ok(pixels.every((p) => p.compared > 0 && p.content === 0))
})

test('standalone mini-program byte counts exclude the benchmark and both builds update identical cells', async () => {
  const { readFileSync } = await import('node:fs')
  const { runInNewContext } = await import('node:vm')
  const { createMiniState } = await import('sinex/mini-testing')
  const { buildSizePair } = await import('../scripts/peers/size-pair.mjs')
  const root = mkdtempSync(join(tmpdir(), 'sinex-package-pair-'))
  try {
    for (const d of miniPrograms) {
      const r = await buildSizePair(d, root)
      assert.ok(r.native.total > r.sharedCssBytes && r.sinex.total > r.sharedCssBytes)
      const path = (app, ext) => join(root, d.name, app, 'pages/home/index.' + ext)
      const file = (app, ext) => readFileSync(path(app, ext), 'utf8')
      const nativeCss = file('native', d.stylesheet),
        sinexCss = file('sinex', d.stylesheet)
      assert.equal(
        nativeCss.slice(0, nativeCss.indexOf('.native-grid')),
        sinexCss.slice(0, sinexCss.indexOf('.sx {')),
      )
      for (const app of ['native', 'sinex']) {
        const size = Object.values(r[app].files).reduce((n, f) => n + f.size, 0)
        assert.equal(size, r[app].total)
        assert.doesNotMatch(file(app, 'js'), /Calibrating|SinexPeers|Binding only|No callback within/)
      }
      function load(app) {
        let page
        runInNewContext(
          file(app, 'js'),
          {
            Page: (x) => {
              page = x
            },
            [d.api]: { getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }) },
            setTimeout,
            clearTimeout,
            console,
          },
          { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
        )
        return page
      }
      const n = load('native'),
        s = load('sinex')
      const state = createMiniState()
      const raw = {
        data: { ...n.data },
        setData(delta) {
          Object.assign(this.data, delta)
        },
      }
      s.onLoad.call(state)
      n.onLoad.call(raw)
      function compare() {
        const cells = state.snapshot().nodes.filter((v) => /^\d{4}$/.test(v.text))
        assert.equal(cells.length, 24)
        cells.forEach((node, i) => {
          assert.equal(node.text, raw.data['v' + i])
          const active = i === 0 ? raw.data.activeFirst : raw.data.activeRest
          assert.ok(node.css.toLowerCase().includes(active ? '#b7d6fa' : '#e0f3ec'))
        })
      }
      compare()
      for (const all of [false, true, false, true, true]) {
        const label = all ? 'Update 24' : 'Update 1'
        const id = state.snapshot().nodes.find((n) => n.label === label).id
        s.tap.call(state, { currentTarget: { dataset: { id } } })
        n[all ? 'updateAll' : 'updateOne'].call(raw)
        compare()
      }
      s.onUnload.call(state)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
