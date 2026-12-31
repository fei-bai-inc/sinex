import { project } from '../tests/support/project-wechat.mjs'
// Project the WCC tree and WCSC styles into an isolated browser document.
// This checks the actual compiler bindings and CSS, not WeChat's compositor.
import { chromium, webkit } from '@playwright/test'
import { PNG } from 'pngjs'
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { loadWechat } from '../tests/support/wechat.mjs'
import { pageState } from '../tests/support/mini.mjs'
import { readConfig } from '../packages/cli/dist/config.js'
import { fontCss } from '../packages/cli/dist/fonts.js'
import { bundleFor } from '../packages/cli/dist/portable.js'

const training = process.argv.includes('--restyle')
const root = resolve(training ? 'examples/restyle' : 'examples/studio')
const { wechatPage, draw, styles, cwd } = loadWechat(root)
const reportName = training ? 'restyle-wechat' : 'wechat-view'
const config = await readConfig(root)
const js = await bundleFor(
  root,
  config,
  'web',
)("import {mount} from 'sinex/web';mount(document.body,<App/>)")
const reports = []
mkdirSync('test-results/' + reportName, { recursive: true })
const css = styles.replaceAll('%%HERESUFFIX%%', '')
assert.match(css, /\.sx\s*\{position:absolute/)

async function snapshot(page, selector) {
  const nodes = await page.locator(selector).evaluateAll(async (elements) => {
    await Promise.all([...document.images].map((img) => img.decode()))
    await document.fonts.ready
    return elements.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return {
        x,
        y,
        width,
        height,
        text: el.value || el.textContent,
        background: style.backgroundColor,
        radius: style.borderRadius,
        border: style.borderWidth === '0px' ? '0' : style.border,
        ...((el.textContent || el.tagName === 'INPUT') && {
          ink: style.color,
          font: style.fontSize,
          weight: style.fontWeight,
          align: style.textAlign,
          lineHeight: style.lineHeight,
          family: style.fontFamily.split(',')[0],
        }),
      }
    })
  })
  const bytes = await page.screenshot({ animations: 'disabled', caret: 'hide' })
  return { nodes, png: PNG.sync.read(bytes), bytes }
}

async function compare(browser, engine, width, height, dpr) {
  const api = wechatPage({ windowWidth: width, windowHeight: height, pixelRatio: dpr })
  const host = pageState()
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr })
  try {
    // All requests, including the local font and PNG, are fulfilled from disk.
    await context.route('**/*', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8"><body style="height:100vh;margin:0"></body>',
        })
      if (path === '/sinex-assets/mark.png')
        return route.fulfill({ contentType: 'image/png', body: readFileSync(join(cwd, path)) })
      if (path === '/sinex-fallback.woff2')
        return route.fulfill({
          contentType: 'font/woff2',
          body: readFileSync(resolve('packages/cli/templates/fonts/SinexSC.woff2')),
        })
      return route.abort()
    })
    const [web, mini] = await Promise.all([context.newPage(), context.newPage()])
    await Promise.all([web, mini].map((p) => p.goto('http://sinex.test/')))
    await web.addStyleTag({ content: fontCss(root, config) })
    await web.addScriptTag({ content: new TextDecoder().decode(js) })
    await mini.addStyleTag({ content: css })
    api.onLoad.call(host)
    const tree = () => draw(host.data).children[0]
    const paint = async (name, top = 0) => {
      await project(mini, tree(), top)
      const [a, b] = await Promise.all([snapshot(web, '[data-sx-id]'), snapshot(mini, '.sx')])
      const mismatches = a.nodes.flatMap((n, i) =>
        JSON.stringify(n) === JSON.stringify(b.nodes[i]) ? [] : [i],
      )
      const pixels = a.png.width * a.png.height
      assert.equal(a.png.data.length, b.png.data.length)
      let errors = 0,
        max = 0
      for (let i = 0; i < pixels * 4; i += 4) {
        let d = 0
        for (let j = i; j < i + 4; j++) d = Math.max(d, Math.abs(a.png.data[j] - b.png.data[j]))
        max = Math.max(max, d)
        if (d > 2) errors++
      }
      const sample = {
        engine,
        width,
        height,
        dpr,
        name,
        nodes: a.nodes.length,
        mismatches: mismatches.length + Math.max(0, b.nodes.length - a.nodes.length),
        pixels,
        errors,
        max,
      }
      // Retain passing pairs too, so a reviewer can inspect every state in the report.
      const path = 'test-results/' + reportName + '/' + engine + '-' + width + '-' + name
      writeFileSync(path + '-web.png', a.bytes)
      writeFileSync(path + '-wcc.png', b.bytes)
      if (sample.mismatches)
        writeFileSync(
          path + '.json',
          JSON.stringify(
            mismatches.map((i) => [i, a.nodes[i], b.nodes[i]]),
            null,
            2,
          ),
        )
      else rmSync(path + '.json', { force: true })
      reports.push(sample)
      console.log(
        engine,
        width,
        name,
        a.nodes.length,
        'nodes, layout/style differences:',
        sample.mismatches,
        'pixels >2:',
        errors,
        '/',
        pixels,
      )
    }
    const tap = async (label) => {
      const item = tree().children.find(
        (n) => n.attr.ariaLabel === label && n.attr.ariaRole === 'button',
      )
      assert.ok(item)
      const { attr } = item
      api[attr.bindtap].call(host, { currentTarget: { dataset: { id: attr['data-id'] } } })
      await web.getByRole('button', { name: label, exact: true }).evaluate((button) => button.click())
    }
    const edit = async (value) => {
      const { attr } = tree().children.find((n) => n.tag === 'wx-input')
      api[attr.bindinput].call(host, {
        currentTarget: { dataset: { id: attr['data-id'] } },
        detail: { value },
      })
      await web.getByRole('textbox').evaluate((el, v) => {
        el.value = v
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, value)
    }
    if (training) {
      await paint('home')
      await tap('Change units')
      await web.getByText('22.6 mi', { exact: true }).waitFor({ timeout: 5000 })
      await paint('units')
      await edit('tempo')
      await web.getByText('28 activities', { exact: true }).waitFor({ timeout: 5000 })
      await paint('filter')
      await edit('missing')
      await web.getByText('No matching runs.', { exact: true }).waitFor({ timeout: 5000 })
      await paint('empty')
      await edit('')
      await paint('reset')
    } else {
      await paint('en')
      await tap('中文')
      await paint('zh')
      await tap('EN')
      await tap('Increment')
      await tap('Dark')
      await web.waitForTimeout(200)
      await paint('dark')
      await edit('Entry')
      await paint('edit')
      await edit(
        'Entry for the mobile and desktop layout review with different font sizes and accessible controls',
      )
      await tap('Add')
      await paint('wrap')
      await tap('Explore 100,000 rows')
      await paint('list')
    }
    const top = await web
      .locator('body > div')
      .first()
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
    api.onPageScroll.call(host, { scrollTop: top })
    if (training) {
      assert.ok(top > 5000)
      await web.waitForFunction(
        () =>
          [...document.querySelectorAll('[data-sx-id]')].some((el) => parseFloat(el.style.top) > 6600),
        null,
        { timeout: 5000 },
      )
    } else await web.getByText('Record 100000', { exact: true }).waitFor({ timeout: 5000 })
    await paint('end', top)
  } finally {
    api.onUnload.call(host)
    await context.close()
  }
}
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const size of [
      [390, 844, 1],
      [360, 764, 2.625],
      [960, 760, 2],
    ])
      await compare(browser, engine.name(), ...size)
  } finally {
    await browser.close()
  }
}
writeFileSync('test-results/' + reportName + '.json', JSON.stringify(reports, null, 2) + '\n')
assert.ok(
  reports.every((r) => r.mismatches === 0),
  'WCC element geometry or appearance differs from Sinex Web',
)
assert.ok(
  reports.every((r) => r.errors === 0),
  'WCC browser projection differs from Sinex Web',
)
