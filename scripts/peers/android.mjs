// Usage: SINEX_ANDROID_EMULATOR=emulator-N node scripts/peers/android.mjs --rounds=12
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { metrics } from '../bench-metrics.mjs'
import {
  activities,
  names,
  order,
  contentLayer,
  readRing,
  mergeRings,
  presentationStats,
  validateAndroid,
} from './stats.mjs'
import { inspectList, compareLists } from './screen.mjs'
import { hostMeter } from './load.mjs'

const arg = (key) => process.argv.find((a) => a.startsWith('--' + key + '='))?.split('=')[1]
const repeat = Number(arg('rounds') ?? 12)
const tag = arg('output') ?? 'android'
assert.ok(/^[a-z0-9-]+$/.test(tag))
assert.ok(
  Number.isInteger(repeat) && repeat <= 40 && (repeat === 1 || (repeat > 0 && repeat % 4 === 0)),
)
const device = process.argv.includes('--device')
const serial = process.env[device ? 'SINEX_ANDROID_DEVICE' : 'SINEX_ANDROID_EMULATOR']
assert.ok(
  serial && (device ? /^(?!emulator-)[\w.:-]+$/ : /^emulator-\d+$/).test(serial),
  'Select a dedicated test target explicitly',
)
const root = resolve('test-results/peers')
const out = join(root, tag)
const output = join(out, 'android.json')
assert.ok(!existsSync(output), 'Choose a fresh --output to keep existing measurements')
mkdirSync(out, { recursive: true })
const run = (...args) =>
  execFileSync('adb', ['-s', serial, ...args], { timeout: 60000, maxBuffer: 20 * 1024 * 1024 })
const adb = (...args) =>
  run(...args)
    .toString()
    .trim()
const sh = (...args) => adb('shell', ...args)
const virtual = ['ro.kernel.qemu', 'ro.boot.qemu'].some((k) => sh('getprop', k) === '1')
assert.equal(virtual, !device)
assert.ok(sh('getprop', 'ro.product.cpu.abilist').split(',').includes('arm64-v8a'))
const density = Number(sh('wm density').match(/(\d+)$/)[1]) / 160
const clockTicks = Number(sh('getconf CLK_TCK'))
assert.ok(density > 0 && clockTicks > 0)
const fileHash = (b) => createHash('sha256').update(b).digest('hex')
const report = {
  started: new Date().toISOString(),
  virtual,
  model: sh('getprop ro.product.model'),
  android: sh('getprop ro.build.version.release'),
  sdk: Number(sh('getprop ro.build.version.sdk')),
  display: sh('wm size'),
  density,
  clockTicks,
  apks: {},
  warmups: [],
  runs: [],
}
function save() {
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
}
const id = (name) => 'dev.sinex.peer.' + name
const stop = (name) => sh('am', 'force-stop', id(name))
const all = arg('pilot')?.split(',') ?? names
const apkDir = arg('apks')
if (arg('pilot')) assert.ok(repeat === 1 && tag !== 'android' && all.every((s) => names.includes(s)))
for (const name of all) {
  const path = apkDir
    ? join(apkDir, 'scroll', name + '-release.apk')
    : join(root, 'apk', name, 'build/outputs/apk/release/' + name + '-release.apk')
  const apk = readFileSync(path)
  report.apks[name] = { bytes: apk.length, sha256: fileHash(apk) }
  assert.match(adb('install', '-r', path), /Success/)
  const packageInfo = sh('dumpsys package ' + id(name))
  assert.doesNotMatch(packageInfo, /\bDEBUGGABLE\b/)
  stop(name)
}
async function waitUntil(start, ms) {
  const left = start + ms - performance.now()
  if (left > 0) await delay(left)
}
function getLayer(name) {
  const layer = contentLayer(sh('dumpsys SurfaceFlinger --list'), name)
  assert.ok(layer && /^[a-zA-Z0-9.\[\] ()#/_-]+$/.test(layer), 'No content layer for ' + name)
  return layer
}

function cpu(pid) {
  const stat = sh('cat /proc/' + pid + '/stat')
    .split(') ')
    .at(-1)
    .split(' ')
  const u = Number(stat[11]),
    s = Number(stat[12])
  assert.ok(Number.isInteger(u) && Number.isInteger(s))
  return { user: u, system: s }
}
function complete(pid, name) {
  const log = adb('logcat', '-d', '--pid=' + pid, '-t', '6000', '-v', 'brief')
  const marker = log.match(/PeerDone ([^\n]*)/)?.[1]
  if (!marker) return undefined
  const result = metrics(marker)
  if (name === 'sinex') {
    assert.equal(result.frames, 300)
    assert.equal(result.step_px, 32)
    assert.equal(result.missing_cells, 0)
    assert.equal(result.no_visible_text, 0)
    assert.ok(result.checked_cells > 0)
    result.backend = marker.match(/^renderer=(.+?) first_submit_us=/)[1]
  } else {
    assert.equal(result.steps, 330)
    if (name === 'nativeview') {
      assert.equal(result.checked, 1)
      assert.ok(Math.abs(result.scroll_px / density - 10528) < 1)
    } else {
      assert.equal(result.offset, 10528)
      if (name === 'flutter') {
        assert.ok(result.builds >= 200)
        result.backend =
          log
            .match(/Using the (.+?) rendering backend (.+?)\./)
            ?.slice(1)
            .join(' ') ?? 'unknown'
      }
    }
  }
  return result
}
let reference
async function measure(name, round) {
  stop(name)
  await delay(350)
  const started = new Date().toISOString()
  const meter = hostMeter()
  const open = sh('am', 'start', '-W', '-n', id(name) + '/' + activities[name])
  assert.match(open, /Status: ok/)
  assert.match(open, /LaunchState: COLD/)
  const opened = performance.now()
  const launchMs = Number(open.match(/TotalTime: (\d+)/)[1])
  const pid = sh('pidof', id(name))
  assert.match(pid, /^\d+$/)
  await waitUntil(opened, 550)
  const layer = getLayer(name)
  const samples = [],
    rings = []
  let check, seenAt
  for (let ms = 900; ms <= 20500; ms += 800) {
    await waitUntil(opened, ms)
    const counter = cpu(pid)
    const atMs = Math.round(performance.now() - opened)
    const ring = readRing(sh("dumpsys SurfaceFlinger --latency '" + layer + "'"))
    if (arg('pilot')) console.log(name, atMs, ring.stamps.length, counter, layer)
    rings.push(ring)
    samples.push({ atMs, ...counter, count: ring.stamps.length })
    // On a busy host the fixed 330 steps may take much longer than 5.5s.
    // Require affirmative completion, then poll once more after settling.
    if (check && atMs >= seenAt + 650 && atMs >= 7100) break
    if (!check && atMs >= 5600) {
      check = complete(pid, name)
      if (check) seenAt = performance.now() - opened
    }
  }
  assert.ok(
    check && samples.at(-1).atMs >= seenAt + 650,
    'Timed out waiting for ' + name + ' to finish and settle',
  )
  const memory = sh('dumpsys meminfo ' + id(name))
  const pssKiB = Number(memory.match(/TOTAL PSS:\s*(\d+)/)[1])
  const rssKiB = Number(memory.match(/TOTAL RSS:\s*(\d+)/)[1])
  const swapPssKiB = Number(memory.match(/TOTAL SWAP PSS:\s*(\d+)/)?.[1] ?? 0)
  const merged = mergeRings(rings)
  const stats = presentationStats(merged)
  assert.ok(sh('dumpsys window | grep mCurrentFocus').includes(id(name) + '/'), 'Peer lost focus')
  const png = run('exec-out', 'screencap', '-p')
  let screen, edgeErrorPx
  try {
    screen = inspectList(png, density)
    reference ??= screen
    edgeErrorPx = compareLists(reference, screen)
  } catch (error) {
    writeFileSync(join(out, name + '-' + round + '-invalid.png'), png)
    writeFileSync(
      join(out, name + '-' + round + '-invalid.json'),
      JSON.stringify(
        { name, round, started, launchMs, pssKiB, layer, samples, ...merged, check, screen },
        null,
        2,
      ),
    )
    throw error
  }
  const pngSha256 = fileHash(png)
  if (round === 1 || process.argv.includes('--keep-screens')) {
    const suffix = round === 1 ? '' : '-' + round
    writeFileSync(join(out, name + suffix + '.png'), png)
  }
  const record = {
    name,
    round,
    started,
    host: meter(),
    launchMs,
    pssKiB,
    rssKiB,
    swapPssKiB,
    layer,
    samples,
    ...merged,
    seenAt: Math.round(seenAt),
    check,
    screen,
    pngSha256,
    edgeErrorPx,
  }
  report[round === 0 ? 'warmups' : 'runs'].push(record)
  save()
  console.log(
    [
      round,
      name,
      launchMs + 'ms',
      merged.actualNs.length + ' frames',
      stats.spanMs.toFixed(1) + 'ms',
      stats.fps.toFixed(2) + ' fps',
      stats.p95.toFixed(2) + ' ms P95',
      stats.slow + ' slow',
      (pssKiB / 1024).toFixed(2) + ' MiB',
      ((samples.at(-1).user + samples.at(-1).system) * 1000) / clockTicks + 'ms CPU',
    ].join('  '),
  )
}
for (let r = arg('pilot') ? 1 : 0; r <= repeat; r++) {
  for (const name of arg('pilot') ? all : order(r === 0 ? 3 : r - 1)) {
    try {
      await measure(name, r)
    } finally {
      stop(name)
    }
  }
}
report.completed = new Date().toISOString()
if (!arg('pilot')) validateAndroid(report)
save()
