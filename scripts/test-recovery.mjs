import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Exercise the real event loop and QuickJS storage bridge with a minimal empty SX01 frame.
const root = await mkdtemp(join(tmpdir(), 'sinex-recovery-'))
try {
  const exe = join(root, 'sinex-host')
  await copyFile(resolve(process.argv[2]), exe)
  await writeFile(join(root, 'sinex.id'), 'dev.sinex.recovery')
  await writeFile(
    join(root, 'app.js'),
    `
    globalThis.__sxEvent = (event) => {
      if (event !== 'size') return
      const packet = new ArrayBuffer(32)
      new Uint8Array(packet).set([83, 88, 48, 49, 1])
      new Float32Array(packet, 8, 3).fill(100)
      __sxSend(packet, 32)
      __sxStorage(1, 'storage.get', 'job', '')
    }
    globalThis.__sxReply = (id, ok, value) => {
      if (!ok) throw Error('storage failure')
      if (value === 'confirmed') throw Error('private restored text')
      if (id === 2) throw Error('private initial text')
      __sxStorage(2, 'storage.set', 'job', 'confirmed')
    }
  `,
  )
  const result = spawnSync(exe, [], {
    env: { ...process.env, HOME: root, XDG_CONFIG_HOME: root },
    timeout: 20000,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.error?.message ?? result.stderr)
  assert.doesNotMatch(result.stderr, /private (initial|restored)/)
  const events = result.stderr
    .split('\n')
    .filter((line) => line.startsWith('Sinex fault '))
    .map((line) => JSON.parse(line.slice(12)))
    .filter((e) => e.kind === 'script')
  assert.deepEqual(
    events.map((e) => [e.action, e.line]),
    [
      ['restart', 13],
      ['exit', 12],
    ],
  )
  assert.ok(events.every((e) => e.release && e.release === events[0].release))
  console.log('Confirmed data restored on one bounded worker restart', events)
} finally {
  await rm(root, { recursive: true, force: true })
}
