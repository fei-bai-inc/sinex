import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile, rename, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

test(
  'mini dev watches config, imports and atomic saves, retains valid output on syntax error',
  { timeout: 30000 },
  async (t) => {
    const cwd = await mkdtemp(resolve('tests/watch-fixture-'))
    const app = join(cwd, 'App.tsx'),
      dep = join(cwd, 'name.ts')
    const config = join(cwd, 'sinex.config.ts')
    const out = join(cwd, 'dist/wechat')
    const script = join(out, 'pages/home/index.js')
    const css = join(out, 'pages/home/index.wxss')
    const code = (name) => 'export default {name:"' + name + '",id:"dev.test",entry:"App.tsx"}'
    await writeFile(join(cwd, 'package.json'), '{"type":"module"}')
    await writeFile(config, code('Alpha'))
    await writeFile(
      app,
      `import {Text} from 'sinex'
import name from './name'
export default function App(){return <Text>{name}</Text>}`,
    )
    await writeFile(dep, 'export default "first-label"')
    const server = spawn(process.execPath, [resolve('packages/cli/bin.mjs'), 'dev', 'wechat'], { cwd })
    t.after(async () => {
      if (server.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit')
        server.kill('SIGTERM')
        const bail = setTimeout(() => server.kill('SIGKILL'), 3000)
        try {
          await done
        } finally {
          clearTimeout(bail)
        }
      }
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
    })
    let log = ''
    server.stdout.on('data', (c) => (log += c))
    server.stderr.on('data', (c) => (log += c))
    const wait = async (str) => {
      for (let i = 0; i < 120; i++) {
        if (log.includes(str)) {
          log = ''
          return
        }
        if (server.exitCode !== null) break
        await delay(40)
      }
      assert.fail('Waiting for ' + str + ' · ' + log)
    }
    await wait(' changed · ')
    const original = await readFile(script, 'utf8')
    assert.match(original, /first-label/)
    const modified = (await stat(css)).mtimeMs
    await writeFile(join(out, 'ide-private.json'), 'untouched')
    await writeFile(dep, 'export default !!!')
    await wait('rebuild failed')
    assert.equal(await readFile(script, 'utf8'), original)
    await writeFile(dep + '.tmp', 'export default "second-label"')
    await rename(dep + '.tmp', dep)
    await wait(' changed · ')
    assert.match(await readFile(script, 'utf8'), /second-label/)
    const override = join(cwd, 'name.wechat.ts')
    await writeFile(override, 'export default "wechat-label"')
    await wait(' changed · ')
    assert.match(await readFile(script, 'utf8'), /wechat-label/)
    await rm(override)
    await wait(' changed · ')
    assert.match(await readFile(script, 'utf8'), /second-label/)
    await writeFile(config, code('Bravo'))
    await wait(' changed · ')
    assert.match(await readFile(join(out, 'app.json'), 'utf8'), /Bravo/)
    assert.equal((await stat(css)).mtimeMs, modified, 'no rewriting unchanged assets')
    assert.equal(await readFile(join(out, 'ide-private.json'), 'utf8'), 'untouched')
    await delay(250)
    assert.doesNotMatch(log, / changed · /, 'must not watch its own output')
  },
)
