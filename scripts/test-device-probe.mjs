// Exercise the actual WCC bindings using a controlled callback queue. Keep
// synthetic timings in memory. Only the idle page is a useful visual reference.
import { strict as assert } from 'node:assert'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium, webkit } from '@playwright/test'
import { probeHarness } from '../tests/support/device-probe.mjs'
import { compiledPage } from '../tests/support/wx-compiler.mjs'
import { project } from '../tests/support/project-wechat.mjs'
const dir = resolve('examples/studio/dist/_probe/wechat')
const base = './pages/home/index'
const { draw, styles } = compiledPage(dir, base)
const js = await readFile(join(dir, base + '.js'), 'utf8')
const out = 'test-results/device-probe'
await mkdir(out, { recursive: true })
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const width of [320, 390, 768]) {
      const height = 844
      const app = probeHarness(js, 'wx', { width, height })
      const page = await browser.newPage({ viewport: { width, height } })
      await page.setContent(
        '<!doctype html><body style="margin:0;font-family:SinexManrope,sans-serif;height:100vh"></body>',
      )
      await page.addStyleTag({ content: styles.replaceAll('%%HERESUFFIX%%', '') })
      const tree = () => draw(app.host.data).children[0]
      const check = async (name) => {
        await project(page, tree())
        const errors = await page.locator('.sx').evaluateAll(async (elements) => {
          await document.fonts.ready
          return elements.flatMap((el) => {
            const r = el.getBoundingClientRect()
            if (
              r.left < 0 ||
              r.right > innerWidth + 0.1 ||
              el.scrollWidth > el.clientWidth + 1 ||
              el.scrollHeight > el.clientHeight + 1
            )
              return [[el.textContent, r.x, r.y, r.width, r.height, el.scrollWidth, el.scrollHeight]]
            return []
          })
        })
        assert.deepEqual(
          errors,
          [],
          engine.name() + ' ' + width + ' ' + name + ' ' + JSON.stringify(errors),
        )
        if (name === 'idle' || process.argv.includes('--inspect'))
          await page.screenshot({ path: out + '/' + engine.name() + '-' + width + '-' + name + '.png' })
      }
      try {
        await check('idle')
        const button = tree().children.find((row) => row.attr.ariaLabel === 'Run test')
        assert.equal(button.attr.bindtap, 'tap')
        assert.equal(button.attr['data-id'], app.state.byLabel('Run test').id)
        app.tap('Run test')
        assert.ok(app.step())
        await check('running')
        app.flush()
        assert.equal(app.messages.length, 1)
        await check('done')
        app.mode('never')
        app.tap('Run again')
        app.flush()
        assert.equal(app.messages.length, 1)
        await check('missing-callback')
        console.log(engine.name(), width, 'WCC idle, run, summary and timeout passed')
      } finally {
        app.unload()
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
