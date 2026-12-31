import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { names, order, contentLayer, readRing, mergeRings, median } from './stats.mjs'
import { touchRows, validateTouch } from './touch-stats.mjs'
import { hostMeter } from './load.mjs'

const arg = (key) => process.argv.find((a) => a.startsWith('--' + key + '='))?.split('=')[1]
const pilot = arg('pilot')
const compare = process.argv.includes('--compare-release')
const keepScreens = process.argv.includes('--keep-screens')
const rounds = pilot ? 1 : Number(arg('rounds') ?? 8)
const tag = arg('output') ?? 'touch'
assert.match(tag, /^[a-z0-9-]+$/)
assert.ok(
  pilot
    ? tag !== 'touch' && pilot.split(',').every((n) => names.includes(n))
    : Number.isInteger(rounds) && rounds >= 4 && rounds <= 40 && rounds % 4 === 0,
)
const device = process.argv.includes('--device')
const serial = process.env[device ? 'SINEX_ANDROID_DEVICE' : 'SINEX_ANDROID_EMULATOR']
assert.ok(
  serial && (device ? /^(?!emulator-)[\w.:-]+$/ : /^emulator-\d+$/).test(serial),
  'Please select a dedicated target',
)
const root = resolve('test-results/peers')
const out = join(root, tag)
const output = join(out, 'touch.json')
assert.ok(!existsSync(output), 'Choose a fresh --output for this run')
mkdirSync(out, { recursive: true })
const hash = (b) => createHash('sha256').update(b).digest('hex')
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args], { timeout: 30000, maxBuffer: 20 * 1024 * 1024 })
const sh = (...args) =>
  adb('shell', ...args)
    .toString()
    .trim()
const virtual = ['ro.kernel.qemu', 'ro.boot.qemu'].some((k) => sh('getprop', k) === '1')
assert.equal(virtual, !device)
assert.ok(sh('getprop ro.product.cpu.abilist').split(',').includes('arm64-v8a'))
const report = {
  started: new Date().toISOString(),
  virtual,
  android: sh('getprop ro.build.version.release'),
  sdk: Number(sh('getprop ro.build.version.sdk')),
  model: sh('getprop ro.product.model'),
  display: sh('wm size'),
  apks: {},
  runs: [],
}
const save = () => writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
const app = (name) => 'dev.sinex.peer.' + name + '.touch'
const stop = (name) => sh('am', 'force-stop', app(name))
const all = pilot?.split(',') ?? names
const apkDir = arg('apks')
const mainApk = (name) =>
  apkDir
    ? join(apkDir, 'touch', name + '-release.apk')
    : join(root, 'apk-touch', name, 'build/outputs/apk/release/' + name + '-release.apk')
const controlApk = apkDir ? join(apkDir, 'touch', 'sinex-immediate.apk') : join(root, 'immediate.apk')
function install(name, control = false) {
  const path = control ? controlApk : mainApk(name)
  const apk = readFileSync(path)
  const target = control ? report.control : report
  const info = { bytes: apk.length, sha256: hash(apk) }
  if (target.apks[name]) assert.deepEqual(target.apks[name], info, 'APK changed during the experiment')
  target.apks[name] = info
  assert.match(adb('install', '-r', path).toString(), /Success/)
  assert.doesNotMatch(sh('dumpsys package ' + app(name)), /\bDEBUGGABLE\b/)
  stop(name)
}
if (compare) {
  assert.ok(!pilot && existsSync(controlApk), 'Build --touch --immediate and then --touch first')
  assert.notEqual(hash(readFileSync(controlApk)), hash(readFileSync(mainApk('sinex'))))
  report.control = { apks: {}, runs: [] }
}
for (const name of all) if (!compare || name !== 'sinex') install(name)
async function measure(name, round, control = false) {
  const label = control ? 'immediate' : name
  const meter = hostMeter()
  const reverse = round % 2 === 0
  const started = new Date().toISOString()
  const runner = spawn(
    'adb',
    [
      '-s',
      serial,
      'shell',
      'am',
      'instrument',
      '-w',
      '-r',
      '-e',
      'pilot',
      String(!!pilot),
      '-e',
      'reverse',
      String(reverse),
      app(name) + '/dev.sinex.PeerProbe',
    ],
    { timeout: 100000 },
  )
  const closed = once(runner, 'close')
  let log = ''
  const rings = [],
    steps = []
  let layer, top, width, density, png, verified
  function poll() {
    rings.push(readRing(sh("dumpsys SurfaceFlinger --latency '" + layer + "'")))
  }
  runner.stderr.on('data', (s) => (log += s))
  try {
    for await (const s of createInterface({ input: runner.stdout })) {
      log += s + '\n'
      if (!s.startsWith('INSTRUMENTATION_STATUS: sinex=')) continue
      const [kind, ...parts] = s.slice(s.indexOf('=') + 1).split(' ')
      if (kind === 'READY') {
        ;[top, width, density] = parts.map(Number)
        layer = contentLayer(sh('dumpsys SurfaceFlinger --list'), name, true)
        assert.ok(
          layer && /^[a-zA-Z0-9.\[\] ()#/_-]+$/.test(layer),
          'Missing test content layer for ' + name,
        )
        poll()
      } else if (kind === 'STEP') {
        const [i, cells, downNs, upNs, verifiedNs, mask] = parts
        assert.equal(Number(i), steps.length)
        steps.push({ cells: Number(cells), downNs, upNs, verifiedNs, mask: Number(mask) })
        if (steps.length % 8 === 0) poll()
      } else if (kind === 'END') {
        verified = Number(parts[0])
        poll()
        // Only the instrumented test activity may be captured.
        assert.ok(sh('dumpsys window | grep mCurrentFocus').includes(app(name) + '/'))
        png = adb('exec-out', 'screencap', '-p')
      }
    }
    const [exit] = await closed
    assert.equal(exit, 0)
    assert.ok(
      verified &&
        steps.length === (pilot ? 8 : 36) &&
        verified === steps.length + 1 &&
        log.includes('proof=verified-' + verified),
      'Incomplete input run: ' + log.slice(-900),
    )
    const row = {
      name,
      round,
      reverse,
      started,
      host: meter(),
      layer,
      width,
      density,
      top,
      verified,
      steps,
      pngSha256: hash(png),
      ...mergeRings(rings),
    }
    const rows = touchRows(row)
    if (round === 1 || keepScreens) {
      const suffix = round === 1 ? '' : '-' + round
      writeFileSync(join(out, 'touch-' + label + suffix + '.png'), png)
    }
    const target = control ? report.control : report
    target.runs.push(row)
    save()
    console.log(
      round,
      label,
      rows.length,
      'events · last presentation median ms',
      ...[1, 24].map((c) => median(rows.filter((r) => r.cells === c).map((r) => r.last)).toFixed(2)),
      '· multiple',
      rows.filter((r) => r.frames > 1).length,
    )
  } finally {
    writeFileSync(join(out, label + '-' + round + '.log'), log)
    if (runner.exitCode === null) runner.kill()
    stop(name)
  }
}
for (let r = 1; r <= rounds; r++)
  for (const name of pilot ? all : order(r - 1)) {
    if (compare && name === 'sinex') {
      // Balance release strategy and the order of the two buttons independently.
      const controlFirst = r % 4 === 1 || r % 4 === 0
      for (const control of [controlFirst, !controlFirst]) {
        install(name, control)
        await measure(name, r, control)
      }
    } else await measure(name, r)
  }
report.completed = new Date().toISOString()
if (!pilot) validateTouch(report)
save()
