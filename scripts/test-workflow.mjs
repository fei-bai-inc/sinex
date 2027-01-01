// Same component, viewport, actions and readback contract on every host.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { chromium, webkit, expect } from '@playwright/test'
import { createMiniState } from 'sinex/mini-testing'
import { assertAdapterState } from 'sinex/testing'
import { validate } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'

const size = { type: 'size', width: 390, height: 844, scale: 2 }
const press = (label, until) => ({ type: 'press', label, until })
const edit = (label, text) => ({ type: 'edit', label, text, sequence: 1, until: text })
const back = (until) => ({ type: 'back', until })
const first = [
  { ...size, until: 'Orders' },
  edit('Filter', 'Odd'),
  press('Open 42', 'Order 42'),
  press('Edit', 'Edit order'),
  edit('Draft', '广州 %2F +?#'),
  press('Review', 'Review draft'),
  press('Confirm', 'Confirm submission'),
  back('Review draft'),
  back('Edit order'),
  press('Keep draft', 'Draft saved'),
]
const restored = [{ ...size, until: 'Edit order' }, back('Order 42'), back('Orders')]
const root = resolve('test-results')
await mkdir(root, { recursive: true })
process.env.SINEX_CARGO_TARGET_DIR ??= resolve('packages/cli/native/target')
const work = await mkdtemp(join(root, 'workflow-'))
const entry = resolve('tests/fixtures/Workflow.tsx')
const config = validate({
  name: 'Workflow',
  id: 'dev.sinex.workflow',
  entry,
  nativeScheme: 'sinexwork',
})
const platform = { darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform

async function browserTrace(engine) {
  const js = (
    await build({
      stdin: {
        contents: `import {mount} from 'sinex/web'; import App from './tests/fixtures/Workflow.tsx';mount(document.body, <App/>)`,
        resolveDir: process.cwd(),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      minify: true,
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
    })
  ).outputFiles[0].contents
  const browser = await engine.launch()
  const server = createServer((req, res) => {
    if (req.url === '/app.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(js)
    res
      .writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
      .end('<!doctype html><body style="margin:0;height:100vh"><script src="/app.js"></script></body>')
  })
  const states = []
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const page = await browser.newPage({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(5000)
    for (const steps of [first, restored]) {
      for (const step of steps) {
        if (step.type === 'size') {
          if (!states.length) await page.goto(`http://127.0.0.1:${server.address().port}/`)
          else await page.reload()
        } else if (step.type === 'edit') {
          await page.getByRole('textbox', { name: step.label }).fill(step.text)
        } else if (step.type === 'back') {
          if (step.until === 'Review draft') await page.keyboard.press('Escape')
          else await page.goBack()
        } else await page.getByRole('button', { name: step.label, exact: true }).press('Enter')
        if (step.type === 'edit')
          await expect(page.getByRole('textbox', { name: step.label })).toHaveValue(step.text)
        else await expect(page.getByText(step.until, { exact: true })).toBeVisible()
        if (step.type === 'back' && steps === first) {
          const control = step.until === 'Review draft' ? 'Confirm' : 'Review'
          await expect(page.getByRole('button', { name: control, exact: true })).toBeFocused()
        }
        const nodes = await page.locator('[data-sx-id]').evaluateAll((elements) =>
          elements.map((node) => {
            const input = node.tagName === 'INPUT'
            const box = node.getBoundingClientRect()
            return {
              id: Number(node.dataset.sxId),
              role: input ? 'input' : (node.getAttribute('role') ?? 'text'),
              text: input ? node.value : node.textContent,
              label: node.getAttribute('aria-label') ?? node.textContent,
              ...(input ? { placeholder: node.placeholder } : {}),
              x: box.x,
              y: box.y,
              w: box.width,
              h: box.height,
              disabled: !!node.disabled,
              checked: node.getAttribute('aria-checked') === 'true',
            }
          }),
        )
        const contentHeight = await page
          .locator('body > div')
          .evaluate((element) => element.scrollHeight)
        states.push({ nodes, contentHeight })
        if (step.until === 'Draft saved')
          await page.screenshot({
            path: join(root, 'workflow-' + engine.name() + '.png'),
            scale: 'css',
          })
      }
    }
    assert.deepEqual(errors, [])
    return states
  } finally {
    server.close()
    await browser.close()
  }
}

async function miniTrace() {
  const out = await portable(work, config, 'wechat', false, true)
  const source = await readFile(join(out, 'pages/home/index.js'), 'utf8')
  const disk = new Map()
  const states = []
  for (const steps of [first, restored]) {
    let def
    const wx = {
      getSystemInfoSync: () => ({
        windowWidth: size.width,
        windowHeight: size.height,
        pixelRatio: size.scale,
      }),
      getStorageSync: (key) => disk.get(key),
      setStorageSync: (key, value) => disk.set(key, value),
    }
    runInNewContext(
      source,
      {
        wx,
        Page(page) {
          def = page
        },
        console,
        setTimeout,
        clearTimeout,
      },
      { timeout: 5000 },
    )
    const host = createMiniState()
    let next
    const page = {
      setData(patch, done) {
        host.setData(patch, done)
        next?.()
      },
    }
    try {
      for (const step of steps) {
        const fence = Promise.withResolvers()
        const timeout = setTimeout(() => fence.reject(Error('Missing Page state: ' + step.until)), 5000)
        next = () => {
          const scene = host.snapshot()
          if (scene.nodes.some((n) => n.text === step.until)) fence.resolve(scene)
        }
        try {
          if (step.type === 'size') def.onLoad.call(page)
          else {
            const { id } = host.byLabel(step.label ?? 'Back')
            const event = { currentTarget: { dataset: { id } }, detail: { value: step.text } }
            if (step.type === 'edit') def.input.call(page, event)
            else def.tap.call(page, event)
          }
          states.push(await fence.promise)
        } finally {
          clearTimeout(timeout)
          next = undefined
        }
      }
      assert.ok(host.patchBytes.every((n) => n <= 1024 ** 2))
    } finally {
      def.onUnload.call(page)
    }
  }
  return states
}

const host = await portable(work, config, platform, false, false)
const binary =
  platform === 'macos'
    ? join(host, 'Contents/MacOS/Sinex')
    : join(host, platform === 'windows' ? 'sinex-host.exe' : 'sinex-host')
const bundle = join(work, 'dist', platform, 'app.js')
function native(steps) {
  const stdout = execFileSync(binary, ['--probe-trace', bundle], {
    input: steps.map((s) => JSON.stringify(s)).join('\n') + '\n',
    encoding: 'utf8',
    timeout: 45000,
    maxBuffer: 32 * 1024 ** 2,
  })
  const scenes = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(scenes.length, steps.filter((step) => step.until).length)
  return scenes
}

async function resident() {
  const results = []
  for (const depth of [0, 32])
    for (const count of [100, 1000, 5000, 10000]) {
      const file = join(work, 'resident.jsx')
      await writeFile(
        file,
        `import {resident} from ${JSON.stringify(resolve('tests/fixtures/Resident.jsx'))};export default function App(){return resident(Array.from({length:${count}},(_,i)=>i),new Map(),${depth})}`,
      )
      await portable(
        work,
        { ...config, entry: file, assets: { stamp: resolve('examples/studio/assets/mark.png') } },
        platform,
        false,
        true,
      )
      const [mount, changed] = native([
        { ...size, until: '工单 ' + (count - 1) },
        edit('工单 0', '已编辑'),
      ])
      for (const scene of [mount, changed]) {
        assert.equal(scene.nodes.length, count)
        assert.equal(scene.contentHeight, 36 * count)
        for (const [i, node] of scene.nodes.entries()) {
          const label = '工单 ' + i
          assert.equal(node.id, mount.nodes[i].id)
          assert.equal(node.role, ['input', 'image', 'text', 'text'][i % 4])
          assert.equal(node.label, label)
          assert.equal(node.text, i === 0 && scene === changed ? '已编辑' : i % 4 === 1 ? '' : label)
          assert.deepEqual([node.x, node.y, node.w, node.h], [0, 36 * i, 390, 36])
        }
      }
      results.push({ depth, count, mountUs: mount.us, editUs: changed.us })
    }
  console.table(results)
  return results
}

try {
  const link = 'sinexwork://app/order/42?title=' + encodeURIComponent('杭州 %2F +?&#')
  const warm = 'sinexwork://app/order/43'
  const links = native([
    { type: 'link', url: link },
    { ...size, until: '杭州 %2F +?&#' },
    { type: 'link', url: link },
    { type: 'pause' },
    { type: 'link', url: warm },
    { type: 'resume', until: 'Order 43' },
    back('杭州 %2F +?&#'),
    back('Orders'),
  ])
  assert.deepEqual(
    links.map((s) => s.nodes[0].text),
    ['杭州 %2F +?&#', 'Order 43', '杭州 %2F +?&#', 'Orders'],
  )
  const rust = [...native(first), ...native(restored)]
  const page = await miniTrace()
  const steps = [...first, ...restored]
  assert.equal(page[10].nodes.find((n) => n.label === 'Draft').text, '广州 %2F +?#')
  assert.equal(page.at(-1).nodes.find((n) => n.label === 'Filter').text, 'Odd')
  assert.deepEqual(
    page[6].nodes.map((n) => n.text),
    ['Confirm submission', 'Back'],
  )
  const web = { Chromium: await browserTrace(chromium), WebKit: await browserTrace(webkit) }
  for (const [name, scenes] of [['QuickJS/SX', rust], ...Object.entries(web)]) {
    assert.equal(scenes.length, steps.length)
    for (const [i, step] of steps.entries())
      assertAdapterState(`${name} ${i} ${step.until}`, page[i], scenes[i])
    console.log(
      name,
      steps.length,
      'ordered scenes match the generated WeChat Page including process restore',
    )
  }
  const capacity = await resident()
  await writeFile(
    join(root, 'workflow.json'),
    JSON.stringify({ steps, page, rust, web, links, capacity }, null, 2),
  )
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 3 })
}
