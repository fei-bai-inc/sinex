import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { buildProfile } from './build-profile.mjs'
import { parseScroll } from './bench-metrics.mjs'

const platform = process.argv[2],
  ios = platform === 'ios'
assert.ok(ios || platform === 'android', 'Pass ios or android')
const repeat = Number(process.argv.find((flag) => flag.startsWith('--runs='))?.split('=')[1] ?? 1)
assert.ok(Number.isInteger(repeat) && repeat >= 1 && repeat <= 30, '--runs=1..30')
const hardware = !ios && process.argv.includes('--device')
const buildOnly = process.argv.includes('--build-only')
const noBuild = process.argv.includes('--no-build')
assert.ok(!ios || !process.argv.includes('--device'), 'iOS profiling uses a simulator')
assert.ok(!(buildOnly && noBuild), 'Select either --build-only or --no-build')
const variable = ios
  ? 'SINEX_IOS_SIMULATOR'
  : hardware
    ? 'SINEX_ANDROID_DEVICE'
    : 'SINEX_ANDROID_EMULATOR'
const serial = process.env[variable]
const pattern = ios
  ? /^[0-9A-F-]{36}$/i
  : hardware
    ? /^(?!emulator-)\w[\w.:-]{1,127}$/
    : /^emulator-\d+$/
assert.ok(
  buildOnly || (serial && pattern.test(serial)),
  'Set ' + variable + ' to the selected test device serial or simulator ID',
)
const id = 'dev.sinex.studio.benchmark'
const source = resolve('examples/studio')
const repaint = process.argv.includes('--repaint')
const jumps = process.argv.includes('--jumps')
const projection = process.argv.includes('--projection')
const compare = projection || process.argv.includes('--compare')
assert.ok(
  [projection, process.argv.includes('--compare'), jumps, repaint].filter(Boolean).length <= 1,
  'Select only one of --repaint, --jumps, --compare, --projection',
)
const variants = compare
  ? ['scroll', projection ? 'uniform' : 'repaint']
  : [repaint ? 'repaint' : jumps ? 'jumps' : 'scroll']
// Keep the same application ID and isolate binaries. A cached --no-build run
// must never silently launch the last variant compiled for this platform.
const binaries = new Map()
for (const variant of variants) {
  const root = join(source, '.sinex', 'benchmark', platform + '-' + variant)
  const file = join(root, 'dist', platform, ios ? 'App.app' : 'Sinex-debug.apk')
  if (!noBuild) {
    await buildProfile(source, root, id, platform, variant === 'repaint', jumps, variant === 'uniform')
  }
  assert.ok(existsSync(file), 'No ' + platform + ' ' + variant + ' binary. Build it first.')
  binaries.set(variant, file)
  if (buildOnly) console.log('Built', file)
}
if (buildOnly) process.exit(0)
const command = (name, ...args) => execFileSync(name, args, { encoding: 'utf8', timeout: 60000 }).trim()
const sim = (...args) => command('xcrun', 'simctl', ...args)
const adb = (...args) => command('adb', '-s', serial, ...args)
let start, stop, read, device, os, install
if (ios) {
  const devices = JSON.parse(sim('list', 'devices', '-j')).devices
  const runtime = Object.keys(devices).find((k) =>
    devices[k].some((d) => d.udid === serial && d.state === 'Booted'),
  )
  assert.ok(runtime, 'Simulator must be booted')
  device = devices[runtime]
    .find((d) => d.udid === serial)
    .deviceTypeIdentifier.split('.')
    .at(-1)
  os = runtime.split('.').at(-1)
  let path
  install = (file) => {
    sim('install', serial, file)
    const root = sim('get_app_container', serial, id, 'data')
    path = join(root, 'Library/Application Support', id, 'sinex-v1/scroll.txt')
  }
  start = () => {
    rmSync(path, { force: true })
    sim('launch', '--terminate-running-process', serial, id)
  }
  read = () => (existsSync(path) ? readFileSync(path, 'utf8') : '')
  stop = () => spawnSync('xcrun', ['simctl', 'terminate', serial, id], { timeout: 15000 })
} else {
  const virtual = ['ro.kernel.qemu', 'ro.boot.qemu'].some(
    (name) => adb('shell', 'getprop', name) === '1',
  )
  assert.equal(virtual, !hardware, 'Use --device only for a physical Android test device')
  const abis = adb('shell', 'getprop', 'ro.product.cpu.abilist').split(',')
  assert.ok(abis.includes('arm64-v8a'), 'An Android arm64 host is required')
  device = adb('shell', 'getprop', 'ro.product.model')
  os = 'Android ' + adb('shell', 'getprop', 'ro.build.version.release')
  install = (file) => adb('install', '-r', file)
  const path = 'files/sinex-v1/scroll.txt'
  stop = () => adb('shell', 'am', 'force-stop', id)
  start = () => {
    stop()
    adb('shell', 'run-as', id, 'rm', '-f', path)
    assert.match(adb('shell', 'am', 'start', '-W', '-n', id + '/dev.sinex.MainActivity'), /Status: ok/)
  }
  read = () => {
    const r = spawnSync('adb', ['-s', serial, 'exec-out', 'run-as', id, 'cat', path], {
      encoding: 'utf8',
      timeout: 5000,
    })
    return r.stdout?.includes('intervals_us=') ? r.stdout : ''
  }
}
const reports = []
mkdirSync('test-results', { recursive: true })
try {
  for (let i = 0; i < repeat; i++) {
    // A/B then B/A. Reinstall at every paired sample, even across B/B or
    // A/A boundaries, so neither side benefits from fewer installations.
    for (const variant of i % 2 ? [...variants].reverse() : variants) {
      if (compare || i === 0) install(binaries.get(variant))
      start()
      let raw = ''
      await delay(2300)
      for (let poll = 0; poll < 100 && !raw; poll++) {
        raw = read()
        if (!raw) await delay(500)
      }
      assert.ok(raw, 'No report in the benchmark app container')
      const report = {
        date: new Date().toISOString(),
        platform,
        device,
        os,
        simulator: !hardware,
        ...(compare ? { variant, round: i + 1 } : {}),
        ...parseScroll(raw, variant === 'repaint', jumps),
      }
      if (projection)
        assert.ok(
          report.gpu.endsWith(variant === 'uniform' ? 'uniform16' : 'push16'),
          'Projection comparison requires a push-constant capable GPU and freshly built samples',
        )
      reports.push(report)
      console.log(device, os, report.gpu, { firstSubmitMs: report.firstSubmitMs, ...report.scroll })
      writeFileSync(
        'test-results/' +
          platform +
          (hardware ? '-device' : '') +
          (jumps ? '-jumps' : '') +
          (projection
            ? '-projection.json'
            : compare
              ? '-pairs.json'
              : repaint
                ? '-benchmark-repaint.json'
                : '-benchmark.json'),
        JSON.stringify(reports, null, 2) + '\n',
      )
    }
  }
} finally {
  stop()
}
