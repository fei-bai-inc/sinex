import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createMiniState } from 'sinex/mini-testing'
import { miniRuntime } from 'sinex/mini'
import { validate } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'
import { verifyMiniTargets } from '../packages/cli/dist/verify.js'

const home = 'pages/home/index'
const group = 'pages/orders'
const detail = group + '/detail'

test('L2 · WeChat shares one renderer, isolates private code and checks actual package bytes', async (t) => {
  const root = await mkdtemp(resolve('tests/orders-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const base = { name: 'Orders', id: 'dev.sinex.orders', entry: 'Home.jsx' }
  const config = validate({
    ...base,
    miniPages: [{ path: detail, entry: 'Detail.jsx', subpackage: group }],
  })
  await writeFile(
    join(root, 'Home.jsx'),
    `import { Text } from 'sinex'; export default function Home(){ return <Text>Home</Text> }`,
  )
  await writeFile(
    join(root, 'Detail.jsx'),
    `import { Text } from 'sinex'; export default function Detail(){ return <Text>Private order</Text> }`,
  )
  const out = await portable(root, config, 'wechat', false, false)
  const manifest = JSON.parse(await readFile(join(out, 'app.json')))
  assert.deepEqual(manifest.pages, [home])
  assert.deepEqual(manifest.subPackages, [{ root: group, pages: ['detail'] }])
  const wx = { getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }) }
  const modules = new Map(),
    files = new Map()
  let page
  for (const path of await readdir(out, { recursive: true })) {
    if (!path.endsWith('.js')) continue
    const source = await readFile(join(out, path), 'utf8')
    if (!path.startsWith(group + '/')) assert.doesNotMatch(source, /Private order/)
    files.set(join(out, path), source)
  }
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports
    const module = { exports: {} }
    assert.ok(files.has(path), path)
    modules.set(path, module)
    runInNewContext(
      files.get(path),
      {
        module,
        exports: module.exports,
        wx,
        console,
        setTimeout,
        clearTimeout,
        Page(def) {
          page = def
        },
        require(source) {
          return load(resolve(dirname(path), source))
        },
      },
      { timeout: 3000 },
    )
    return module.exports
  }
  for (const [route, text] of [
    [detail, 'Private order'],
    [home, 'Home'],
  ]) {
    const state = createMiniState()
    load(join(out, route + '.js'))
    page.onLoad.call(state)
    assert.equal(state.snapshot().nodes[0].text, text)
    page.onUnload.call(state)
  }
  const chunks = [...modules.keys()].filter((file) => file.includes('sinex-shared'))
  assert.ok(chunks.length > 0)
  const [report] = await verifyMiniTargets(root, config, 'wechat')
  assert.equal(report.bytes, report.packageBytes.main + report.packageBytes[group])
  assert.ok(report.packageBytes[group] > 0)
  assert.deepEqual(report.pages, [home, detail])
  await assert.rejects(
    verifyMiniTargets(
      root,
      { ...config, mini: { wechat: { packageBudgets: { [group]: report.packageBytes[group] - 1 } } } },
      'wechat',
    ),
    /exceeds budget/,
  )
  await assert.rejects(portable(root, config, 'douyin', false, false), /WeChat subpackage/)
  const inferred = validate({ ...base, miniPages: [{ path: detail, entry: 'Detail.jsx' }] })
  const [split] = await verifyMiniTargets(root, inferred, 'wechat')
  assert.deepEqual(Object.keys(split.packageBytes), ['main', group])
  assert.deepEqual(split.pages, [home, detail])
  const [flat] = await verifyMiniTargets(
    root,
    { ...inferred, mini: { wechat: { splitPages: false } } },
    'wechat',
  )
  assert.deepEqual(flat.packageBytes, { main: flat.bytes })
  assert.deepEqual(flat.pages, [home, detail])
  await portable(root, validate(base), 'wechat', false, false)
  for (const old of [...chunks, join(out, detail + '.js'), join(out, group, 'sinex-pages.js')])
    await assert.rejects(readFile(old), { code: 'ENOENT' })
})

test('L2 · cancelled prefetch aborts only its own request and cannot change the Page stack', async () => {
  const requests = [],
    cancelled = []
  const api = {
    loadSubpackage(options) {
      requests.push(options)
      return {
        abort() {
          cancelled.push(options.name)
        },
      }
    },
  }
  const runtime = miniRuntime(api, 'wechat')
  const token = new AbortController()
  await assert.rejects(runtime.invoke('page.prefetch', { root: 'pages/../invalid' }), {
    code: 'INVALID',
  })
  const request = runtime.invoke('page.prefetch', { root: group }, { signal: token.signal })
  const other = runtime.invoke('page.prefetch', { root: 'pages/catalog' })
  token.abort()
  await assert.rejects(request, { code: 'ABORTED' })
  requests[0].success()
  requests[1].success()
  assert.equal(await other, null)
  assert.deepEqual(cancelled, [group])
  runtime.dispose()
})
