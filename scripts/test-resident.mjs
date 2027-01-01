// Replay the mobile screen against the vendor-compiled template and live browser DOM.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium, webkit } from '@playwright/test'
import { createMiniState } from 'sinex/mini-testing'
import { validate } from '../packages/cli/dist/config.js'
import { bundleFor, portable } from '../packages/cli/dist/portable.js'
import { loadWechat } from '../tests/support/wechat.mjs'

const work = resolve('test-results/resident')
await mkdir(work, { recursive: true })
const config = validate({
  name: 'Resident',
  id: 'dev.sinex.resident',
  entry: resolve('tests/fixtures/ResidentScreen.jsx'),
  assets: { stamp: resolve('examples/studio/assets/mark.png') },
  fontPreset: 'zh-Hans',
})
const width = 390,
  height = 844
const count = 10000
const edited = '工单 088'
function check(rows, stage, ids) {
  assert.equal(rows.length, count)
  for (const [i, [id, role, label, value, y]] of rows.entries()) {
    const key = stage === 'reversed' ? count - 1 - i : i
    const title = '工单 ' + key
    assert.equal(role, ['input', 'image', 'text', 'text'][key % 4])
    assert.equal(label, title)
    assert.equal(y, 46 + 36 * i)
    const text = key === 0 && stage !== 'mount' ? edited : title
    assert.equal(value, role === 'image' ? 'sinex-assets/stamp.png' : text)
    // Only buttons and editors have event IDs in the compiled template.
    if (role === 'input') {
      assert.ok(Number.isInteger(id) && id > 0)
      if (stage === 'mount') ids.set(key, id)
      else assert.equal(id, ids.get(key))
    }
  }
  assert.equal(new Set(ids.values()).size, count / 4)
  return { stage, count: rows.length, first: rows[0][3], last: rows.at(-1)[3] }
}

const stages = ['mount', 'edited', 'reversed', 'returned']
const report = {}
await portable(work, config, 'wechat', false, true)
const { wechatPage, draw } = loadWechat(work)
const page = wechatPage({ windowWidth: width, windowHeight: height, pixelRatio: 2 })
const host = createMiniState()
const ids = new Map()
const event = (node) => ({ currentTarget: { dataset: { id: node.attr['data-id'] } } })
try {
  page.onLoad.call(host)
  const snapshots = []
  for (const stage of stages) {
    const [button, ...nodes] = draw(host.data).children[0].children
    assert.equal(button.attr.ariaLabel, 'Reverse')
    assert.equal(button.attr.bindtap, 'tap')
    const rows = nodes.map(({ attr, tag, children }) => {
      const role = tag === 'wx-input' ? 'input' : tag === 'wx-image' ? 'image' : attr.ariaRole
      const value = role === 'image' ? attr.src.slice(1) : (attr.value ?? children.join(''))
      const y = Number(attr.style.match(/top:([\d.]+)px/)[1])
      return [Number(attr['data-id']), role, attr.ariaLabel, value, y]
    })
    snapshots.push(check(rows, stage, ids))
    console.log('WeChat WCC', stage, rows.length, 'rows checked')
    if (stage === 'mount') {
      assert.equal(nodes[0].attr.bindinput, 'input')
      const edit = { ...event(nodes[0]), detail: { value: edited } }
      assert.equal(page.input.call(host, edit), edited)
    } else if (stage !== 'returned') page.tap.call(host, event(button))
  }
  assert.ok(host.patchBytes.every((size) => size <= 1024 ** 2))
  report.wechat = { snapshots, patchBytes: host.patchBytes }
  console.log('WeChat WCC', report.wechat)
} finally {
  page.onUnload.call(host)
}

const js = await bundleFor(
  work,
  config,
  'web',
)("import {mount} from 'sinex/web';mount(document.body,<App/>)")
const image = await readFile(config.assets.stamp)
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 })
    const errors = []
    tab.on('pageerror', (error) => errors.push(error.message))
    await tab.route('**/*', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/sinex-assets/stamp.png')
        return route.fulfill({ contentType: 'image/png', body: image })
      if (path !== '/') return route.abort()
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><body style="height:100vh;margin:0"></body>',
      })
    })
    await tab.goto('http://sinex.test/')
    await tab.addScriptTag({ content: new TextDecoder().decode(js) })
    const snapshots = []
    const fields = new Map()
    for (const stage of stages) {
      const rows = await tab.locator('[data-sx-id]').evaluateAll(async ([, ...nodes]) => {
        await document.images[0].decode()
        return nodes.map((el) => [
          Number(el.dataset.sxId),
          el.tagName === 'IMG' ? 'image' : el.tagName === 'INPUT' ? 'input' : 'text',
          el.getAttribute('alt') ?? el.getAttribute('aria-label') ?? el.textContent,
          el.getAttribute('src') ?? el.value ?? el.textContent,
          el.getBoundingClientRect().y,
        ])
      })
      snapshots.push(check(rows, stage, fields))
      console.log(engine.name(), stage, rows.length, 'rows checked')
      if (stage === 'mount')
        await tab.getByRole('textbox', { name: '工单 0', exact: true }).fill(edited)
      else if (stage !== 'returned') await tab.getByRole('button', { name: 'Reverse' }).click()
      else await tab.screenshot({ path: join(work, engine.name() + '-edited.png'), scale: 'css' })
    }
    assert.deepEqual(fields, ids)
    assert.deepEqual(snapshots, report.wechat.snapshots)
    assert.deepEqual(errors, [])
    report[engine.name()] = { browser: browser.version(), snapshots }
    console.log(engine.name(), snapshots)
  } finally {
    await browser.close()
  }
}
await writeFile(join(work, 'readback.json'), JSON.stringify(report, null, 2) + '\n')
