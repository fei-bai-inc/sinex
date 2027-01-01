import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { SourceMap } from 'node:module'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { validate } from '../packages/cli/dist/config.js'
import { bundleFor } from '../packages/cli/dist/portable.js'
import { prepareRelease } from '../packages/cli/dist/release.js'

test('a minified production exception maps back to the private original line', async (t) => {
  const root = await mkdtemp(resolve('tests/fault-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const c = validate({
    id: 'dev.test',
    name: 'Fault',
    entry: 'App.ts',
    version: '1.2.3',
    buildNumber: 42,
  })
  await writeFile(
    join(root, 'App.ts'),
    `export default function fail() {
    const id = import.meta.env.SINEX_RELEASE
    throw Error(id)
  }`,
  )
  c.release = await prepareRelease(root, c, 'android', false)
  const source = Buffer.from(await bundleFor(root, c, 'android')('App()')).toString()
  const map = new SourceMap(JSON.parse(await readFile(join(c.release.dir, 'app.js.map'), 'utf8')))
  assert.ok(!source.includes('sourceMappingURL'))
  assert.throws(
    () => runInNewContext(source, {}, { filename: 'app.js' }),
    (err) => {
      assert.equal(err.message, c.release.id)
      const [, line, col] = err.stack.match(/app\.js:(\d+):(\d+)/)
      const entry = map.findEntry(Number(line) - 1, Number(col) - 1)
      assert.match(entry.originalSource, /App\.ts$/)
      assert.equal(entry.originalLine, 2)
      return true
    },
  )
  assert.deepEqual((await readdir(root)).sort(), ['.sinex', 'App.ts'])
})

test('distribution never falls back to unsigned artifacts when credentials are missing', () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('SINEX_')),
  )
  for (const [target, key] of Object.entries({
    android: 'KEYSTORE',
    ios: 'XCCONFIG',
    macos: 'APP_IDENTITY',
    windows: 'CERT_SHA1',
    linux: 'GPG_KEY',
  })) {
    const result = spawnSync(
      process.execPath,
      [resolve('packages/cli/bin.mjs'), 'build', target, '--distribute'],
      { cwd: 'examples/studio', encoding: 'utf8', env },
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp('SINEX_' + key))
  }
})
