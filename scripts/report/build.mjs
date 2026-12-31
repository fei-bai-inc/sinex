// Build a portable report from the recorded traces. No network or package
// dependencies are needed to open or regenerate it.
import { strict as assert } from 'node:assert'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { buildComparison } from '../peers/report.mjs'
import {
  hash,
  loadDesktop,
  loadHosts,
  loadWidths,
  verifyDesktop,
  verifyHostMeasurements,
  verifyWidths,
} from './hosts.mjs'

const dir = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(dir, '../..')
const output = join(root, 'dist')
const from = join(root, 'docs/results')
const json = (file) => JSON.parse(readFileSync(join(from, file + '.json'), 'utf8'))
const image = (path) => 'data:image/png;base64,' + readFileSync(path).toString('base64')
const asset = (name) => image(join(from, 'screens', name + '.png'))
const text = (name) => readFileSync(join(dir, name), 'utf8')
const sum = (values) => values.reduce((a, b) => a + b, 0)
function percentile(values, q) {
  const sorted = values.slice().sort((a, b) => a - b)
  assert.ok(sorted.length > 0 && sorted.every((v) => Number.isFinite(v) && v >= 0))
  return sorted[Math.ceil(q * sorted.length) - 1]
}
function validateTraces(series, device, scene) {
  const list = json(series + '/' + device + scene)
  assert.ok(Array.isArray(list) && list.length >= 3)
  for (const sample of list) {
    assert.equal(sample.platform, device)
    const { scroll: m, intervalsUs: times } = sample
    assert.equal(times.length, 300)
    assert.equal(m.frames, times.length)
    assert.equal(m.elapsed_us, sum(times))
    assert.equal(m.interval_p50_us, percentile(times, 0.5))
    assert.equal(m.interval_p95_us, percentile(times, 0.95))
    assert.equal(m.interval_p99_us, percentile(times, 0.99))
    assert.equal(m.interval_max_us, Math.max(...times))
    assert.equal(m.gaps_over_25ms, times.filter((t) => t > 25000).length)
    assert.ok(m.checked_cells > 0)
    assert.equal(m.missing_cells, 0)
    assert.equal(m.no_visible_text, 0)
    assert.equal(m.jumps, scene === '-jumps' ? 25 : 0)
    if (m.jumps) {
      assert.equal(sample.jumpTimings.length, 25)
      for (const [i, jump] of sample.jumpTimings.entries()) {
        assert.equal(jump.intervalUs, times[i * 12])
        assert.ok(jump.workerUs > 0 && jump.workerUs + jump.deliveryUs <= jump.intervalUs + 2)
      }
    }
    if (scene === '-repaint') assert.equal(m.reused_frames, 0)
    else assert.ok(m.reused_frames >= 240)
  }
  return list
}
function loadRun(series) {
  const devices = {}
  for (const name of ['macos', 'ios', 'android']) {
    const runs = (devices[name] = {
      scroll: validateTraces(series, name, ''),
      repaint: validateTraces(series, name, '-repaint'),
      jumps: validateTraces(series, name, '-jumps'),
    })
    assert.equal(runs.scroll.length, runs.repaint.length)
    if (series === 'profile') {
      assert.equal(runs.scroll.length, 6)
      for (const sample of [...runs.scroll, ...runs.repaint, ...runs.jumps]) {
        assert.ok(sample.gpu.endsWith('push16'))
        assert.equal(sample.scroll.commits, sample.scroll.jumps ? 30 : 15)
      }
      for (const sample of runs.scroll) assert.equal(sample.scroll.reused_frames, 285)
    }
    for (const key of ['logical_width', 'logical_height', 'dpr_milli', 'checked_cells']) {
      for (const [i, run] of runs.scroll.entries())
        assert.equal(run.scroll[key], runs.repaint[i].scroll[key])
    }
  }
  const os = json(series + '/android-frames')
  const geometry = json(series + '/android-geometry')
  assert.equal(geometry.maxDelta, 0)
  assert.equal(geometry.Sinex.length, 30)
  assert.deepEqual(geometry.Sinex, geometry.ListView)
  const system = ['Sinex', 'ListView'].map((variant) => {
    const group = os.filter((r) => r.variant === variant)
    assert.ok(group.length >= 3)
    const areas = ['Native Heap', 'Code', 'Java Heap', 'Stack', 'Graphics', 'Private Other', 'System']
    for (const run of group)
      assert.equal(sum(areas.map((area) => run.memoryKiB[area])), run.postScrollPssKiB)
    const times = group.flatMap(({ frames }) => {
      const { actualNs, intervalUs } = frames
      assert.equal(intervalUs.length, 120)
      assert.equal(actualNs.length, 121)
      const values = actualNs.slice(1).map((v, i) => Number(BigInt(v) - BigInt(actualNs[i])) / 1000)
      assert.deepEqual(values, intervalUs)
      assert.ok(values.every((v) => v > 0))
      return values
    })
    return {
      variant,
      runs: group.length,
      count: times.length,
      p50: percentile(times, 0.5),
      p95: percentile(times, 0.95),
      p99: percentile(times, 0.99),
      max: Math.max(...times),
      over: times.filter((t) => t > 25000).length,
      areas: Object.fromEntries(
        areas.map((area) => [
          area,
          percentile(
            group.map((r) => r.memoryKiB[area]),
            0.5,
          ),
        ]),
      ),
      pss: percentile(
        group.map((r) => r.postScrollPssKiB),
        0.5,
      ),
    }
  })
  assert.equal(system[0].runs, system[1].runs)
  return { devices, system }
}
const { devices, system } = loadRun('profile')
const uniform = loadRun('uniform')
const active = loadRun('hosts-active')
const viewportTest = { offscreen: json('projection') }
const offscreen = viewportTest.offscreen
assert.ok(offscreen.gpuName && offscreen.backend)
assert.equal(offscreen.rounds.length, 6)
for (const round of offscreen.rounds)
  for (const column of ['uniformNs', 'pushNs']) {
    assert.equal(round[column].length, 300)
    assert.ok(round[column].every((v) => Number.isInteger(v) && v > 0))
  }
for (const name of ['android', 'ios']) {
  const pairs = json('profile/' + name + '-projection')
  assert.equal(pairs.length, 12)
  for (const [i, r] of pairs.entries()) {
    const push = i % 4 === 0 || i % 4 === 3
    assert.equal(r.platform, name)
    assert.equal(r.round, Math.floor(i / 2) + 1)
    assert.equal(r.variant, push ? 'scroll' : 'uniform')
    assert.ok(r.gpu.endsWith(push ? 'push16' : 'uniform16'))
    assert.equal(r.scroll.interval_p95_us, percentile(r.intervalsUs, 0.95))
    assert.equal(r.intervalsUs.length, 300)
    assert.equal(r.scroll.elapsed_us, sum(r.intervalsUs))
    assert.equal(r.scroll.gaps_over_25ms, r.intervalsUs.filter((t) => t > 25000).length)
    assert.equal(r.scroll.missing_cells, 0)
    assert.equal(r.scroll.mesh_bytes, pairs[0].scroll.mesh_bytes)
    assert.equal(r.scroll.reused_frames, 285)
  }
  viewportTest[name] = pairs
}
const screens = {}
for (const platform of ['ios', 'android', 'chromium', 'webkit', 'chromium-canvas', 'webkit-canvas'])
  for (const variant of ['', '-zh', '-edit', '-wrap'])
    screens[platform + variant] = asset(platform + variant)
for (const key of ['Sinex', 'ListView', 'mini-colors', 'mini-color-detail']) screens[key] = asset(key)
const stride = json('restyle')
assert.equal(stride.rounds.length, 6)
assert.equal(stride.parity.states, 18)
assert.equal(stride.parity.row.changed, stride.parity.label.changed)
assert.equal(stride.parity.label.measured, 0)
for (const [i, r] of stride.rounds.entries()) {
  assert.deepEqual(r.order, i % 2 ? ['label', 'row'] : ['row', 'label'])
  for (const key of r.order) {
    const m = r[key]
    assert.equal(m.presses, 200)
    assert.equal(m.changed, m.presses * stride.parity[key].changed)
    assert.equal(m.peak_nodes, stride.parity[key].retained)
    assert.ok(m.p50_us > 0 && m.p50_us <= m.p95_us && m.p95_us <= m.p99_us)
  }
}
const training = json('restyle-parity')
const viewRuns = json('restyle-views')
assert.equal(viewRuns.length, 64)
for (const row of viewRuns) assert.ok(row.nodes > 0 && row.maxCSSDelta < 0.01)
for (const platform of ['ios', 'android', 'chromium', 'webkit'])
  for (const state of ['home', 'units', 'filter']) {
    const key = platform + '-' + state
    assert.equal(Object.keys(training[key].rectangles).length, 11)
    assert.equal(Object.keys(training[key].ink).length, 4)
    screens['stride/' + key] = asset('stride/' + key)
  }
const parity = [...Object.values(json('parity')), ...Object.values(json('canvas-parity'))]
assert.equal(parity.length, 24)
const samples = (key) => parity.flatMap((frame) => Object.values(frame[key] ?? {}))
const max = (items, field) => Math.max(...items.map((item) => item[field]))
const strideRects = Object.values(training).flatMap((v) => Object.values(v.rectangles))
const strideInk = Object.values(training).flatMap((v) => Object.values(v.ink))
stride.edge = max(strideRects, 'edge')
stride.channel = max(strideRects, 'channel')
stride.ink = max(strideInk, 'offset')
assert.ok(stride.edge <= 1.01 && stride.channel <= 2 && stride.ink <= 2.01)
const alignment = {
  edge: max(samples('rectangles'), 'maxLogicalOffset'),
  fill: max(samples('rectangles'), 'maxChannelDelta'),
  ink: max(samples('ink'), 'maxLogicalOffset'),
  wrap: max(samples('lines'), 'maxLogicalOffset'),
}
const readback = json('gpu-readback')
assert.equal(readback.samples.length, 128)
assert.equal(readback.inlineCompared, true)
const gpu = {
  pairs: readback.samples.length,
  pixels: readback.width * readback.height * readback.samples.length,
  different: sum(readback.samples.map((r) => r.differentPixels)),
  delta: max(readback.samples, 'maxChannelDelta'),
}
assert.ok(gpu.delta <= 2)
function compiledViews(file, count) {
  const views = json(file)
  assert.equal(views.length, count)
  assert.equal(new Set(views.map((r) => [r.engine, r.width, r.dpr, r.name].join('/'))).size, count)
  for (const row of views) {
    assert.ok(row.nodes > 0 && row.pixels > 0 && row.max >= 0 && row.max <= 2)
    assert.equal(row.mismatches, 0)
    assert.equal(row.errors, 0)
  }
  return {
    cases: views.length,
    nodes: sum(views.map((r) => r.nodes)),
    pixels: sum(views.map((r) => r.pixels)),
    different: sum(views.map((r) => r.mismatches)),
    delta: max(views, 'max'),
  }
}
const projection = compiledViews('wechat-view', 42)
stride.projection = compiledViews('restyle-wechat', 36)
const web = json('profile/web')
for (const report of web.reports) {
  assert.equal(report.updates, report.batchMeansUs.length * 500)
  assert.ok(Math.abs(report.p95us - percentile(report.batchMeansUs, 0.95)) <= 0.0051)
}
const pages = json('mini-pages')
const transport = json('mini-transport')
assert.equal(transport.length, 8)
for (const record of transport) {
  assert.equal(record.compared * record.burst, record.scenario === 'scroll' ? 64 : 128)
  assert.equal(record.direct.maxOutstanding, record.burst)
  assert.equal(record.coalesce.maxOutstanding, 1)
  assert.equal(record.coalesce.patches, record.compared * Math.min(2, record.burst))
}
const projectSize = (report) => json(report).find((entry) => entry.target === 'wechat').bytes
const font = { before: projectSize('verify-pages-full'), after: projectSize('verify-pages') }
assert.equal(font.before - font.after, json('mini-pages-full').fontSheetBytes - pages.fontSheetBytes)
assert.equal(pages.fontParity.length, 30)
assert.ok(pages.fontParity.every((row) => row.max === 0 && row.different === 0))
const shape = json('shape')
assert.equal(shape.measurements.length, 2)
for (const row of shape.measurements) {
  assert.equal(row.labels, 5000)
  assert.equal(row.freshNs.length, 6)
  assert.equal(row.reuseNs.length, 6)
  assert.ok([...row.freshNs, ...row.reuseNs].every((n) => Number.isInteger(n) && n > 0))
}
const { states, frames, devices: hosts } = loadHosts(from, screens)
const measurements = json('mini-visual')
const scenes = json('mini-scenes')
const traces = json('mini-runtime')
assert.equal(scenes.length, 5 * Object.keys(states).length)
assert.equal(new Set(scenes.map((r) => r.target + '/' + r.id)).size, scenes.length)
for (const scene of scenes) {
  assert.ok(['wechat', 'douyin', 'baidu', 'alipay', 'kuaishou'].includes(scene.target))
  assert.equal(traces[scene.id].screenshot, frames['douyin/' + scene.id].sha256)
  assert.equal(scene.nodes, traces[scene.id].data.order.length)
}
const resized = json('mini-resize')
const viewports = new Set(resized.map(({ w, h, dpr, inset }) => [w, h, dpr, inset].join('/')))
assert.equal(viewports.size, 19)
for (const app of ['studio', 'stride', 'palette']) {
  const rows = resized.filter((r) => r.app === app)
  assert.equal(rows.length, viewports.size)
  assert.deepEqual(new Set(rows.map(({ w, h, dpr, inset }) => [w, h, dpr, inset].join('/'))), viewports)
}
for (const row of resized) {
  assert.deepEqual([...row.targets].sort(), ['alipay', 'baidu', 'douyin', 'kuaishou', 'wechat'])
  assert.match(row.digest, /^[0-9a-f]{64}$/)
  assert.ok(row.nodes > 0 && row.w > 0 && row.h > row.inset && row.inset >= 0 && row.dpr > 0)
}
const replay = {
  cases: scenes.length,
  nodes: sum(scenes.map((r) => r.nodes)),
  viewports: viewports.size,
  changes: sum(resized.map((r) => r.targets.length)),
}
const comparisons = json('mini-pixels')
const paired = {}
assert.equal(Object.keys(comparisons).length, 18)
for (const [key, test] of Object.entries(comparisons)) {
  const frame = frames[key]
  assert.equal(test.hostSHA256, frame.sha256, key)
  assert.equal(test.scale, frame.scale)
  assert.deepEqual(test.viewport, frame.os === 'wechat' ? [390, 719] : [393, 707])
  assert.equal(test.pixels, test.width * test.height)
  assert.equal(test.height, Math.floor(test.viewport[1] * frame.scale))
  assert.equal(test.width, frame.width)
  assert.ok(
    test.exact + test.over2 <= test.pixels &&
      test.over2 >= test.over16 &&
      test.over16 >= test.over32 &&
      test.over32 >= test.over64 &&
      test.over64 >= 0,
  )
  assert.ok(test.over16 / test.pixels < 0.06 && test.meanChannel < 5)
  const path = 'matched/' + key.replace('/', '-')
  for (const [name, sha, w, h] of [
    [path, test.webSHA256, test.webWidth, test.webHeight],
    [path + '-delta', test.deltaSHA256, test.width, test.height],
  ]) {
    const bytes = readFileSync(join(from, 'screens', name + '.png'))
    assert.equal(hash(bytes), sha, name)
    assert.equal(bytes.readUInt32BE(16), w, name)
    assert.equal(bytes.readUInt32BE(20), h, name)
    paired[name] = 'data:image/png;base64,' + bytes.toString('base64')
  }
}
const desktop = loadDesktop(from, paired).frames
const desktopStats = verifyDesktop(desktop, json('desktop-visual'), measurements)
const widths = loadWidths(from, paired)
const widthStats = verifyWidths(widths, json('same-width'), frames, measurements)
Object.assign(screens, paired)
const gallery = {
  widths,
  widthStats,
  desktop,
  desktopStats,
  states,
  frames,
  devices: hosts,
  measurements,
  replay,
  comparisons,
  summary: verifyHostMeasurements(frames, measurements),
}
const data = {
  gallery,
  stride,
  gpu,
  shape,
  viewportTest,
  active,
  uniform,
  devices,
  system,
  alignment,
  projection,
  web,
  mini: json('wechat'),
  transport,
  before: json('wechat-before'),
  pages,
  font,
  screens,
}
mkdirSync(output, { recursive: true })
function publish(name, template, payload, dashboard) {
  const markup = text(template)
    .replace('/* THEME */', () => text('style.css'))
    .replace('__MARK__', () => image(join(root, 'examples/studio/assets/mark.png')))
    .replace('<!-- GALLERY -->', () => text('gallery.html'))
    .replace('<!-- VIEWER -->', () => text('viewer.html'))
    .replace('"__SAMPLES__"', () => JSON.stringify(payload).replaceAll('<', '\\u003c'))
    .replace('/* CONTROLS */', () => text('gallery.js') + '\n' + (dashboard ? text('app.js') : ''))
  writeFileSync(join(output, name), markup)
  console.log(name + ' · ' + Buffer.byteLength(markup) + ' bytes')
}
publish('sinex-report.html', 'index.html', data, true)
const images = Object.fromEntries(Object.keys(frames).map((key) => [key, screens[key]]))
publish('sinex-screens.html', 'screens.html', { gallery, screens: { ...images, ...paired } }, false)
buildComparison()
if (process.argv.includes('--originals')) {
  // Preserve the recorded bytes, including OS chrome. Group the main sample
  // by interaction so a reviewer can open a single state in an image viewer.
  const dest = mkdtempSync(join(tmpdir(), 'sinex-originals-'))
  const index = []
  const sums = []
  for (const [key, frame] of Object.entries({ ...frames, ...widths, ...desktop })) {
    const name = widths[key] || desktop[key] ? key : frame.id + '/' + frame.os
    assert.match(name, /^[a-z0-9-]+\/[a-z0-9-]+$/)
    const file = name + (frame.os === 'macos' ? '.jpg' : '.png')
    const bytes = Buffer.from(screens[key].split(',')[1], 'base64')
    assert.equal(hash(bytes), frame.sha256, key)
    const path = join(dest, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes, { flag: 'wx' })
    index.push({ file, key, source: hosts[frame.os]?.source ?? 'macOS 原生窗口', ...frame })
    sums.push(frame.sha256 + '  ' + file)
  }
  writeFileSync(join(dest, 'manifest.json'), JSON.stringify(index, null, 2) + '\n')
  writeFileSync(join(dest, 'SHA256SUMS'), sums.sort().join('\n') + '\n')
  console.log('Originals', index.length, dest)
}
console.table(system)
