import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('timer')).toHaveText('25:00')
  await page.evaluate(async () => {
    await document.fonts.ready
  })
})

test('preview keeps the same app across widths and themes', async ({ page }, info) => {
  await page.screenshot({ path: 'test-results/' + info.project.name + '-desktop.png', fullPage: true })
  await page.getByRole('button', { name: 'Mobile', exact: true }).click()
  await expect(page.locator('.dims')).toHaveText('360 px')
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.getByRole('button', { name: 'Violet' }).click()
  await expect(page.locator('.focus')).toHaveCSS('--sx-accent', '#8050da')
  await page.getByRole('button', { name: 'Start focus' }).click()
  await expect(page.getByRole('timer')).toHaveText(/24:5\d/)
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Open app' }).click()
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible()
  await page.goBack()
  await page.getByRole('button', { name: 'Reset timer' }).click()
  await expect(page.getByRole('timer')).toHaveText('25:00')
  await page.getByRole('button', { name: 'Shorter' }).click()
  await expect(page.getByRole('timer')).toHaveText('20:00')
  await page.getByRole('switch').click()
  await expect(page.locator('.tasks')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.focus')).toHaveAttribute('data-sx-theme', 'dark')
  await expect(page.getByRole('timer')).toHaveText('20:00')
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(page.getByRole('timer')).toHaveText('25:00')
  await expect(page.getByRole('checkbox')).toHaveCount(3)
})

test('responsive layout and persisted tasks', async ({ page }, info) => {
  for (const width of [390, 320, 768, 810, 960, 1024, 1280]) {
    await page.setViewportSize({ width, height: 850 })
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(width)
    if (width === 390)
      await page.screenshot({
        path: 'test-results/' + info.project.name + '-mobile.png',
        fullPage: true,
      })
  }
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByRole('textbox').fill('Verify storage')
  await page.getByRole('textbox').press('Enter')
  await page.getByRole('checkbox', { name: 'Verify storage' }).check()
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'Verify storage' })).toBeChecked()
  await page.getByRole('button', { name: 'Remove Verify storage' }).click()
  await expect(page.getByRole('checkbox')).toHaveCount(3)
  await page.getByRole('button', { name: '中文' }).click()
  await expect(page.getByText('今日任务')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/' + info.project.name + '-zh.png', fullPage: true })
})

test('navigation, dialog keyboard handling and lazy sources', async ({ page }) => {
  await page.getByRole('button', { name: 'View code' }).click()
  await expect(page.locator('pre')).toContainText('function Countdown')
  await page.getByRole('link', { name: 'Components' }).click()
  const trigger = page.getByRole('button', { name: 'Open dialog' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(trigger).toBeFocused()
  await page.getByRole('switch').focus()
  await page.keyboard.press('Space')
  await expect(trigger).toBeDisabled()
  await page.getByRole('link', { name: 'Docs' }).click()
  await expect(page.getByText('Create a project')).toBeVisible()
})

test('100k rows stay windowed even after a jump', async ({ page }) => {
  await page.getByRole('link', { name: 'Performance' }).click()
  await expect(page.getByTestId('mounted')).toHaveText('12')
  await page.getByRole('button', { name: 'Bottom' }).click()
  await expect(page.getByText('Virtual row 100000')).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(12)
  await page.getByRole('button', { name: 'Run benchmark' }).click()
  await expect(page.getByTestId('frame')).toContainText('ms', { timeout: 15000 })
  expect(await page.getByRole('listitem').count()).toBeLessThanOrEqual(17)
})

test('cached build starts offline including deferred routes', async ({ page }) => {
  // Shut down the origin entirely. WebKit's simulated offline mode can reject
  // navigations before dispatching the service worker fetch event.
  const root = 'examples/studio/dist/web'
  const files = new Set(await readdir(root, { recursive: true }))
  const types: Record<string, string> = {
    js: 'text/javascript',
    html: 'text/html',
    css: 'text/css',
    webmanifest: 'application/manifest+json',
    svg: 'image/svg+xml',
    woff2: 'font/woff2',
  }
  const server = createServer(async (req, res) => {
    const file = req.url === '/' ? 'index.html' : req.url!.slice(1)
    if (!files.has(file) || file === 'assets') {
      res.writeHead(404).end()
      return
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', types[file.split('.').at(-1)!] ?? 'application/octet-stream')
    res.end(await readFile(join(root, file)))
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No HTTP port')
  const origin = 'http://127.0.0.1:' + address.port
  try {
    await page.goto(origin)
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready
    })
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  await expect(fetch(origin)).rejects.toThrow()
  await page.reload()
  await expect(page.getByRole('timer')).toHaveText('25:00')
  await page.getByRole('link', { name: 'Performance' }).click()
  await expect(page.getByTestId('mounted')).toHaveText('12')
})

test('the shared reconciler handles web input, resize, virtual scrolling and reorder', async ({
  page,
}, info) => {
  await page.getByRole('link', { name: 'Universal app' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const increment = page.getByRole('button', { name: 'Increment' })
  await expect(increment).toBeVisible()
  await expect
    .poll(() => page.locator('#root img').evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBe(144)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await expect.poll(() => increment.evaluate((el) => el.getBoundingClientRect().left)).toBe(46)
  expect(await page.getByText('React + Zustand / Sinex UI', { exact: true }).textContent()).toBe(
    'React + Zustand / Sinex UI',
  )
  const transition = await page
    .locator('[data-sx-id]')
    .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).transitionProperty))
  expect(transition.filter((t) => t.includes('left') || t.includes('width'))).toHaveLength(0)
  await page.screenshot({ path: 'test-results/' + info.project.name + '-portable.png' })
  await increment.click()
  await expect(page.getByText('1', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Switch the theme' }).click()
  await expect(page.getByText('2 / 3')).toBeVisible()
  await page.getByRole('button', { name: 'Dark' }).click()
  await expect(page.getByRole('button', { name: 'Light' })).toBeVisible()
  await page.mouse.move(0, 0)
  await page.screenshot({
    path: 'test-results/' + info.project.name + '-portable-dark.png',
    animations: 'disabled',
  })
  await page.setViewportSize({ width: 960, height: 760 })
  await expect(page.getByText('1', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Light' })).toBeVisible()
  await page.getByRole('button', { name: 'Explore 100,000 rows' }).click()
  await expect(page.getByText('Record 1', { exact: true })).toBeVisible()
  await page.locator('#root > div').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(page.getByText('Record 100000', { exact: true })).toBeInViewport()
  expect(await page.locator('[data-sx-id]').count()).toBeLessThan(180)
})

test('shared screen embeds both fonts and remembers language across reloads', async ({
  page,
}, info) => {
  await page.goto('/app.html')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '中文' }).click()
  await expect(page.getByText('今日任务')).toBeVisible()
  await page.getByRole('button', { name: '加一' }).click()
  await expect(page.getByText('1', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('今日任务')).toBeVisible()
  const loaded = await page.evaluate(async () => {
    const faces = await Promise.all([
      document.fonts.load('bold 17px SinexManrope'),
      document.fonts.load('15px SinexFallback', '今日任务'),
    ])
    return faces.map((list) => list.length)
  })
  expect(loaded).toEqual([1, 1])
  await page.screenshot({ path: 'test-results/' + info.project.name + '-portable-zh.png' })
  await page.getByRole('button', { name: 'EN' }).click()
  await expect(page.getByRole('button', { name: 'Increment' })).toBeVisible()
  await page.getByRole('button', { name: 'Explore 100,000 rows' }).click()
  await expect(page.getByText('Record 1', { exact: true })).toBeVisible()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: 'test-results/' + info.project.name + '-portable-list.png' })
  await page.locator('#root > div').evaluate((el) => {
    el.scrollTop = 1066
  })
  await expect(page.getByText('Record 19', { exact: true })).toBeInViewport()
  await page.screenshot({ path: 'test-results/' + info.project.name + '-portable-scroll.png' })
})

test('controlled editing keeps IME composition intact and submits exactly once', async ({
  page,
}, info) => {
  await page.goto('/app.html')
  await page.setViewportSize({ width: 390, height: 844 })
  const field = page.getByRole('textbox', { name: 'New task' })
  const add = page.getByRole('button', { name: 'Add', exact: true })
  await expect(field).toHaveAttribute('autocorrect', 'off')
  await expect(add).toBeDisabled()
  await field.fill('Entry')
  await expect(add).toBeEnabled()
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.screenshot({ path: 'test-results/' + info.project.name + '-portable-edit.png' })
  const task =
    'Entry for the mobile and desktop layout review with different font sizes and accessible controls'
  await field.fill(task)
  await add.click()
  await expect(field).toHaveValue('')
  const checkbox = page.getByRole('checkbox', { name: task })
  await expect(checkbox).toBeVisible()
  await expect(checkbox).toHaveCSS('height', '63px')
  await expect(page.getByText('review with different font sizes and', { exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/' + info.project.name + '-portable-wrap.png' })
  await field.focus()
  await field.evaluate((input) => {
    const node = input as HTMLInputElement
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    node.value = 'ce'
    node.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: 'ce' }))
    node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, isComposing: true, key: 'Enter' }))
  })
  await expect(add).toBeDisabled()
  await field.evaluate((input) => {
    const node = input as HTMLInputElement
    node.value = '新任务'
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '新任务' }))
    node.dispatchEvent(new InputEvent('input', { bubbles: true, data: '新任务' }))
  })
  await expect(add).toBeEnabled()
  await field.press('Enter')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('')
  await expect(page.getByRole('checkbox', { name: '新任务' })).toHaveCount(1)
  await expect(page.getByText('1 / 5', { exact: true })).toBeVisible()
  const text = '明天下午三点开会，记得带笔记本。'
  await field.fill(text)
  await field.press('Enter')
  await expect(page.getByRole('checkbox', { name: text })).toHaveCount(1)
  const width = await page.evaluate(async (text) => {
    await document.fonts.load('16px SinexFallback', text)
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = '16px SinexFallback'
    return ctx.measureText(text).width
  }, text)
  expect(Math.abs(width - text.length * 16)).toBeLessThan(1)
})
