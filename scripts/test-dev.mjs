import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'

// Use an isolated scaffold, the real CLI and a bound loopback address. A page
// reload would reset the count, so HMR cannot silently fall back to a reload.
const cli = resolve('packages/cli/bin.mjs')
// Vite intentionally ignores **/test-results/**, which would suppress file events.
await mkdir('.sinex', { recursive: true })
const temp = await mkdtemp(resolve('.sinex/hmr-'))
const cwd = join(temp, 'client')
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((done) => socket.close(done))
let server, browser
try {
  execFileSync(process.execPath, [cli, 'create', cwd])
  server = spawn(process.execPath, [cli, 'dev', '--port', String(port)], {
    cwd,
    stdio: 'inherit',
    env: process.env.SINEX_TRACE ? { ...process.env, DEBUG: 'vite:hmr' } : process.env,
  })
  const url = 'http://127.0.0.1:' + port
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw Error('Vite failed to start')
    try {
      if ((await fetch(url)).ok) break
    } catch {}
    await delay(100)
  }
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  if (process.env.SINEX_TRACE) {
    page.on('console', (m) => console.log(m.type(), m.text().slice(0, 200)))
    page.on('pageerror', (e) => console.log(e.stack))
    page.on('websocket', (ws) =>
      ws.on('framereceived', (f) => console.log('WS', String(f.payload).slice(0, 210))),
    )
    page.on('response', (r) => {
      if (r.url().includes('App.tsx')) console.log(r.url(), r.status())
    })
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.goto(url)
  await page.getByRole('button', { name: 'Add one' }).click()
  await page.getByText('Count: 1', { exact: true }).waitFor()
  if (process.env.SINEX_TRACE)
    console.log(
      await page.evaluate(() => {
        const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__
        return [
          !!hook,
          hook?.renderers &&
            [...hook.renderers.values()].map((r) => [r.rendererPackageName, !!r.scheduleRefresh]),
        ]
      }),
    )
  const path = join(cwd, 'App.tsx')
  const original = await readFile(path, 'utf8')
  assert.ok(original.includes('Add one'))
  await writeFile(path, original.replace('Add one', 'Increment now'))
  await page.getByRole('button', { name: 'Increment now' }).click()
  await page.getByText('Count: 2', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('React Fast Refresh retained the mounted Sinex state.')
} finally {
  await browser?.close()
  if (server && server.exitCode === null) {
    const closed = once(server, 'close')
    server.kill()
    await closed
  }
  await rm(temp, { recursive: true, force: true })
}
