import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { names, labels, androidStats, validateAndroid, paceStats, scrollSensitivity } from './stats.mjs'
import { modes, miniStats, miniLabels, validateMini, trialModes } from './mini-stats.mjs'
import { validateTouch, touchStats } from './touch-stats.mjs'
import { motionArchive } from './motion-archive.mjs'

const dir = dirname(fileURLToPath(import.meta.url))
const project = resolve(dir, '../..')
export function buildComparison(
  root = join(project, 'docs/results/peers'),
  out = join(project, 'dist'),
) {
  const read = (name) => readFileSync(join(dir, name), 'utf8')
  const load = (name) => JSON.parse(readFileSync(join(root, name + '.json'), 'utf8'))
  const meta = load('meta')
  const android = load(meta.android)
  validateAndroid(android)
  // The accompanying methods describe this campaign, not arbitrary new runs.
  assert.equal(android.virtual, true)
  assert.equal(android.sdk, 36)
  assert.equal(android.density, 420 / 160)
  assert.equal(android.runs.length, 48)
  const repeat = load('confirm/android')
  validateAndroid(repeat)
  assert.deepEqual(repeat.apks, android.apks)
  assert.equal(repeat.runs.length, 16)
  for (const field of ['model', 'sdk', 'virtual', 'android', 'display', 'density', 'clockTicks'])
    assert.equal(repeat[field], android[field])
  for (const r of repeat.runs.slice(0, 4)) {
    const image = readFileSync(join(root, 'confirm', 'scroll-' + r.name + '.png'))
    assert.equal(createHash('sha256').update(image).digest('hex'), r.pngSha256)
  }
  const touch = load('touch')
  validateTouch(touch)
  assert.equal(touch.runs.length, 32)
  const prior = touch.control ? load('touch-first') : null
  if (prior) {
    validateTouch(prior)
    assert.equal(prior.runs.length, 32)
    const proof = load('apk-pair')
    assert.equal(proof.immediate.sha256, touch.control.apks.sinex.sha256)
    assert.equal(proof.batched.sha256, touch.apks.sinex.sha256)
    const old = proof.immediate.files
    const current = proof.batched.files
    assert.deepEqual(Object.keys(old).sort(), Object.keys(current).sort())
    assert.ok(old['assets/app.js'] && old['classes.dex'])
    assert.deepEqual(
      Object.keys(old).filter((k) => old[k] !== current[k]),
      ['lib/arm64-v8a/libsinex.so'],
    )
    for (const r of prior.runs.slice(0, 4)) {
      const png = readFileSync(join(root, 'first', r.name + '.png'))
      assert.equal(createHash('sha256').update(png).digest('hex'), r.pngSha256)
    }
    assert.deepEqual(touch.control.apks.sinex, prior.apks.sinex)
    for (const n of names.filter((n) => n !== 'sinex')) assert.deepEqual(touch.apks[n], prior.apks[n])
    assert.equal(touch.control.runs.length, 8)
    assert.equal(touch.control.runs[0].pngSha256, touch.runs[0].pngSha256)
  }
  for (const k of ['model', 'virtual', 'sdk', 'android', 'display']) assert.equal(touch[k], android[k])
  let confirm = null
  if (meta.confirm) {
    const raw = load('confirm/touch')
    validateTouch(raw)
    assert.deepEqual(raw.apks, touch.apks)
    assert.deepEqual(raw.control.apks, touch.control.apks)
    assert.equal(raw.runs.length, 16)
    for (const k of ['model', 'virtual', 'sdk', 'android', 'display']) assert.equal(raw[k], touch[k])
    for (const r of [...raw.runs, ...raw.control.runs]) {
      const id = raw.control.runs.includes(r) ? 'immediate' : r.name
      const file = 'touch-' + id + (r.round === 1 ? '' : '-' + r.round) + '.png'
      const image = readFileSync(join(root, 'confirm', file))
      assert.equal(createHash('sha256').update(image).digest('hex'), r.pngSha256)
    }
    const pixels = load('confirm/pixels')
    assert.equal(pixels.length, raw.control.runs.length)
    const group = (set, id) => ({ 1: touchStats(set, id, 1), 24: touchStats(set, id, 24) })
    const stats = Object.fromEntries(names.map((id) => [id, group(raw, id)]))
    stats.immediate = group(raw.control, 'sinex')
    confirm = { raw, pixels, stats }
  }
  const peers = Object.fromEntries(
    names.map((name) => {
      const png = readFileSync(join(root, name + '.png'))
      const first = android.runs.find((r) => r.name === name)
      assert.equal(createHash('sha256').update(png).digest('hex'), first.pngSha256)
      assert.equal(png.readUInt32BE(16), first.screen.width)
      assert.equal(png.readUInt32BE(20), first.screen.height)
      const grid = readFileSync(join(root, 'touch-' + name + '.png'))
      const input = touch.runs.find((r) => r.name === name)
      assert.equal(createHash('sha256').update(grid).digest('hex'), input.pngSha256)
      assert.equal(grid.readUInt32BE(16), first.screen.width)
      assert.equal(grid.readUInt32BE(20), first.screen.height)
      return [
        name,
        {
          ...androidStats(android, name),
          image: 'data:image/png;base64,' + png.toString('base64'),
          grid: 'data:image/png;base64,' + grid.toString('base64'),
          prior: prior ? { 1: touchStats(prior, name, 1), 24: touchStats(prior, name, 24) } : null,
          input: { 1: touchStats(touch, name, 1), 24: touchStats(touch, name, 24) },
        },
      ]
    }),
  )
  const mini = {}
  const transfers = load('probes/transport')
  assert.equal(transfers.length, 230)
  const sizes = load('sizes')
  assert.deepEqual(Object.keys(meta.mini), ['wechat', 'douyin'])
  for (const [platform, info] of Object.entries(meta.mini)) {
    const raw = load(platform)
    validateMini(raw, platform)
    assert.deepEqual([raw.rounds, raw.warmup, raw.count], [6, 12, 100])
    const stats = Object.fromEntries(
      [1, 24].map((cells) => [
        cells,
        Object.fromEntries(modes.map((mode) => [mode, miniStats(raw, mode, cells)])),
      ]),
    )
    const size = sizes.find((s) => s.platform === platform)
    assert.ok(size && size.sharedCssBytes > 0)
    for (const group of [size.native, size.sinex]) {
      const files = Object.values(group.files)
      assert.equal(files.length, 7)
      assert.equal(
        files.reduce((n, f) => n + f.size, 0),
        group.total,
      )
      assert.equal(group.files['app.js'].size + group.files['pages/home/index.js'].size, group.script)
      assert.ok(group.style >= size.sharedCssBytes)
      assert.ok(files.every((f) => /^[a-f0-9]{64}$/.test(f.sha256)))
    }
    const paired = (platform === 'wechat' ? ['wx-7', 'wx-8'] : ['dy-1', 'dy-2']).map((file) => {
      const result = load('probes/' + file)
      validateMini(result, platform)
      assert.deepEqual(
        [result.experiment, result.rounds, result.warmup, result.count],
        ['rows', 6, 12, 100],
      )
      return {
        result,
        groups: Object.fromEntries(
          [1, 24].map((n) => [n, trialModes(result).map((m) => miniStats(result, m, n))]),
        ),
      }
    })
    const payloads = ['indexed', 'rows'].map((format) => {
      const list = transfers.filter((t) => t.target === platform && t.format === format)
      const steps = [
        ['studio', 'load'],
        ['studio', 'Increment'],
        ['studio', 'Add'],
        ['studio', 'scroll 960'],
        ['stride', 'Search runs'],
      ]
      return steps.map(([app, action]) => {
        const match = list.filter((t) => t.app === app && t.action === action)
        assert.equal(match.length, 1)
        assert.equal(match[0].bytes.length, 1)
        return match[0].bytes[0]
      })
    })
    const windowTrials = (experiment) =>
      [1, 2].map((batch) => {
        const base = 'probes/' + platform + '-' + experiment + '-' + batch
        const result = load(base)
        validateMini(result, platform)
        assert.deepEqual(
          [result.experiment, result.rounds, result.warmup, result.count],
          [experiment, 6, 8, 50],
        )
        return {
          result,
          host: experiment === 'template' ? load(base + '-host') : undefined,
          groups: Object.fromEntries(
            [12, 28].map((n) => [n, trialModes(result).map((m) => miniStats(result, m, n))]),
          ),
        }
      })
    mini[platform] = {
      info,
      raw,
      stats,
      size,
      paired,
      payloads,
      windows: windowTrials('list'),
      templates: windowTrials('template'),
    }
  }
  const variants = [
    ['默认模板', 'wechat'],
    ['展开 24 个文本槽', 'probes/wx-1'],
    ['展开并独立绑定文本', 'probes/wx-2'],
    ['原生页也保留节点表', 'probes/wx-3'],
    ['对象字段', 'probes/wx-4'],
    ['只读文本分支', 'probes/wx-5'],
    ['固定网格直接绑定', 'probes/wx-6'],
  ].map(([title, file]) => {
    const raw = load(file)
    validateMini(raw, 'wechat')
    assert.deepEqual([raw.rounds, raw.warmup, raw.count], [6, 12, 100])
    const cells = [1, 24].map((n) => modes.map((m) => miniStats(raw, m, n)))
    return { title, raw, cells }
  })
  const pace = load('probes/pace')
  assert.equal(pace.proof.fifo.sha256, android.apks.sinex.sha256)
  const captures = load('douyin-captures')
  const rowCaptures = load('probes/dy-captures')
  const expected = Array.from({ length: 24 }, (_, i) =>
    String(i * 200 + mini.douyin.raw.warmup + mini.douyin.raw.count).padStart(4, '0'),
  )
  function verifyPng(shot) {
    assert.match(shot.image, /^data:image\/png;base64,/)
    const png = Buffer.from(shot.image.split(',')[1], 'base64')
    assert.equal(createHash('sha256').update(png).digest('hex'), shot.sha256)
    assert.equal(png.readUInt32BE(16), shot.width)
    assert.equal(png.readUInt32BE(20), shot.height)
  }
  const windowCaptures = [1, 2].map((batch) => {
    const capture = load('probes/dy-list-images-' + batch)
    const { first, shots } = capture
    assert.equal(first, batch === 1 ? 1 : 70297)
    const expected = Array.from({ length: batch === 1 ? 24 : 28 }, (_, i) => i + Math.max(1, first - 4))
    for (const shot of [shots.native, shots.sinex]) {
      verifyPng(shot)
      assert.deepEqual(
        [...shot.rows].sort((a, b) => a - b),
        expected,
      )
      assert.deepEqual(
        shot.rows.map((n) => String(n).padStart(6, '0')),
        shot.ids,
      )
    }
    return capture
  })
  const templateCaptures = {
    wechat: load('probes/wx-template-images-2'),
    douyin: load('probes/dy-template-images-2'),
  }
  for (const capture of Object.values(templateCaptures)) {
    assert.equal(capture.first, 70297)
    verifyPng(capture.shots.native)
    verifyPng(capture.shots.template)
  }
  for (const shot of [
    captures.shots.native,
    captures.shots.sinex,
    rowCaptures.shots.native,
    rowCaptures.shots.rows,
  ]) {
    assert.deepEqual(shot.digits, expected)
    verifyPng(shot)
  }
  const screen = android.runs[0].screen
  const error = Math.max(...android.runs.map((r) => r.edgeErrorPx))
  const devices = {
    lead: meta.lead,
    geometry:
      '四组均滚动 10,528 dp。每轮实际截图都检查了 ' +
      screen.cards.length +
      ' 张完整卡片的上下边缘和两列文字，最大纵向边缘差为 ' +
      error +
      ' 个物理像素。字形、圆角和系统栏仍有差异。点击打开 ' +
      screen.width +
      ' × ' +
      screen.height +
      ' 原图。',
  }
  const data = {
    android,
    motion: motionArchive(root, android.apks),
    withoutRound: scrollSensitivity(android),
    repeat: {
      raw: repeat,
      stats: Object.fromEntries(names.map((id) => [id, androidStats(repeat, id).summary])),
    },
    transfers,
    pacing: { raw: pace, stats: paceStats(pace) },
    rowCaptures,
    windowCaptures,
    templateCaptures,
    touch,
    confirm,
    prior,
    release: touch.control
      ? { 1: touchStats(touch.control, 'sinex', 1), 24: touchStats(touch.control, 'sinex', 24) }
      : null,
    variants,
    peers,
    labels: { ...labels, ...miniLabels },
    mini,
    captures,
    devices,
    methods: meta.methods,
  }
  const html = read('report.html')
    .replace('/* PEER_STYLE */', () => read('report.css'))
    .replace(
      '__MARK__',
      () =>
        'data:image/png;base64,' +
        readFileSync(join(project, 'examples/studio/assets/mark.png')).toString('base64'),
    )
    .replace('__DATA__', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
    .replace('/* PEER_JS */', () => read('report.js'))
  mkdirSync(out, { recursive: true })
  const file = join(out, 'sinex-peers.html')
  writeFileSync(file, html)
  console.log(file, android.runs.length, 'scroll runs,', Object.keys(mini).length, 'mini-program hosts')
  return data
}
