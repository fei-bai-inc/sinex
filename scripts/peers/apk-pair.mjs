import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const hash = (data) => createHash('sha256').update(data).digest('hex')
function fingerprint(path) {
  const entries = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')
  const files = {}
  for (const file of entries) {
    assert.match(file, /^[\w./-]+$/)
    assert.ok(!Object.hasOwn(files, file))
    const data = execFileSync('unzip', ['-p', path, file], { maxBuffer: 64 * 1024 * 1024 })
    files[file] = hash(data)
  }
  assert.ok(files['assets/app.js'] && files['classes.dex'])
  return { sha256: hash(readFileSync(path)), files }
}
export function compareApks(immediate, batched) {
  const old = fingerprint(immediate),
    current = fingerprint(batched)
  assert.deepEqual(Object.keys(old.files).sort(), Object.keys(current.files).sort())
  const differences = Object.keys(old.files).filter((k) => old.files[k] !== current.files[k])
  assert.deepEqual(
    differences,
    ['lib/arm64-v8a/libsinex.so'],
    'The comparison must isolate the native library',
  )
  return { immediate: old, batched: current, differences }
}
