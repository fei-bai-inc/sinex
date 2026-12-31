import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { compile, compiledPage } from '../tests/support/wx-compiler.mjs'
import { project } from '../tests/support/project-wechat.mjs'
import { pageState } from '../tests/support/mini.mjs'
import { readConfig } from '../packages/cli/dist/config.js'
import { fontCss } from '../packages/cli/dist/fonts.js'
import { portable } from '../packages/cli/dist/portable.js'
import { verifyMiniTargets } from '../packages/cli/dist/verify.js'
import { PNG } from 'pngjs'

const fullFont = process.argv.includes('--full')
assert.ok(!(fullFont && process.argv.includes('--view')), 'Use --view with the subset build')
const cwd = fullFont
  ? resolve('test-results/mini-pages-full')
  : resolve('examples/mini-pages/dist/wechat')
if (fullFont) {
  const root = resolve('examples/mini-pages')
  const app = await readConfig(root)
  // Measure the same app with its complete local font. The ordinary fixture's
  // size budget intentionally rejects the unsubsetted baseline.
  const config = {
    ...app,
    miniFontSubset: false,
    mini: { ...app.mini, wechat: { ...app.mini.wechat, maxBytes: undefined } },
  }
  await portable(root, config, 'wechat', false, true, { out: cwd, watch() {} })
  const info = await verifyMiniTargets(root, config)
  writeFileSync('test-results/verify-pages-full.json', JSON.stringify(info, null, 2) + '\n')
}
const read = (path) => readFileSync(join(cwd, path), 'utf8')
const { pages } = JSON.parse(read('app.json'))
assert.deepEqual(pages, ['pages/home/index', 'pages/color/index'])
const shared = read('sinex-pages.js')
const sheet = compile(cwd, 'wcsc', './app.wxss')
assert.match(sheet, /@font-face/)
assert.match(sheet, /SinexFallback/)
const calls = []
const api = {
  getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }),
  navigateTo: ({ url, success }) => {
    calls.push(['push', url])
    success()
  },
  redirectTo: ({ url, success }) => {
    calls.push(['replace', url])
    success()
  },
  navigateBack: ({ delta, success }) => {
    calls.push(['back', delta])
    success()
  },
  setClipboardData: ({ data, success }) => {
    calls.push(['copy', data])
    success()
  },
}
const execute = (code, env) =>
  runInNewContext(code, env, { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } })
const module = { exports: {} }
execute(shared, { module, exports: module.exports, wx: api, console, setTimeout, clearTimeout })
const report = {
  sharedBytes: Buffer.byteLength(shared),
  fontSheetBytes: Buffer.byteLength(read('app.wxss')),
  pages: [],
  calls,
}
const views = pages.map((path) => {
  const script = read(path + '.js')
  const { draw, styles } = compiledPage(cwd, './' + path)
  assert.doesNotMatch(styles, /@font-face/)
  assert.ok(script.length < 130)
  report.pages.push({ path, entryBytes: Buffer.byteLength(script) })
  let definition
  execute(script, {
    Page(p) {
      definition = p
    },
    require(file) {
      assert.equal(resolve(cwd, dirname(path), file), join(cwd, 'sinex-pages.js'))
      return module.exports
    },
  })
  return (query = {}) => {
    const state = pageState()
    definition.onLoad.call(state, query)
    definition.onShow.call(state)
    const tree = () => draw(state.data).children[0]
    const find = (name) => tree().children.find((n) => n.attr.ariaLabel === name)
    return {
      tree,
      find,
      styles,
      hide: () => definition.onHide.call(state),
      show: () => definition.onShow.call(state),
      close: () => definition.onUnload.call(state),
      tap(name) {
        const n = find(name)
        assert.ok(n, 'missing compiled control ' + name)
        assert.equal(n.attr.bindtap, 'tap')
        definition.tap.call(state, { currentTarget: { dataset: { id: n.attr['data-id'] } } })
      },
    }
  }
})
mkdirSync('test-results', { recursive: true })
const browsers = []
try {
  const comparisons = []
  if (process.argv.includes('--view')) {
    const { chromium, webkit } = await import('@playwright/test')
    const root = resolve('examples/mini-pages')
    const full = fontCss(root, await readConfig(root), true)
    assert.ok(Buffer.byteLength(sheet) * 10 < Buffer.byteLength(full))
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch()
      browsers.push(browser)
      const pages = []
      for (const fonts of [sheet, full]) {
        const page = await browser.newPage({
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 2,
        })
        await page.route('**/*', (route) => route.abort())
        await page.setContent(
          '<!doctype html><meta charset="utf-8"><body style="height:100vh;margin:0"></body>',
        )
        await page.addStyleTag({ content: fonts })
        assert.equal(
          await page.evaluate(
            async () => (await document.fonts.load('16px SinexFallback', '远山')).length,
          ),
          1,
        )
        pages.push(page)
      }
      comparisons.push({ engine: engine.name(), pages })
    }
    report.fontParity = []
  }
  async function capture(view, file) {
    for (const { engine, pages } of comparisons) {
      const [subset, complete] = await Promise.all(
        pages.map(async (page, index) => {
          const style = await page.addStyleTag({
            content: view.styles.replaceAll('%%HERESUFFIX%%', ''),
          })
          await project(page, view.tree())
          await page.evaluate(() => document.fonts.ready)
          const png = await page.screenshot({ animations: 'disabled' })
          if (engine === 'chromium' && !index && ['mini-colors', 'mini-color-detail'].includes(file))
            writeFileSync('test-results/' + file + '.png', png)
          await style.evaluate((el) => el.remove())
          return PNG.sync.read(png)
        }),
      )
      assert.equal(subset.data.length, complete.data.length)
      let different = 0,
        max = 0
      for (let i = 0; i < subset.data.length; i++) {
        const difference = Math.abs(subset.data[i] - complete.data[i])
        if (difference) {
          different++
          max = Math.max(max, difference)
        }
      }
      report.fontParity.push({ engine, file, pixels: subset.width * subset.height, different, max })
      assert.equal(different, 0, engine + ' ' + file + ' subset vs full coverage')
    }
  }
  const home = views[0]()
  assert.ok(home.find('12 色'))
  await capture(home, 'mini-colors')
  home.tap('深色')
  assert.ok(home.find('6 色'))
  await capture(home, 'mini-dark')
  home.tap('查看远山')
  assert.deepEqual(calls.at(-1), ['push', '/pages/color/index?id=2'])
  home.hide()
  const detail = views[1]({ id: '2' })
  assert.ok(detail.find('远山'))
  assert.ok(detail.find('#204F46'))
  await capture(detail, 'mini-color-detail')
  detail.tap('复制色值')
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(calls.at(-1), ['copy', '#204F46'])
  assert.ok(detail.find('已复制'))
  await capture(detail, 'mini-copied')
  detail.tap('下一色')
  assert.deepEqual(calls.at(-1), ['replace', '/pages/color/index?id=3'])
  detail.close()
  const other = views[1]({ id: '3' })
  assert.ok(other.find('晨光'))
  other.tap('返回色谱')
  assert.deepEqual(calls.at(-1), ['back', 1])
  other.close()
  home.show()
  assert.ok(home.find('6 色'))
  home.close()
  if (browsers.length) {
    for (let i = 0; i < 12; i++) {
      if (i === 2) continue
      const color = views[1]({ id: String(i) })
      await capture(color, 'color-' + i)
      color.close()
    }
  }
  writeFileSync(
    fullFont ? 'test-results/mini-pages-full.json' : 'test-results/mini-pages.json',
    JSON.stringify(report, null, 2) + '\n',
  )
  console.log('Compiled two WCC/WCSC pages with shared JS and fonts.', {
    ...report,
    fontParity: report.fontParity?.length,
  })
} finally {
  for (const browser of browsers) await browser.close()
}
