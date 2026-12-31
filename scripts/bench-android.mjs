// Run both activities in one debug APK, with the production Rust and JS settings.
// Compare one system clock for both renderers. Never compare Choreographer ticks
// to wgpu present() return times. Sampling happens only after the last frame.
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { copyFileSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { assembleAndroid } from '../packages/cli/dist/native.js'
import { metrics, parseScroll } from './bench-metrics.mjs'
import { buildProfile } from './build-profile.mjs'
import { presentation } from './surface-stats.mjs'
import { PNG } from 'pngjs'

const hardware = process.argv.includes('--device')
const buildOnly = process.argv.includes('--build-only')
assert.ok(
  !buildOnly || !process.argv.includes('--no-build'),
  'Select either --build-only or --no-build',
)
const variable = hardware ? 'SINEX_ANDROID_DEVICE' : 'SINEX_ANDROID_EMULATOR'
const serial = process.env[variable]
assert.ok(
  buildOnly ||
    (serial && (hardware ? /^(?!emulator-)\w[\w.:-]{1,127}$/ : /^emulator-\d+$/).test(serial)),
  'Specify ' + variable + ' for a dedicated, unlocked test device',
)
const repeat = Number(process.argv.find((s) => s.startsWith('--runs='))?.split('=')[1] ?? 1)
assert.ok(Number.isInteger(repeat) && repeat > 0 && repeat <= 30)
const source = resolve('examples/studio')
const root = join(source, '.sinex', 'android-compare')
const out = join(root, 'dist/android')
const id = 'dev.sinex.studio.frames'
const apk = join(out, 'Sinex-debug.apk')
const reports = []
const testDir = resolve('test-results', hardware ? 'android-frames-device' : 'android-frames')
mkdirSync(testDir, { recursive: true })

function run(...args) {
  const r = spawnSync('adb', ['-s', serial, ...args], { timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
  if (r.error) throw r.error
  return r
}
function adb(...args) {
  const r = run(...args)
  assert.equal(r.status, 0, r.stderr.toString())
  return r.stdout.toString().trim()
}
const shell = (...args) => adb('shell', ...args)
if (!process.argv.includes('--no-build')) {
  await buildProfile(source, root, id, 'android')
  const project = join(root, '.sinex/gpu/android')
  const main = join(project, 'src/main')
  const manifest = join(main, 'AndroidManifest.xml')
  const line = '<activity android:name="dev.sinex.ListActivity" android:exported="true" />'
  writeFileSync(
    manifest,
    readFileSync(manifest, 'utf8').replace('</application>', line + '\n  </application>'),
  )
  copyFileSync('tests/native/ListActivity.java', join(main, 'java/dev/sinex/ListActivity.java'))
  for (const family of ['400Regular', '700Bold']) {
    const file = 'Manrope_' + family + '.ttf'
    copyFileSync(
      join('node_modules/@expo-google-fonts/manrope', family, file),
      join(main, 'assets', file),
    )
  }
  await assembleAndroid(project, out, false)
}
if (buildOnly) {
  console.log('Built', apk)
  process.exit(0)
}
const virtual = ['ro.kernel.qemu', 'ro.boot.qemu'].some((k) => shell('getprop', k) === '1')
assert.equal(virtual, !hardware, '--device is only for a physical test device')
assert.ok(shell('getprop', 'ro.product.cpu.abilist').split(',').includes('arm64-v8a'))
const model = shell('getprop', 'ro.product.model')
const version = shell('getprop', 'ro.build.version.release')
adb('install', '-r', apk)
const stop = () => shell('am', 'force-stop', id)
function layer(activity) {
  // Android 16 wraps visible layer names in RequestedLayerState{…}.
  // Resolve an exact layer for this fixture, never a system-wide timing dump.
  const prefix = id + '/dev.sinex.' + activity
  const names = shell('dumpsys', 'SurfaceFlinger', '--list')
    .split('\n')
    .map((line) => line.replace(/^RequestedLayerState\{/, '').split(/[ }]/)[0])
  const name = names.find(
    (n) => n === prefix || (n.startsWith(prefix + '#') && /^\d+$/.test(n.slice(prefix.length + 1))),
  )
  assert.ok(name, 'No dedicated frame layer for ' + prefix)
  return name
}

async function measure(variant, round) {
  const native = variant === 'ListView'
  const activity = native ? 'ListActivity' : 'MainActivity'
  const result = native ? 'files/list.txt' : 'files/sinex-v1/scroll.txt'
  stop()
  shell('run-as', id, 'rm', '-f', result)
  const opened = shell('am', 'start', '-W', '-n', id + '/dev.sinex.' + activity)
  assert.match(opened, /Status: ok/)
  await delay(5200)
  let text
  for (let i = 0; i < 80; i++) {
    const r = run('exec-out', 'run-as', id, 'cat', result)
    if (r.stdout?.includes(native ? 'checked=1' : 'intervals_us=')) {
      text = r.stdout.toString()
      break
    }
    if (!run('shell', 'pidof', id).stdout?.length) break
    await delay(280)
  }
  assert.ok(text, variant + ' did not reach the end of the scroll workload')
  const info = native ? metrics(text) : parseScroll(text)
  if (native) {
    assert.equal(info.steps, 330)
    assert.equal(info.checked, 1)
    assert.ok(info.binds > 185 && info.created < 50)
  }
  await delay(450)
  const name = layer(activity)
  const raw = shell('dumpsys SurfaceFlinger --latency "' + name + '"')
  const frames = presentation(raw)
  const memory = shell('dumpsys', 'meminfo', id)
  const pss = memory.match(/TOTAL PSS:\s*(\d+)/)?.[1]
  const summary = memory.split('App Summary').at(-1).split('TOTAL PSS')[0]
  const memoryKiB = Object.fromEntries(
    [
      ...summary.matchAll(
        /^\s*(Java Heap|Native Heap|Code|Stack|Graphics|Private Other|System):\s*(\d+)/gm,
      ),
    ].map(([, name, n]) => [name, Number(n)]),
  )
  if (!round) {
    const png = run('exec-out', 'screencap', '-p')
    assert.equal(png.status, 0)
    writeFileSync(join(testDir, variant + '.png'), png.stdout)
  }
  const report = {
    round: round + 1,
    variant,
    date: new Date().toISOString(),
    model,
    version,
    simulator: virtual,
    postScrollPssKiB: pss ? Number(pss) : null,
    memoryKiB,
    info,
    frames,
  }
  reports.push(report)
  writeFileSync(join(testDir, 'runs.json'), JSON.stringify(reports, null, 2) + '\n')
  console.log(variant, report.round, {
    ...frames,
    actualNs: undefined,
    intervalUs: undefined,
    pss: report.postScrollPssKiB,
  })
}

try {
  for (let r = 0; r < repeat; r++)
    for (const variant of r % 2 ? ['ListView', 'Sinex'] : ['Sinex', 'ListView'])
      await measure(variant, r)
} finally {
  stop()
}
const info = reports.find((x) => x.variant === 'ListView').info
const sinex = reports.find((x) => x.variant === 'Sinex').info.scroll
const dpr = sinex.dpr_milli / 1000
assert.ok(
  Math.abs(info.width / dpr - sinex.logical_width) < 1 &&
    Math.abs(info.height / dpr - sinex.logical_height) < 1,
)
assert.ok(Math.abs(info.scroll_px / dpr - 329 * 32) < 1)

function bands(variant) {
  const { data, width, height } = PNG.sync.read(readFileSync(join(testDir, variant + '.png')))
  // The solid band between the 8dp corner and 14dp text inset.
  const x = Math.round((info.origin_dp - 126 + 11) * dpr)
  const starts = [],
    ends = []
  let white = 0
  for (let y = 0; y <= height; y++) {
    const pos = (y * width + x) * 4
    if (y < height && data[pos] === 255 && data[pos + 1] === 255 && data[pos + 2] === 255) white++
    else {
      if (Math.abs(white / dpr - 50) <= 1.5) {
        starts.push(y - white)
        ends.push(y)
      }
      white = 0
    }
  }
  assert.ok(
    starts.length >= Math.floor(info.height / dpr / 52) - 1,
    'Expected full visible cards for ' + variant,
  )
  return starts.concat(ends)
}
const a = bands('Sinex'),
  b = bands('ListView')
assert.equal(a.length, b.length)
const maxDelta = Math.max(...a.map((y, i) => Math.abs(y - b[i])))
assert.ok(maxDelta <= 1.5 * dpr, 'The final visible list rows do not align: ' + maxDelta + 'px')
writeFileSync(
  join(testDir, 'geometry.json'),
  JSON.stringify({ dpr, Sinex: a, ListView: b, maxDelta }, null, 2) + '\n',
)
console.log('Final list, full cards:', a.length / 2, 'max edge offset:', maxDelta, 'physical pixels.')
