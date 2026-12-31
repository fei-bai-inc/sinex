// Separate visual audit. Never mix these frames with the timed runs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { names, activities } from './stats.mjs'

const args = process.argv.slice(2)
const arg = (key) => args.find((a) => a.startsWith('--' + key + '='))?.slice(key.length + 3)
const serial = process.env.SINEX_ANDROID_EMULATOR
assert.match(serial || '', /^emulator-\d+$/, 'Select a dedicated lab emulator explicitly')
const tag = arg('output')
assert.match(tag || '', /^[a-z0-9-]+$/, 'Choose a fresh --output')
const root = resolve('test-results/peers')
const out = join(root, tag)
const dir = resolve(arg('apks') ?? join(root, 'verified-apks'))
const hashes = JSON.parse(readFileSync('docs/results/peers/android.json')).apks
const sha = (image) => createHash('sha256').update(image).digest('hex')
const adb = (...params) =>
  execFileSync('adb', ['-s', serial, ...params], { maxBuffer: 16 * 1024 * 1024, timeout: 30000 })
const shell = (...params) =>
  adb('shell', ...params)
    .toString()
    .trim()
const prop = (key) => shell('getprop', key)
assert.ok(prop('ro.kernel.qemu') === '1' || prop('ro.boot.qemu') === '1')
assert.equal(prop('sys.boot_completed'), '1')
assert.ok(prop('ro.product.cpu.abilist').split(',').includes('arm64-v8a'))
assert.match(shell('wm size'), /1080x2424$/)
assert.match(shell('wm density'), /420$/)
assert.equal(prop('ro.build.version.sdk'), '36')
const files = {}
for (const name of names) {
  files[name] = join(dir, 'scroll', name + '-release.apk')
  assert.equal(sha(readFileSync(files[name])), hashes[name].sha256, 'Use the measured APKs')
}
const capture = {
  schema: 1,
  started: new Date().toISOString(),
  apks: hashes,
  model: prop('ro.product.model'),
  sdk: 36,
  density: 2.625,
  insetsTop: 142,
  frames: {},
}
mkdirSync(root, { recursive: true })
mkdirSync(out)
const save = () => writeFileSync(join(out, 'capture.json'), JSON.stringify(capture, null, 2) + '\n')
save()
const sequence = args.includes('--reverse') ? names.toReversed() : names
for (const name of sequence) {
  const id = 'dev.sinex.peer.' + name
  const frames = (capture.frames[name] = [])
  assert.match(adb('install', '-r', files[name]).toString(), /Success/)
  const stop = () => shell('am', 'force-stop', id)
  const foreground = () =>
    assert.ok(
      shell('dumpsys window | grep mCurrentFocus').includes(id + '/'),
      'Benchmark must have focus',
    )
  stop()
  try {
    const open = shell('am', 'start', '-W', '-n', id + '/' + activities[name])
    assert.match(open, /Status: ok/)
    assert.match(open, /LaunchState: COLD/)
    const opened = performance.now()
    const pid = shell('pidof', id)
    assert.match(pid, /^\d+$/)
    const elapsed = () => Math.round(performance.now() - opened)
    let done = false
    for (let at = 550; at <= 24000; at += 320) {
      if (elapsed() < at) await delay(at - elapsed())
      if (elapsed() > 24000) break
      if (elapsed() >= 5200) {
        const marker = adb('logcat', '-d', '--pid=' + pid, '-t', '6000', '-v', 'brief')
          .toString()
          .match(/PeerDone ([^\n]*)/)?.[1]
        if (marker) {
          assert.match(marker, name === 'sinex' ? /frames=300/ : /steps=330/)
          done = true
          await delay(400)
        }
      }
      foreground()
      const before = elapsed()
      const image = adb('exec-out', 'screencap', '-p')
      const after = elapsed()
      foreground()
      assert.equal(shell('pidof', id), pid)
      assert.equal(image.readUInt32BE(16), 1080)
      assert.equal(image.readUInt32BE(20), 2424)
      const file = name + '-' + String(frames.length + 1).padStart(2, '0') + '.png'
      writeFileSync(join(out, file), image, { flag: 'wx' })
      frames.push({ file, before, after, done, sha256: sha(image) })
      save()
      if (done) break
      if (elapsed() > at + 320) at = elapsed() - 320
    }
    assert.ok(
      done,
      name +
        ' did not finish within the capture window. Keep this attempt separate from performance samples.',
    )
    console.log(name, frames.length - 1, 'motion samples and final screen saved')
  } finally {
    stop()
  }
}
capture.finished = new Date().toISOString()
save()
