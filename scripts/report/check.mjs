import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { validate } from '../../packages/cli/dist/config.js'
import { buildProbe } from '../../packages/cli/dist/probe.js'
import { probeHarness } from '../../tests/support/device-probe.mjs'
import { chromium, webkit } from '@playwright/test'

await mkdir('test-results/report', { recursive: true })
const work = await mkdtemp(resolve('test-results/report/input-'))
let localRecords
try {
  const [out] = await buildProbe(work, validate({ name: 'Test', id: 'dev.example.test' }), 'wechat')
  const js = await readFile(join(out, 'pages/home/index.js'), 'utf8')
  localRecords = ['normal', 'variable'].map((mode) => {
    const app = probeHarness(js, 'wx')
    try {
      app.mode(mode)
      app.tap('Run test')
      app.flush()
      assert.equal(app.messages.length, 1)
      return 'SINEX_PROBE ' + JSON.stringify(app.messages[0])
    } finally {
      app.unload()
    }
  })
} finally {
  await rm(work, { recursive: true, force: true })
}
const url = new URL('../../dist/sinex-report.html', import.meta.url).href
const active = async (name) =>
  JSON.parse(
    await readFile(new URL('../../docs/results/hosts-active/' + name + '.json', import.meta.url)),
  )
const jumpPeak = Math.max(...(await active('android-jumps'))[1].intervalsUs)
const systemPeak = Math.max(
  ...(await active('android-frames'))
    .filter((r) => r.variant === 'Sinex')
    .flatMap((r) => r.frames.intervalUs),
)
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({ headless: true })
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: width > 800 ? 960 : 844 } })
      await page.route(/^https?:/, (route) => route.abort('internetdisconnected'))
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('request', (request) => {
        if (request.url().startsWith('http')) errors.push(request.url())
      })
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
      assert.deepEqual(errors, [])
      await page.waitForSelector('#indicator', { timeout: 5000 })
      assert.equal(await page.locator('#numbers strong').count(), 4)
      assert.equal(await page.locator('#webTable tr').count(), 4)
      assert.equal(await page.locator('#miniTable tr').count(), 5)
      assert.equal(await page.locator('#hostShots img').count(), 5)
      assert.equal(await page.locator('nav a[href="#hosts"]').count(), 1)
      assert.match(await page.locator('#hostSummary').innerText(), /共 56 张最终画面/)
      assert.match(await page.locator('#hostReplay').innerText(), /19 种模拟窗口执行 285 次尺寸变化/)
      assert.equal(await page.locator('#transportTable tbody tr').count(), 4)
      const sent = await page.locator('#transportTable').innerText()
      await page.locator('#burst button').first().click()
      assert.notEqual(await page.locator('#transportTable').innerText(), sent)
      await page.locator('#burst button').last().click()
      assert.equal(await page.locator('#systemTable tr').count(), 2)
      assert.equal(await page.locator('#round option').count(), 6)
      assert.match(await page.locator('#traceSummary').innerText(), /间隔 P99/)
      assert.match(await page.locator('#traceSummary').innerText(), /超过 25 ms/)
      assert.equal(await page.locator('#shapeTable tr').count(), 2)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: 'test-results/report/' + engine.name() + '-' + width + '.png' })
      await page.locator('#session').selectOption('active')
      await page.locator('#devices [data-key="android"]').click()
      await page.locator('#workloads [data-key="jumps"]').click()
      await page.locator('#round').selectOption('1')
      assert.ok((await page.locator('#numbers').innerText()).includes((jumpPeak / 1000).toFixed(2)))
      await page.locator('#session').selectOption('uniform')
      await page.locator('#session').selectOption('solo')
      const pooled = await page.locator('#projectionTable').innerText()
      await page.locator('#projectionRound').selectOption('6')
      assert.notEqual(await page.locator('#projectionTable').innerText(), pooled)
      assert.doesNotMatch(await page.locator('#offscreen').innerText(), /undefined|NaN/)
      await page.locator('#projectionRound').selectOption('0')
      await page.locator('#memory summary').click()
      assert.equal(await page.locator('#memoryTable tbody tr').count(), 7)
      const memory = await page.locator('#memoryTable').innerText()
      assert.match(memory, /Native Heap/)
      await page.locator('#systemSession').selectOption('active')
      assert.notEqual(await page.locator('#memoryTable').innerText(), memory)
      assert.ok(
        (await page.locator('#systemTable').innerText()).includes((systemPeak / 1000).toFixed(2)),
      )
      await page.locator('#systemSession').selectOption('solo')
      const median = await page.locator('#shapeTable').innerText()
      await page.locator('#shapeRounds button').last().click()
      assert.notEqual(await page.locator('#shapeTable').innerText(), median)
      for (const id of ['macos', 'ios', 'android']) {
        await page.locator('#devices [data-key="' + id + '"]').click()
        for (const key of ['scroll', 'jumps']) {
          await page.locator('#workloads [data-key="' + key + '"]').click()
          await page.locator('#round').selectOption('2')
          assert.equal(await page.locator('#control').isVisible(), key === 'scroll')
          await page.locator('#position').press('Home')
          assert.match(await page.locator('#frame').innerText(), /第 1 帧/)
          await page.locator('#position').press('End')
          assert.match(await page.locator('#frame').innerText(), /第 300 帧/)
          assert.ok(!(await page.locator('#chart').innerHTML()).includes('NaN'))
        }
      }
      for (const mode of ['dom', 'canvas', 'web']) {
        await page.locator('#renderers [data-key="' + mode + '"]').click()
        for (const key of ['', '-zh', '-edit', '-wrap']) {
          await page.locator('#states [data-key="' + key + '"]').click()
          assert.equal(await page.locator('#screens img[alt*="画布"]').count(), mode === 'dom' ? 0 : 2)
          const sizes = await page.locator('#screens img').evaluateAll((images) =>
            Promise.all(
              images.map(async (img) => {
                await img.decode()
                return img.naturalWidth
              }),
            ),
          )
          assert.equal(sizes.length, 4)
          assert.ok(sizes.every((n) => n >= 380))
        }
      }
      await page.locator('#screens button').first().click()
      assert.equal(await page.locator('#zoom').isVisible(), true)
      await page.locator('#close').click()
      assert.equal(await page.locator('#zoom').isVisible(), false)
      assert.equal(await page.locator('#strideTable tbody tr').count(), 2)
      assert.match(await page.locator('#miniNote').innerText(), /训练日志的 36 组对照/)
      await page.locator('#deviceProbe summary').click()
      await page.locator('#probeInput').fill(localRecords.join('\n'))
      await page.locator('#readProbe').click()
      assert.equal(await page.locator('#probeTable tbody tr').count(), 4)
      const before = await page.locator('#probeTable').innerText()
      assert.match(before, /9\.000/)
      await page.locator('#probeMetric').selectOption('p50')
      assert.notEqual(before, await page.locator('#probeTable').innerText())
      await page
        .locator('#probeInput')
        .fill(localRecords[0] + '\n' + localRecords[1].replace('wechat', '<em>invalid</em>'))
      await page.locator('#readProbe').click()
      assert.match(await page.locator('#probeStatus').innerText(), /第 2 行/)
      assert.equal(await page.locator('#probeTable *').count(), 0)
      await page.locator('#clearProbe').click()
      assert.equal(await page.locator('#probeInput').inputValue(), '')
      const timeTable = await page.locator('#strideTable').innerText()
      await page.locator('#strideRound').selectOption('1')
      assert.notEqual(await page.locator('#strideTable').innerText(), timeTable)
      for (const key of ['home', 'units', 'filter']) {
        await page.locator('#strideStates [data-key="' + key + '"]').click()
        const sizes = await page.locator('#strideScreens img').evaluateAll((images) =>
          Promise.all(
            images.map(async (img) => {
              await img.decode()
              return img.naturalWidth
            }),
          ),
        )
        assert.equal(sizes.length, 4)
        assert.ok(sizes.every((n) => n >= 760))
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.deepEqual(errors, [])
      console.log(engine.name(), width, 'offline traces, rows and all screenshot states passed')
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
