// npm ci --prefix tests/ecosystem installs the optional peers outside the SDK workspace.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium, webkit, expect } from '@playwright/test'

const packages = async (dir) =>
  JSON.parse(await readFile(resolve(dir, 'package-lock.json'), 'utf8')).packages
const workspace = await packages('.')
const peers = await packages('tests/ecosystem')
const matrix = {
  state: ['zustand', 'jotai', 'react-redux', 'mobx-react-lite', 'valtio', '@xstate/react'],
  data: ['@tanstack/react-query', 'swr', 'react-use', 'ahooks', 'usehooks-ts', 'use-immer'],
  forms: [
    'react-hook-form',
    'formik',
    'react-final-form',
    '@tanstack/react-form',
    'react-i18next',
    'react-intl',
  ],
  routing: [
    'react-router',
    'wouter',
    'react-router-dom',
    '@tanstack/react-router',
    'react-location',
    '@react-navigation/native',
  ],
  widgets: [
    '@shopify/restyle',
    'lucide-react',
    '@radix-ui/react-dialog',
    '@headlessui/react',
    'react-window',
    'react-virtualized',
  ],
}
const dom = new Set([...matrix.routing.slice(2), ...matrix.widgets.slice(1)])
const probes = Object.entries(matrix).flatMap(([group, names]) =>
  names.map((name) => {
    const entry = 'node_modules/' + name
    // react-router-dom has its own dependency on the previous major of react-router.
    const version = (name === 'react-router' ? workspace[entry] : (peers[entry] ?? workspace[entry]))
      .version
    return { group, name, version, host: dom.has(name) ? 'dom' : 'portable' }
  }),
)
const bundles = new Map()
for (const host of ['portable', 'dom']) {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      import {start} from './tests/ecosystem/${host}.jsx'
      const name = new URLSearchParams(location.search).get('name')
      Promise.resolve(start(name,document.getElementById('app'))).then(root=>{
        const close = document.getElementById('unmount')
        close.onclick=()=>{root.unmount();close.disabled=true}
        close.disabled=false
      })`,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    mainFields: ['module', 'main'],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.SINEX_TARGET': '"web"' },
    alias: {
      react: resolve('node_modules/react'),
      'react-dom': resolve('node_modules/react-dom'),
      ...(host === 'portable'
        ? { 'react-router': fileURLToPath(import.meta.resolve('react-router')) }
        : {}),
    },
  })
  bundles.set('/' + host + '.js', result.outputFiles[0].contents)
}
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (bundles.has(path))
    return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundles.get(path))
  if (path !== '/portable' && path !== '/dom') return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' }).end(`<!doctype html>
    <main id="app" style="height:420px"></main><button id="unmount" disabled>Unmount</button><script src="${path}.js"></script>`)
})
async function exercise(page, { group, name }, trace) {
  const click = (label) => page.getByRole('button', { name: label, exact: true }).click()
  const see = async (value) => {
    await expect(page.getByText(value, { exact: true })).toBeVisible({ timeout: 3500 })
    trace.push(value)
  }
  if (group === 'routing') {
    await see('/')
    await click('Navigate')
    await see('/orders/42')
    await click('Navigate')
    await see('/')
  } else if (['react-intl', 'react-i18next'].includes(name)) {
    await see('Orders')
    await click('Translate')
    await see('工单')
    await click('Translate')
    await see('Orders')
  } else if (group === 'forms') {
    await see('Draft empty')
    for (const text of ['广州 42', '上海 43']) {
      await page.getByRole('textbox', { name: 'Draft' }).fill(text)
      await see('Draft ' + text)
    }
  } else if (name === 'lucide-react') {
    for (const icon of ['plus', 'minus', 'plus']) {
      const svg = page.locator('button.sx-button svg.lucide-' + icon)
      await expect(svg).toBeVisible()
      if (trace.length < 2) await svg.click()
      trace.push(icon)
    }
  } else if (name === '@radix-ui/react-dialog') {
    await click('Review')
    await see('Order 42')
    await click('Cancel')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await see('Review')
  } else if (name === '@headlessui/react') {
    const toggle = page.getByRole('switch', { name: 'Track order' })
    for (const value of ['false', 'true', 'false']) {
      await expect(toggle).toHaveAttribute('aria-checked', value)
      if (trace.length < 2) await toggle.click()
      trace.push(value)
    }
  } else if (['react-window', 'react-virtualized'].includes(name)) {
    await see('None')
    await click('Order 1')
    await see('Selected 1')
    await page.getByText('Order 1', { exact: true }).hover()
    await page.mouse.wheel(0, 2000)
    await click('Order 51')
    await see('Selected 51')
  } else {
    await see('Orders 0')
    await click('Add')
    await see('Orders 1')
    await click('Add')
    await see('Orders 2')
  }
  await click('Unmount')
  await expect(page.locator('#app')).toBeEmpty()
  await expect(page.locator('#unmount')).toBeDisabled()
  trace.push('unmounted')
}
const results = []
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const probe of probes) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
        page.setDefaultTimeout(4000)
        const row = {
          ...probe,
          engine: engine.name(),
          browser: browser.version(),
          trace: [],
          errors: [],
        }
        const record = (error) => row.errors.push(error.message)
        page.on('pageerror', record)
        try {
          await page.goto(
            `http://127.0.0.1:${server.address().port}/${probe.host}?name=${encodeURIComponent(probe.name)}`,
          )
          await exercise(page, probe, row.trace)
        } catch (error) {
          record(error)
        } finally {
          await page.close()
        }
        results.push(row)
        console.log(
          row.engine,
          row.host,
          row.name,
          row.version,
          row.errors.length ? row.errors.join(' / ') : row.trace.join(' → '),
        )
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
const report = { react: workspace['node_modules/react'].version, results }
// Optionally score with the exact external standard. Leave every other package unknown.
if (process.argv[2]) {
  const { panel, majority, pass, fail } = await import(pathToFileURL(resolve(process.argv[2])))
  const tested = {}
  for (const { group, name } of probes) {
    assert.ok(panel[group].includes(name), name)
    const rows = results.filter((r) => r.name === name)
    assert.deepEqual(
      rows.map((r) => r.engine),
      ['chromium', 'webkit'],
    )
    tested[name] = rows.every((r) => !r.errors.length) ? pass : fail
  }
  report.ecosystem = majority(tested)
  console.table(report.ecosystem.groups)
}
await mkdir('test-results', { recursive: true })
await writeFile('test-results/ecosystem.json', JSON.stringify(report, null, 2) + '\n')
assert.equal(results.filter((r) => r.errors.length).length, 0, 'see test-results/ecosystem.json')
