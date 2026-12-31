import { strict as assert } from 'node:assert'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve, join } from 'node:path'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { setTimeout as delay } from 'node:timers/promises'
import { miniPrograms } from '@sinex/cli'
import { pageState } from '../tests/support/mini.mjs'
import { chromium } from '@playwright/test'
import { bundleFor, portable } from '../packages/cli/dist/portable.js'
import { validate } from '../packages/cli/dist/config.js'

const platform = { darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform
const device = process.argv.find((arg) => arg.startsWith('--device='))?.split('=')[1]
const target = device ?? process.argv.find((arg) => arg.startsWith('--build='))?.split('=')[1]
const counts = {}
let client
const server = createServer(async (req, res) => {
  counts[req.url] = (counts[req.url] ?? 0) + 1
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html;charset=UTF-8')
    res.end('<!doctype html><body style="height:100vh;margin:0"><script src="/app.js"></script></body>')
  } else if (req.url === '/app.js') {
    res.setHeader('Content-Type', 'text/javascript;charset=UTF-8')
    res.end(client)
  } else if (req.url === '/todos') {
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('X-Sinex', 'query')
    res.end(JSON.stringify({ title: '任务 🌊' }))
  } else if (req.url === '/echo') {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    res.statusCode =
      req.method === 'POST' && req.headers['content-type'] === 'application/json' ? 201 : 400
    res.end(body)
  } else if (req.url === '/complete') {
    res.end('OK')
  } else if (req.url === '/slow' || req.url === '/abort') setTimeout(() => res.end('late'), 200)
  else {
    res.statusCode = 404
    res.end('missing')
  }
})
await mkdir('.sinex', { recursive: true })
const root = await mkdtemp(resolve('.sinex/network-'))
const config = validate({
  id: 'dev.sinex.query',
  name: 'Sinex Query',
  entry: 'App.tsx',
  nativeHttp: true,
})
let browser
const run = (bin, ...args) => execFileSync(bin, args, { encoding: 'utf8', timeout: 60000 }).trim()
const serial = process.env.SINEX_ANDROID_EMULATOR
const udid = process.env.SINEX_IOS_SIMULATOR
const adb = (...args) => run('adb', '-s', serial, ...args)
const sim = (...args) => run('xcrun', 'simctl', ...args)
let androidPort,
  installed = false
try {
  if (!target || device) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  if (device === 'android') {
    assert.match(serial ?? '', /^emulator-\d+$/)
    androidPort = adb('reverse', 'tcp:0', 'tcp:' + server.address().port)
    assert.match(androidPort, /^\d+$/)
  }
  const origin = 'http://127.0.0.1:' + (androidPort || server.address()?.port || 8080)
  const path = resolve('tests/fixtures/Query.tsx').replaceAll('\\', '/')
  const router = resolve('tests/fixtures/Router.tsx').replaceAll('\\', '/')
  const form = resolve('tests/fixtures/Form.tsx').replaceAll('\\', '/')
  await writeFile(
    join(root, 'App.tsx'),
    `
    import Router from ${JSON.stringify(router)}
    import {FormGate} from ${JSON.stringify(form)}
    import Query from ${JSON.stringify(path)}
    globalThis.sinexProbeOrigin=${JSON.stringify(origin)}
    export default function App(){ return <Router><FormGate><Query /></FormGate></Router> }
  `,
  )
  if (target) {
    assert.ok(['ios', 'android'].includes(target))
    await portable(root, config, target, false, false)
    console.log('Optional HTTP client linked for ' + target)
    if (device) {
      const dir = join(root, 'dist', device)
      if (device === 'ios') {
        assert.match(udid ?? '', /^[0-9A-F-]{36}$/i)
        sim('install', udid, join(dir, 'App.app'))
        installed = true
        sim('launch', '--terminate-running-process', udid, config.id)
      } else {
        adb('install', '-r', join(dir, 'Sinex-debug.apk'))
        installed = true
        adb('shell', 'am', 'start', '-W', '-n', config.id + '/dev.sinex.MainActivity')
      }
      for (let i = 0; i < 140 && !counts['/complete']; i++) await delay(100)
      for (const route of ['/todos', '/missing', '/echo', '/complete'])
        assert.equal(counts[route], 1, JSON.stringify(counts))
      console.log('Mobile React Router + React Hook Form + Query probe passed · ' + device, counts)
    }
  } else {
    if (!process.argv.includes('--native-only')) {
      client = await bundleFor(
        root,
        config,
        'web',
      )("import {mount} from 'sinex/web';mount(document.body,<App/>)")
      browser = await chromium.launch()
      const page = await browser.newPage()
      page.on('pageerror', (e) => console.error(e))
      await page.goto(origin)
      await page
        .getByText(/Query ready|Probe failed/)
        .nth(1)
        .waitFor({ timeout: 6000 })
      assert.deepEqual(await page.locator('[data-sx-id]').allTextContents(), [
        'Query ready',
        'Query ready',
      ])
      assert.equal(counts['/todos'], 1)
      assert.equal(counts['/echo'], 1)
      console.log(
        'Chromium passed MemoryRouter, React Hook Form, two React Query readers, 404, abort and timeout.',
      )
      await browser.close()
      browser = undefined
      for (const dialect of miniPrograms) {
        const before = counts['/todos']
        const dir = await portable(root, config, dialect.name, false, false)
        let page
        const api = {
          getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }),
          request(options) {
            const ctrl = new AbortController()
            const plural = dialect.requestHeaders === 'headers'
            fetch(options.url, {
              method: options.method,
              body: options.data,
              headers: options[plural ? 'headers' : 'header'],
              signal: ctrl.signal,
            })
              .then(async (reply) => {
                const headers = Object.fromEntries(reply.headers.entries())
                options.success({
                  data: await reply.text(),
                  ...(plural
                    ? { headers, status: reply.status }
                    : { header: headers, statusCode: reply.status }),
                })
              })
              .catch(options.fail)
            return { abort: () => ctrl.abort() }
          },
        }
        runInNewContext(
          await readFile(join(dir, 'pages/home/index.js'), 'utf8'),
          {
            Page: (p) => {
              page = p
            },
            [dialect.api]: api,
            console,
            setTimeout,
            clearTimeout,
            setInterval,
            clearInterval,
          },
          { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
        )
        const host = pageState()
        const texts = () => host.read().map((n) => n.text)
        page.onLoad.call(host)
        try {
          for (
            let i = 0;
            i < 150 && !texts().some((text) => /Query ready|Probe failed/.test(text));
            i++
          )
            await delay(20)
          assert.deepEqual(texts(), ['Query ready', 'Query ready'])
          assert.equal(counts['/todos'], before + 1)
          assert.equal(counts['/echo'], before + 1)
        } finally {
          page.onUnload.call(host)
        }
        console.log('Mini page host simulation passed · ' + dialect.name)
      }
    }
    if (!process.argv.includes('--web-only')) {
      const previous = counts['/todos'] ?? 0
      const dir = join(root, 'dist', platform)
      await portable(root, config, platform, false, false)
      const exe =
        platform === 'macos'
          ? 'Sinex Query.app/Contents/MacOS/Sinex'
          : platform === 'windows'
            ? 'sinex-host.exe'
            : 'sinex-host'
      const { stdout } = await promisify(execFile)(
        join(dir, exe),
        ['--probe-until', join(dir, 'app.js'), 'Query ready', '2'],
        { timeout: 20000 },
      )
      assert.match(stdout, /matched=2/)
      assert.equal(counts['/todos'], previous + 1)
      assert.equal(counts['/echo'], previous + 1)
      assert.equal(counts['/missing'], previous + 1)
      console.log(
        'QuickJS passed MemoryRouter, React Hook Form, shared query, UTF-8 GET/POST, 404, abort and timeout.',
        stdout.trim(),
      )
    }
  }
} finally {
  await browser?.close()
  if (installed) {
    if (device === 'ios') spawnSync('xcrun', ['simctl', 'terminate', udid, config.id])
    else adb('shell', 'am', 'force-stop', config.id)
  }
  if (androidPort) adb('reverse', '--remove', 'tcp:' + androidPort)
  server.closeAllConnections()
  if (server.listening) await new Promise((done) => server.close(done))
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
