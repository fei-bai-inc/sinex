// One app written using react-native + @shopify/restyle. Compare the ordered
// geometry from each generated Page against a real production browser build.
import { strict as assert } from 'node:assert'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { resolve, join } from 'node:path'
import { chromium, webkit } from '@playwright/test'
import { createServer, preview } from 'vite'
import { miniPrograms } from '@sinex/cli'
import { createMiniState } from 'sinex/mini-testing'
import { readConfig } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'
import { buildAssets, viteOptions } from '../packages/cli/dist/web.js'
import { root } from '../tests/support/stride.mjs'

const config = await readConfig(root)
const outDir = resolve('test-results/stride')
await mkdir(outDir, { recursive: true })
const steps = [
  ['home', 390, '', '36.4 km', '84 activities'],
  ['units', 390, '', '22.6 mi', '84 activities'],
  ['filter', 390, 'tempo', '22.6 mi', '28 activities'],
  ['empty', 390, 'unknown', '22.6 mi', '0 activities'],
  ['reset', 390, '', '22.6 mi', '84 activities'],
  ['tablet', 768, '', '22.6 mi', '84 activities'],
  ['small', 320, '', '22.6 mi', '84 activities'],
  ['end', 320, '', '22.6 mi', '84 activities'],
]
const height = 844
const canonical = []
const reports = []
function compare(target, i, nodes) {
  const [state, width, query, total, activities] = steps[i]
  const expected = canonical[i]
  const input = nodes.find((n) => n.placeholder)
  assert.equal(input.text, query)
  if (state === 'end') {
    assert.ok(nodes.some((n) => n.y >= 6300 && n.text))
    assert.ok(!nodes.some((n) => n.y > 390 && n.y < 1700 && n.text))
  } else {
    const count = nodes.find((n) => n.text === activities)
    assert.ok(count, target + ' ' + state + ' missing count')
    assert.equal(count.x, width >= 640 ? 52 : 14)
    assert.equal(
      nodes.some((n) => n.text === 'No matching runs.'),
      state === 'empty',
    )
    assert.ok(nodes.some((n) => n.text === total))
  }
  const fields = ['x', 'y', 'w', 'h']
  let max = 0
  if (!expected) canonical[i] = nodes
  else {
    assert.equal(nodes.length, expected.length, target + ' ' + state)
    for (const [j, node] of nodes.entries()) {
      const other = expected[j]
      assert.equal(node.text, other.text, target + ' ' + state + ' text ' + j)
      assert.equal(node.placeholder, other.placeholder, target + ' ' + state + ' placeholder ' + j)
      for (const field of fields) {
        const delta = Math.abs(node[field] - other[field])
        max = Math.max(max, delta)
        // CSSOM serializes fractional inline values with limited decimal precision.
        assert.ok(
          delta < 0.01,
          target + ' ' + state + ' #' + j + ' ' + field + ' ' + node[field] + ' / ' + other[field],
        )
      }
    }
  }
  reports.push({ target, state, width, nodes: nodes.length, maxCSSDelta: max })
}

for (const d of miniPrograms) {
  const out = await portable(root, config, d.name, false, false)
  let page
  let info = { windowWidth: 390, windowHeight: height, pixelRatio: 2 }
  runInNewContext(
    await readFile(join(out, 'pages/home/index.js'), 'utf8'),
    {
      console,
      setTimeout,
      clearTimeout,
      Page: (p) => {
        page = p
      },
      [d.api]: { getSystemInfoSync: () => info },
    },
    { timeout: 5000, filename: d.name + '.js' },
  )
  const host = createMiniState()
  const event = (label) => ({ currentTarget: { dataset: { id: host.byLabel(label).id } } })
  page.onLoad.call(host)
  try {
    for (const [i, [state, width, query]] of steps.entries()) {
      if (width !== info.windowWidth) {
        info = { ...info, windowWidth: width }
        page.onResize.call(host, { size: info })
      }
      if (state === 'units') page.tap.call(host, event('Change units'))
      if (query !== host.byLabel('Search runs').text)
        page.input.call(host, { ...event('Search runs'), detail: { value: query } })
      if (state === 'end')
        page.onPageScroll.call(host, { scrollTop: host.snapshot().contentHeight - height })
      compare(d.name, i, host.snapshot().nodes)
    }
    console.log(d.name, 'simulated host passed, largest patch', Math.max(...host.patchBytes))
  } finally {
    page.onUnload.call(host)
  }
}

const development = process.env.NODE_ENV
await buildAssets(root, config, 'web')
if (development === undefined) delete process.env.NODE_ENV
else process.env.NODE_ENV = development
const endpoint = { host: '127.0.0.1', port: 0, strictPort: true }
for (const dev of [false, true]) {
  const options = { ...viteOptions(root, config, 'web'), logLevel: 'error' }
  const server = dev
    ? await (await createServer({ ...options, server: endpoint })).listen()
    : await preview({ ...options, preview: endpoint })
  const address = server.httpServer.address()
  try {
    for (const engine of dev ? [chromium] : [chromium, webkit]) {
      const browser = await engine.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 390, height }, deviceScaleFactor: 2 })
        const errors = []
        page.on('pageerror', (e) => {
          errors.push(e.message)
          console.error(e.message)
        })
        page.setDefaultTimeout(7500)
        await page.goto('http://127.0.0.1:' + address.port)
        const units = page.getByRole('button', { name: 'Change units' })
        const input = page.getByRole('textbox', { name: 'Search runs' })
        await units.waitFor()
        // The synthetic mini host has no desktop scrollbar.
        await page.addStyleTag({
          content: '#root > div {scrollbar-width:none} #root > div::-webkit-scrollbar {display:none}',
        })
        await page.evaluate(() => document.fonts.ready)
        const target = engine.name() + (dev ? '-dev' : '')
        for (const [i, [state, width, query]] of steps.entries()) {
          if (width !== page.viewportSize().width) await page.setViewportSize({ width, height })
          if (state === 'units') await units.click()
          if (query !== (await input.inputValue())) await input.fill(query)
          if (state === 'end')
            await page.locator('#root > div').evaluate((el) => {
              el.scrollTop = el.scrollHeight
            })
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          )
          const nodes = await page.locator('[data-sx-id]').evaluateAll((els) =>
            els.map((el) => ({
              text: el.tagName === 'INPUT' ? el.value : el.textContent,
              placeholder: el.tagName === 'INPUT' ? el.placeholder : undefined,
              x: parseFloat(el.style.left),
              y: parseFloat(el.style.top),
              w: parseFloat(el.style.width),
              h: parseFloat(el.style.height),
            })),
          )
          if (!dev) await page.screenshot({ path: join(outDir, target + '-' + state + '.png') })
          compare(target, i, nodes)
        }
        assert.deepEqual(errors, [])
        console.log(target, 'matched mini-program reference in all states')
      } finally {
        await browser.close()
      }
    }
  } finally {
    await server.close()
  }
}
await writeFile(join(outDir, 'views.json'), JSON.stringify(reports, null, 2) + '\n')
