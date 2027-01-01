import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { chromium, webkit, expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { preview } from 'vite'
import { readConfig } from '../../packages/cli/dist/config.js'
import { viteOptions } from '../../packages/cli/dist/web.js'
import { pass } from './gates.mjs'
import { sessions } from './sessions.mjs'

const viewport = { width: 390, height: 844 }
const sinceNavigation = (page) => page.evaluate(() => performance.now())
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

function batch(url) {
  const cursor = Number(url.searchParams.get('cursor'))
  const mode = url.searchParams.get('mode')
  if (mode === 'empty') return JSON.stringify({ rows: [], next: null })
  const many = mode === 'many' || mode === 'cancel'
  const end = cursor ? Math.min(cursor + 1000, 10000) : 20
  const rows = Array.from({ length: end - cursor }, (_, i) => cursor + i)
  const next = many && end < 10000 ? end : null
  const result = JSON.stringify({ rows, next })
  if (!['under', 'exact', 'over'].includes(mode) || url.searchParams.get('attempt') !== '0')
    return result
  const target = 2 * 1024 ** 2 + { under: -1, exact: 0, over: 1 }[mode]
  const gap = target - Buffer.byteLength(JSON.stringify({ rows, next, note: '' }))
  return JSON.stringify({ rows, next, note: '字'.repeat(Math.floor(gap / 3)) + 'x'.repeat(gap % 3) })
}

async function serve(root) {
  await mkdir(root, { recursive: true })
  for (const file of ['main.tsx', 'index.html', 'orders.css', 'sinex.config.mts']) {
    await copyFile(join('examples/orders', file), join(root, file))
  }
  execFileSync(process.execPath, [resolve('packages/cli/bin.mjs'), 'build', 'web', '--release'], {
    cwd: root,
    env: { ...process.env, SINEX_ORDERS_V1: '0' },
  })
  const options = viteOptions(root, await readConfig(root), 'web')
  const code = await build({
    entryPoints: ['tests/complex/browser.jsx'],
    bundle: true,
    write: false,
    minify: true,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const js = code.outputFiles[0].contents
  const stamp = new PNG({ width: 16, height: 16 })
  for (let i = 0; i < stamp.data.length; i += 4)
    stamp.data.writeUInt32BE(i % 12 ? 0x245986ff : 0x82ddcaff, i)
  const png = PNG.sync.write(stamp)
  let paused
  const requests = []
  options.plugins.unshift({
    name: 'complex-ui',
    configurePreviewServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        if (url.pathname === '/fixture') {
          res.setHeader('Content-Type', 'text/html;charset=UTF-8')
          return res.end(
            '<!doctype html><html lang="en"><title>Orders</title><body style="margin:0"><div id="root" style="height:100vh"></div><script src="/fixture.js"></script></body></html>',
          )
        }
        if (url.pathname === '/fixture.js') {
          res.setHeader('Content-Type', 'application/javascript')
          return res.end(js)
        }
        if (url.pathname === '/sinex-assets/stamp.png') {
          if (req.headers.referer?.includes('broken')) return res.writeHead(404).end()
          res.setHeader('Content-Type', 'image/png')
          return res.end(png)
        }
        if (url.pathname !== '/api/batch') return next()
        const body = batch(url)
        requests.push([url.search, Buffer.byteLength(body)])
        if (
          paused &&
          (url.searchParams.get('cursor') === '20' ||
            (url.searchParams.get('mode') === 'timeout' && url.searchParams.get('attempt') === '0'))
        ) {
          paused.started = true
          await paused.release.promise
        }
        res.setHeader('Content-Type', 'application/json;charset=UTF-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(body)
      })
    },
  })
  const server = await preview({ ...options, preview: { host: '127.0.0.1', port: 0 } })
  return {
    origin: server.resolvedUrls.local[0],
    server,
    requests,
    hash: sha(js),
    pause() {
      paused = { started: false, release: Promise.withResolvers() }
      return paused
    },
    resume() {
      paused?.release.resolve()
      paused = undefined
    },
  }
}

async function capture(run, dir, id, name, page) {
  await run(
    id,
    name + '-png',
    async (data) => {
      data.path = name + '.png'
      const path = join(dir, data.path)
      const bytes = page ? await page.screenshot({ path }) : await readFile(path)
      data.sha256 = sha(bytes)
      const { width, height, data: pixels } = PNG.sync.read(bytes)
      assert.deepEqual({ width, height }, page ? page.viewportSize() : viewport)
      const colors = new Set()
      for (let i = 0; i < pixels.length; i += 4) colors.add(pixels.readUInt32BE(i))
      data.colors = colors.size
      assert.ok(colors.size >= 8, 'blank or flat image')
    },
    'screenshot',
  )
}

// A failure in one engine must not prevent the other from exercising the upgrade.
export async function orderScreens(run, dir, command) {
  const ids = 'S1 S3 L1'
  for (const browser of ['chromium', 'webkit']) {
    const orders = await command(
      ids,
      `${browser}-dispatch-1.0-to-1.1`,
      ['node', 'scripts/test-orders.mjs', '--browser', browser, '--screens', dir],
      'web',
    )
    if (orders.status === pass) await capture(run, dir, ids, 'orders-' + browser)
  }
}

async function engineCases(run, dir, site, engine) {
  const browser = await engine.launch()
  const origin = site.origin
  const fixture = origin + 'fixture?test='
  const name = engine.name()
  async function check(id, label, fn) {
    const key = `${name}-${label}`
    await run(
      id,
      key,
      async (data) => {
        const page = await browser.newPage({ viewport, deviceScaleFactor: 1, locale: 'en-US' })
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.setDefaultTimeout(6000)
        data.browser = browser.version()
        data.fixture = site.hash
        const first = site.requests.length
        try {
          await fn(page, data, () => capture(run, dir, id, key, page))
          const timing = await page.evaluate(() => ({
            paint: performance
              .getEntriesByType('paint')
              .map(({ name, startTime }) => [name, startTime]),
            longTasks: window.longTasks ?? null,
            navigationStart: performance.timeOrigin,
          }))
          Object.assign(data, timing)
          assert.deepEqual(errors, [])
        } finally {
          site.resume()
          data.requests = site.requests.slice(first)
          if (errors.length) data.errors = errors
          await page.close()
        }
      },
      'web',
    )
  }
  try {
    await check('N1', 'history', async (page, data, shot) => {
      await page.goto(fixture + 'history')
      const heading = page.getByRole('heading')
      const length = () => page.evaluate(() => history.length)
      const initial = await length()
      data.trace = []
      for (const [action, title, delta] of [
        ['Open', 'One', 1],
        ['Next', 'Two', 2],
        ['Replace', 'Three', 2],
        ['Back', 'One', 2],
        ['forward', 'Three', 2],
        ['Back', 'One', 2],
        ['Back', 'Orders', 2],
      ]) {
        if (action === 'forward') await page.goForward()
        else await page.getByRole('button', { name: action }).click()
        await expect(heading).toHaveText(title)
        data.trace.push([action, new URL(page.url()).hash, (await length()) - initial])
        assert.equal(data.trace.at(-1)[2], delta)
      }
      await shot()
    })
    await check('N2', 'guarded-link', async (page, data, shot) => {
      const text = '杭州 %2F +?&#'
      const url = fixture + 'history&anonymous=1#/orders/42?title=' + encodeURIComponent(text)
      await page.goto(url)
      const heading = page.getByRole('heading'),
        visits = page.getByRole('status')
      await expect(heading).toHaveText('Sign in')
      await expect(visits).toHaveText('0')
      await page.getByText('Continue').click()
      await expect(heading).toHaveText(text)
      await expect(visits).toHaveText('1')
      await page.getByText('Redeliver').click()
      await expect(visits).toHaveText('1')
      await page.goto(url.replace('42?', 'bad?'))
      await expect(heading).toHaveText('Orders')
      await expect(visits).toHaveText('1')
      await page.goto(url.replace('42?', '43?'))
      await expect(heading).toHaveText(text)
      await expect(visits).toHaveText('2')
      data.snapshot = await page.locator('main').ariaSnapshot()
      await shot()
      await page.goBack()
      await expect(heading).toHaveText('Orders')
    })
    await check('N2', 'dispatch-link', async (page, data, shot) => {
      const order = { id: '12345678-1234-1234-1234-123456789012', title: 'Linked order' }
      assert.equal(
        (await page.request.put(origin + 'api/orders/' + order.id, { data: order })).status(),
        200,
      )
      await page.goto(origin + '#/orders/' + order.id)
      await expect(page.getByRole('status')).toHaveText('Up to date')
      data.headings = await page.getByRole('heading').allTextContents()
      await shot()
      assert.ok(
        data.headings.includes(order.title),
        `expected detail for ${order.id}, got ${data.headings}`,
      )
    })
    async function openLayers(page) {
      await page.goto(fixture + 'layers')
      const edit = page.getByRole('button', { name: 'Edit' })
      const input = page.getByRole('textbox', { name: 'Draft' })
      const review = page.getByRole('button', { name: 'Review' })
      await edit.press('Enter')
      await input.fill('工作中')
      await review.press('Enter')
      const confirm = page.getByRole('dialog', { name: 'Confirm' })
      await expect(confirm).toBeVisible()
      await page.setViewportSize({ width: 844, height: 390 })
      await page.mouse.click(12, 10)
      await page.getByRole('button', { name: 'Cancel' }).focus()
      return { edit, input, review, confirm }
    }
    await check('S2', 'layers-tab', async (page, data, shot) => {
      await openLayers(page)
      await page.keyboard.press('Tab')
      data.focus = await page.evaluate(() => {
        const el = document.activeElement
        return { tag: el.tagName, text: el.textContent, dialog: el.closest('dialog')?.ariaLabel }
      })
      await shot()
      await expect(page.getByRole('button', { name: 'Send' })).toBeFocused()
    })
    await check('S2', 'layers-return', async (page, data, shot) => {
      const { edit, input, review, confirm } = await openLayers(page)
      data.aria = await page.locator('body').ariaSnapshot()
      await shot()
      if (engine === chromium) {
        const session = await page.context().newCDPSession(page)
        const { nodes } = await session.send('Accessibility.getFullAXTree')
        data.exposed = nodes
          .filter((node) => !node.ignored)
          .map((node) => node.name?.value)
          .filter(Boolean)
        await session.detach()
        assert.ok(data.exposed.includes('Confirm'))
        assert.doesNotMatch(data.exposed.join('\n'), /Bottom|Draft|Review/)
      }
      await page.keyboard.press('Escape')
      await expect(confirm).toBeHidden()
      await expect(review).toBeFocused()
      await expect(input).toHaveValue('工作中')
      await page.keyboard.press('Escape')
      await expect(edit).toBeFocused()
      await expect(page.getByText('Bottom 0')).toBeVisible()
    })
    for (const late of [false, true]) {
      await check(
        'X1',
        late ? 'late-image-font-anchor' : 'independent-column-scroll',
        async (page, data, shot) => {
          await page.goto(fixture + 'columns')
          await expect(page.getByText('right0', { exact: true })).toBeInViewport()
          await page.mouse.move(42, 325)
          await page.mouse.wheel(0, 4000)
          const row = page.getByText('left100', { exact: true })
          await expect(row).toBeInViewport()
          data.before = await row.boundingBox()
          assert.ok(data.before.width > 0 && data.before.x < viewport.width / 2)
          if (late) {
            await row.click()
            await expect(page.getByAltText('left99')).toBeAttached()
            data.after = await row.boundingBox()
            await shot()
            assert.equal(data.after.y, data.before.y, 'late measurement moved the order anchor')
          } else {
            data.right = await page
              .locator('[data-sx-id]')
              .evaluateAll(
                (nodes) =>
                  nodes.find(
                    (n) => n.textContent.startsWith('right') && n.getBoundingClientRect().bottom > 0,
                  )?.textContent,
              )
            await shot()
            assert.equal(data.right, 'right0', 'wheel over left list moved the right list')
          }
        },
      )
    }
    await check('V1', 'window-tail', async (page, data, shot) => {
      await page.goto(fixture + 'window')
      await expect(page.getByText('Order 0', { exact: true })).toBeInViewport()
      await page.mouse.move(42, 325)
      await page.mouse.wheel(0, 4800000)
      const last = page.getByText('Order 99999', { exact: true })
      await expect(last).toBeInViewport()
      const rows = page.locator('[data-sx-id]')
      data.mounted = await rows.count()
      data.visible = await rows.evaluateAll((nodes) =>
        nodes
          .filter((node) => {
            const rect = node.getBoundingClientRect()
            return rect.bottom > 0 && rect.top < innerHeight
          })
          .map((node) => [node.textContent, node.getBoundingClientRect().top]),
      )
      assert.ok(data.mounted <= 37)
      assert.deepEqual(
        data.visible,
        Array.from({ length: 18 }, (_, i) => ['Order ' + (99982 + i), i * 48 - 20]),
      )
      await last.click()
      await expect(page.getByText('Selected 99999')).toBeInViewport()
      await shot()
    })
    for (const n of [100, 1000, 5000, 10000]) {
      await check('V2', `mount-${n}`, async (page, data, shot) => {
        await page.goto(fixture + 'resident&n=' + n)
        await expect(page.locator('[data-sx-id]')).toHaveCount(n)
        data.mounted = await sinceNavigation(page)
        data.firstImage = await page
          .locator('img')
          .first()
          .evaluate(async (image) => {
            await image.decode()
            return performance.now()
          })
        const input = page.getByRole('textbox', { name: '工单 0', exact: true })
        await input.fill('Changed')
        await input.press('Tab')
        await expect(input).toHaveValue('Changed')
        data.interactive = await sinceNavigation(page)
        const rows = await page.locator('[data-sx-id]').evaluateAll((nodes) => {
          const mismatch = nodes.findIndex((el, i) => {
            const label = '工单 ' + i
            const text =
              el.tagName === 'INPUT' ? el.value : el.tagName === 'IMG' ? el.alt : el.textContent
            return (
              text !== (i === 0 ? 'Changed' : label) ||
              el.offsetTop !== i * 36 ||
              el.offsetHeight !== 36
            )
          })
          return { count: nodes.length, mismatch }
        })
        assert.deepEqual(rows, { count: n, mismatch: -1 })
        assert.equal(
          await page
            .locator('img')
            .first()
            .evaluate((el) => el.naturalWidth),
          16,
        )
        data.count = await page.locator('[data-sx-id]').count()
        if (n === 10000) await shot()
      })
    }
    await check('L1', 'image-failure', async (page) => {
      await page.goto(fixture + 'resident&n=100&broken=1')
      assert.equal(
        await page
          .locator('img')
          .first()
          .evaluate((el) => el.complete && el.naturalWidth === 0),
        true,
      )
      const input = page.getByRole('textbox', { name: '工单 0', exact: true })
      await input.fill('survives')
      await expect(input).toHaveValue('survives')
    })
    for (const mode of ['under', 'exact', 'over', 'empty', 'timeout', 'many', 'cancel']) {
      await check('L1', 'batch-' + mode, async (page, data, shot) => {
        const gate = site.pause()
        await page.goto(fixture + 'inbox&mode=' + mode)
        if (mode === 'empty') return expect(page.getByText('Empty 0')).toBeVisible()
        if (mode === 'many' || mode === 'cancel') {
          await expect(page.getByText('First batch 20')).toBeVisible()
          data.first = await sinceNavigation(page)
          await expect.poll(() => gate.started).toBe(true)
          assert.equal(site.requests.at(-1)[0].startsWith('?cursor=20&'), true)
          await page.getByText('Order 1', { exact: true }).click()
          await expect(page.getByText('Selected 1')).toBeVisible()
          data.interactive = await sinceNavigation(page)
          if (mode === 'cancel') {
            const cancelled = page.waitForEvent('requestfailed', (req) =>
              req.url().includes('cursor=20&'),
            )
            await page.getByText('Back').click()
            await cancelled
            site.resume()
            await expect(page.getByText('Home')).toBeVisible()
            return
          }
          await shot()
          site.resume()
          await expect(page.getByText('Complete 10000')).toBeVisible()
          data.complete = await sinceNavigation(page)
          await page.mouse.move(100, 400)
          await page.mouse.wheel(0, 440000)
          await expect(page.getByText('Order 9999')).toBeInViewport()
          assert.deepEqual(
            dataOrder(site.requests.slice(-11)),
            [0, 20, 1020, 2020, 3020, 4020, 5020, 6020, 7020, 8020, 9020],
          )
          return
        }
        if (mode === 'over' || mode === 'timeout') {
          await expect(
            page.getByText(mode === 'over' ? 'Error FAILED 0' : 'Error TIMEOUT 0'),
          ).toBeVisible()
          site.resume()
          await page.getByText('Retry').click()
        }
        await expect(page.getByText('Complete 20')).toBeVisible()
        if (mode === 'under' || mode === 'exact' || mode === 'over') {
          const index = mode === 'over' ? -2 : -1
          assert.equal(
            site.requests.at(index)[1],
            2 * 1024 ** 2 + { under: -1, exact: 0, over: 1 }[mode],
          )
        }
      })
    }
  } finally {
    await browser.close()
  }
}

function dataOrder(requests) {
  return requests.map(([search]) => Number(new URLSearchParams(search).get('cursor')))
}

export async function web(run, root, dir) {
  const site = await serve(join(root, 'dispatch'))
  try {
    await sessions(run, site.origin)
    for (const engine of [chromium, webkit]) {
      try {
        await engineCases(run, dir, site, engine)
      } catch (error) {
        await run(
          'N1 N2 S2 V1 V2 L1 X1',
          engine.name() + '-setup',
          () => {
            throw error
          },
          'web',
        )
      }
    }
  } finally {
    await site.server.close()
  }
}
