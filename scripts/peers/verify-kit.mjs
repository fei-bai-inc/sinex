// Run from the extracted kit. Only read files listed in the local manifest.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
const load = (p) => JSON.parse(readFileSync(p, 'utf8'))
const manifest = load('manifest.json')
const apks = Object.keys(manifest).filter((k) => k.endsWith('.apk'))
assert.equal(apks.length, 9)
for (const [file, expected] of Object.entries(manifest)) {
  assert.match(file, /^[\w.-]+(?:\/[\w.-]+)*$/)
  assert.ok(!file.split('/').includes('..'))
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex')
  assert.equal(digest, expected, 'File changed: ' + file)
}
if (existsSync('apk-sources.json')) {
  const inputs = load('apk-sources.json')
  const touch = load('docs/results/peers/touch.json')
  assert.deepEqual(inputs.scroll, load('docs/results/peers/android.json').apks)
  assert.deepEqual(inputs.touch, touch.apks)
  assert.deepEqual(inputs.immediate, touch.control.apks.sinex)
  for (const group of ['scroll', 'touch'])
    for (const [app, info] of Object.entries(inputs[group])) {
      assert.equal(manifest['apks/' + group + '/' + app + '-release.apk'], info.sha256)
    }
  assert.equal(manifest['apks/touch/sinex-immediate.apk'], inputs.immediate.sha256)
  console.log('9 APKs match the archived Android runs.')
}
console.log('Verified', Object.keys(manifest).length, 'files.')
