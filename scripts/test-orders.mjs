import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium, expect, webkit } from '@playwright/test'
import { preview } from 'vite'
import { readConfig } from '../packages/cli/dist/config.js'
import { viteOptions } from '../packages/cli/dist/web.js'

await mkdir('test-results', { recursive: true })
for (const engine of [chromium, webkit]) {
  const root = await mkdtemp(resolve('test-results/orders-'))
  // Chromium's headless shell cannot restore a frozen document from the back/forward cache.
  const browser = await engine.launch(
    engine === chromium
      ? { channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] }
      : {},
  )
  let server
  try {
    for (const file of ['index.html', 'main.tsx', 'orders.css', 'sinex.config.mts']) {
      await copyFile(join('examples/orders', file), join(root, file))
    }
    const build = (previous) =>
      execFileSync(process.execPath, [resolve('packages/cli/bin.mjs'), 'build', 'web', '--release'], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, SINEX_ORDERS_V1: previous ? '1' : '0' },
      })
    build(true)
    const options = viteOptions(root, await readConfig(root), 'web')
    // Delay the PUT at the HTTP boundary and observe the pending UI before letting it through.
    let acknowledge
    const slow = new Promise((resolve) => {
      acknowledge = resolve
    })
    options.plugins.unshift({
      name: 'slow-network',
      configurePreviewServer(server) {
        server.middlewares.use('/api/orders', async (req, _res, next) => {
          if (req.method === 'PUT') await slow
          next()
        })
      },
    })
    server = await preview({ ...options, preview: { host: '127.0.0.1', port: 0 } })
    const url = server.resolvedUrls.local[0]
    let context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    let page = await context.newPage()
    await page.goto(url)
    await expect(page.getByText('WORKSHOP / 1.0')).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Up to date')
    await page.getByRole('button', { name: 'Newest first' }).click()
    await page.getByRole('textbox', { name: 'New work order' }).fill('Rebind atlas')
    const storageState = await context.storageState()
    await context.close()
    build(false)
    const files = await readdir(join(root, 'dist/web'), { recursive: true })
    assert.ok(!files.some((file) => file.endsWith('.map')))
    const privateFiles = await readdir(join(root, '.sinex/releases/web'), { recursive: true })
    assert.ok(privateFiles.some((file) => file.includes('1.1.0-2-') && file.endsWith('.js.map')))
    context = await browser.newContext({ storageState, viewport: { width: 390, height: 844 } })
    page = await context.newPage()
    await page.goto(url)
    await expect(page.getByText('WORKSHOP / 1.1')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Oldest first' })).toBeVisible()
    const input = page.getByRole('textbox', { name: 'New work order' })
    await expect(input).toHaveValue('Rebind atlas')
    await expect(page.getByRole('status')).toHaveText('Up to date')
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    if (engine === chromium) {
      const documentStart = await page.evaluate(() => performance.timeOrigin)
      await page.goto(url + 'sinex-icon.svg')
      const refresh = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/api/orders',
      )
      await page.goBack({ waitUntil: 'commit' })
      assert.equal(await page.evaluate(() => performance.timeOrigin), documentStart)
      assert.equal((await refresh).status(), 200)
      await expect(page.getByRole('status')).toHaveText('Up to date')
    }
    // WebKit's offline emulation blocks navigation before service worker dispatch.
    // Stop the origin instead, including the SQLite connection.
    if (engine === webkit) {
      await server.close()
      server = undefined
      await assert.rejects(fetch(url))
    } else await context.setOffline(true)
    await page.keyboard.press('Tab')
    await expect(input).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Pending · Rebind atlas')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Pending · Rebind atlas')).toBeVisible()
    if (engine === webkit) {
      await expect(page.getByRole('status')).toHaveText('Sync failed. Retry when connected.')
      server = await preview({
        ...options,
        preview: { host: '127.0.0.1', port: Number(new URL(url).port), strictPort: true },
      })
    }
    const put = page.waitForRequest((r) => r.method() === 'PUT')
    if (engine === webkit) await page.getByRole('button', { name: 'Retry sync' }).click()
    else await context.setOffline(false)
    const request = await put
    await expect(page.getByRole('status')).toHaveText('Sending order…')
    await expect(page.getByRole('button', { name: 'Send order' })).toBeDisabled()
    acknowledge()
    const order = page.getByRole('button', { name: 'Rebind atlas' })
    await expect(order).toBeVisible()
    const duplicate = await context.request.put(request.url(), { data: request.postDataJSON() })
    assert.equal(duplicate.status(), 200)
    await order.press('Enter')
    await expect(page.getByRole('heading', { name: 'Rebind atlas' })).toBeFocused()
    await page.getByRole('button', { name: 'Back to orders' }).press('Enter')
    await expect(order).toBeFocused()
    await expect(page).toHaveURL(url)
    await expect(page.getByRole('status')).toHaveText('Order confirmed')
    // Read the durable acknowledgement after the history traversal, before closing its last client.
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sinex:dispatch.orders')))
    assert.equal(saved.schema, 2)
    assert.equal(saved.data.pending, null)
    assert.deepEqual(saved.data.orders, [request.postDataJSON()])
    if (engine === chromium) {
      // Stop the worker while its last client still exists. Closing that client during
      // debugger detach can stall Chromium's next navigation. Keep the registration,
      // cache and origin storage, then require a cold worker to serve the new document.
      const session = await context.newCDPSession(page)
      await session.send('ServiceWorker.enable')
      await session.send('ServiceWorker.stopAllWorkers')
      await session.detach()
    }
    await page.close()
    page = await context.newPage()
    const reopened = await page.goto(url)
    if (engine === chromium) assert.equal(reopened.fromServiceWorker(), true)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await expect(page.getByRole('status')).toHaveText('Up to date')
    await expect(page.getByRole('listitem')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Rebind atlas' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Oldest first' })).toBeVisible()
    await page.screenshot({ path: 'test-results/orders-' + engine.name() + '.png' })
    console.log(engine.name(), browser.version(), await page.locator('main').ariaSnapshot())
  } finally {
    await browser.close()
    await server?.close()
    await rm(root, { recursive: true, force: true })
  }
}
