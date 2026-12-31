import { test, expect, type Page } from '@playwright/test'

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
  })
}

async function pixels(page: Page) {
  await settle(page)
  return page.$eval('canvas', (canvas) => canvas.toDataURL())
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/canvas.html')
  await expect.poll(() => page.$eval('canvas', (c) => c.width)).toBe(390)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const faces = await document.fonts.load('400 16px SinexFallback', '中文')
        const ctx = document.querySelector('canvas')!.getContext('2d')!
        return faces.length === 1 && ctx.getImageData(35, 42, 1, 1).data[0]! < 200
      }),
    )
    .toBeTruthy()
  await settle(page)
})

test('canvas restores local edits, large jumps, resize and color transitions', async ({
  page,
}, info) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const capture = async (suffix = '') => {
    await settle(page)
    await page.screenshot({ path: 'test-results/' + info.project.name + '-canvas' + suffix + '.png' })
  }
  const initial = await pixels(page)
  await capture()
  await page.mouse.click(95, 250)
  expect((await pixels(page)) !== initial).toBeTruthy()
  await page.mouse.click(300, 250)
  expect(
    (await pixels(page)) === initial,
    'A partial redraw left stale pixels after reset',
  ).toBeTruthy()
  await page.mouse.click(243, 45)
  await capture('-zh')
  expect((await pixels(page)) !== initial).toBeTruthy()
  await page.mouse.click(243, 45)
  expect((await pixels(page)) === initial, 'language toggle should round trip').toBeTruthy()
  await page.mouse.click(326, 45)
  await expect
    .poll(() => page.$eval('canvas', (c) => c.getContext('2d')!.getImageData(2, 2, 1, 1).data[0]))
    .toBeLessThan(80)
  await page.mouse.click(326, 45)
  await expect.poll(async () => (await pixels(page)) === initial).toBeTruthy()
  await page.mouse.click(180, 620)
  await expect.poll(() => page.evaluate(() => document.body.scrollHeight)).toBeGreaterThan(5200000)
  const first = await pixels(page)
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(5199000)
  await settle(page)
  const ink = await page.$eval('canvas', (c) => {
    const data = c.getContext('2d')!.getImageData(30, 550, 330, 258).data
    let ink = 0
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 150) ink++
    return ink
  })
  expect(ink).toBeGreaterThan(300)
  await page.evaluate(() => scrollTo(0, 0))
  await expect.poll(async () => (await pixels(page)) === first).toBeTruthy()
  await page.setViewportSize({ width: 960, height: 760 })
  await expect.poll(() => page.$eval('canvas', (c) => c.width)).toBe(960)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => (await pixels(page)) === first).toBeTruthy()
  await page.mouse.click(150, 104)
  await expect.poll(async () => (await pixels(page)) === initial).toBeTruthy()
  expect(errors).toEqual([])
})

test('canvas delegates text composition to a real editor and wraps committed items', async ({
  page,
}, info) => {
  const input = page.getByRole('textbox', { name: 'New task' })
  await page.mouse.click(100, 535)
  await expect(input).toBeFocused()
  await input.fill('Entry')
  await settle(page)
  await page.screenshot({ path: 'test-results/' + info.project.name + '-canvas-edit.png' })
  await input.fill(
    'Entry for the mobile and desktop layout review with different font sizes and accessible controls',
  )
  await page.mouse.click(310, 540)
  await expect(input).toBeHidden()
  await settle(page)
  await page.screenshot({ path: 'test-results/' + info.project.name + '-canvas-wrap.png' })
  await page.mouse.click(100, 610)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await input.evaluate((el) => {
    const node = el as HTMLInputElement
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    node.value = '新'
    node.dispatchEvent(new InputEvent('input', { bubbles: true, data: '新', isComposing: true }))
    node.value = '新任务'
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '新任务' }))
  })
  await expect(input).toHaveValue('新任务')
  await input.press('Enter')
  await expect(input).toHaveValue('')
})

test('canvas handles fractional device scale and scrolling at depth', async ({ browser, baseURL }) => {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 2.625,
  })
  try {
    await page.goto('/canvas.html')
    await settle(page)
    await expect.poll(() => page.$eval('canvas', (c) => c.width)).toBe(945)
    await page.mouse.click(160, 605)
    await expect.poll(() => page.evaluate(() => document.body.scrollHeight)).toBeGreaterThan(5200000)
    await page.evaluate(() => scrollTo(0, 5196000))
    await settle(page)
    const reference = await pixels(page)
    await page.evaluate(() => scrollBy(0, 70))
    expect((await pixels(page)) !== reference).toBeTruthy()
    await page.evaluate(() => scrollTo(0, 5196000))
    await expect.poll(async () => (await pixels(page)) === reference).toBeTruthy()
  } finally {
    await page.close()
  }
})
