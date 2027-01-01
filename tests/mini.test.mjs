import test from 'node:test'
import { strict as assert } from 'node:assert'
import { runInNewContext } from 'node:vm'
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { miniPrograms } from '@sinex/cli'
import { validate } from '../packages/cli/dist/config.js'
import { portable, validateTargets } from '../packages/cli/dist/portable.js'
import { miniAdapter, createMiniPage, miniViewport } from 'sinex/mini'
import { createSurface } from 'sinex/renderer'
import { createElement as h } from 'react'
import { Button, Image, Text, TextInput, View, useViewport } from 'sinex'
import { columns } from 'sinex/mini-schema'
import { pageState } from './support/mini.mjs'

await mkdir('test-results', { recursive: true })
const root = resolve('examples/studio')
const portrait = {
  windowWidth: 390,
  windowHeight: 753,
  screenHeight: 844,
  pixelRatio: 3,
  screenTop: 91,
  safeArea: { bottom: 810 },
}
test('mini viewport uses screen coordinates and does not subtract a tab bar twice', () => {
  const full = { width: 390, height: 753, scale: 3 }
  assert.deepEqual(miniViewport(portrait), { ...full, height: 719, bottomInset: 34 })
  assert.deepEqual(miniViewport({ ...portrait, screenTop: undefined, windowHeight: 741 }), {
    ...full,
    height: 707,
    bottomInset: 34,
  })
  assert.deepEqual(miniViewport({ ...portrait, screenTop: 47 }), full)
  assert.deepEqual(miniViewport({ ...portrait, screenTop: 67 }), {
    ...full,
    height: 743,
    bottomInset: 10,
  })
  assert.deepEqual(miniViewport(portrait, undefined, false), full)
  assert.deepEqual(miniViewport(portrait, { windowWidth: 844, windowHeight: 320 }), {
    width: 844,
    height: 320,
    scale: 3,
  })
  for (const bottom of [0, -1, Number.NaN, 10000, 1, 844])
    assert.deepEqual(miniViewport({ ...portrait, safeArea: { bottom } }), full)
  assert.deepEqual(miniViewport({ ...portrait, safeArea: undefined }), full)
})

for (const dataFormat of ['plain', 'indexed', 'rows']) {
  test('safe strip and scroll extent update in one patch with ' + dataFormat + ' data', () => {
    let info = portrait
    function Screen() {
      const { height } = useViewport()
      return h(View, { style: { background: '#123456', minHeight: height } }, h(Button, {}, 'Okay'))
    }
    const def = createMiniPage(Screen, { getWindowInfo: () => info }, 'wechat', undefined, {
      safeBottom: true,
      dataFormat,
      setDataMode: 'coalesce',
    })
    const state = pageState()
    const patches = []
    const host = {
      setData(patch, done) {
        patches.push(patch)
        state.setData(patch)
        done()
      },
    }
    def.onLoad.call(host)
    assert.equal(state.data.height, 753)
    assert.equal(state.data.safeBar, 34)
    assert.equal(state.data.safePage, 'min-height:100vh;background-color:#123456;')
    assert.match(state.read()[0].css, /height:719px/)
    // Same usable area, only the native gesture strip changed.
    info = { ...portrait, windowHeight: 719 }
    def.onResize.call(host, {})
    assert.equal(patches.length, 2)
    assert.deepEqual(patches[1], { height: 719, safeBar: 0, safePage: '' })
    info = portrait
    def.onResize.call(host, {})
    assert.equal(patches.length, 3)
    assert.equal(patches[2].safeBar, patches[0].safeBar)
    def.onUnload.call(host)
  })
}
const extra = {
  name: 'custom',
  api: 'host',
  directive: 's',
  tap: 'onPress',
  markup: 'sxml',
  stylesheet: 'scss',
}
const c = validate({ id: 'dev.sinex.qa', name: 'Demo', miniPrograms: [extra] })
for (const target of [...miniPrograms, extra])
  test('standalone mini-program ' + target.name, async (t) => {
    const tmp = await mkdtemp(resolve('test-results', 'mini-'))
    t.after(() => rm(tmp, { recursive: true, force: true }))
    const plain = target === extra
    const out = await portable(
      tmp,
      { ...c, entry: join(root, 'src/App.tsx'), mini: { custom: { dataFormat: 'plain' } } },
      target.name,
      false,
      false,
    )
    const page = join(out, 'pages/home/index')
    const view = await readFile(page + '.' + target.markup, 'utf8')
    const prefix = target.directive + (target.separator ?? ':')
    assert.ok(
      view.includes(prefix + 'for="' + (target.loop === 'in' ? 'item in order' : '{{order}}') + '"'),
    )
    assert.equal(view.includes(prefix + 'key="*this"'), target.keyed !== false)
    assert.ok(view.includes(prefix + 'if='))
    assert.ok(view.includes(prefix + 'if="{{safeBar}}"'))
    assert.ok(view.includes(target.tap + '="tap"'))
    assert.equal(view.includes('styles[nodes[item]['), !plain)
    assert.equal(view.includes('nodes[item].css'), plain)
    assert.match(await readFile(page + '.' + target.stylesheet, 'utf8'), /\.sx\s*\{position:absolute/)
    const code = await readFile(page + '.js', 'utf8')
    let def
    const api = { getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }) }
    runInNewContext(
      code,
      {
        Page: (p) => {
          def = p
        },
        [target.api]: api,
        console,
        setTimeout,
        clearTimeout,
      },
      { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
    )
    const patches = []
    const state = pageState()
    const instance = {
      setData: (patch) => {
        patches.push(patch)
        state.setData(patch)
      },
    }
    def.onLoad.call(instance)
    const { height } = patches.at(-1)
    const nodes = state.read()
    assert.equal(height, 844)
    const button = nodes.find((n) => n.label === 'Increment')
    assert.ok(button.css.includes('left:46px'))
    def.tap.call(instance, { currentTarget: { dataset: { id: button.id } } })
    const update = patches.at(-1)
    assert.equal(update.nodes, undefined)
    assert.equal(Object.keys(update).length, 1)
    assert.ok(Object.keys(update)[0].endsWith(plain ? '.text' : '[' + columns.text + ']'))
    assert.deepEqual(Object.values(update), ['1'])
    assert.ok(state.read().some((n) => n.text === '1'))
    assert.ok(Buffer.byteLength(JSON.stringify(update)) < 32)
    def.onResize.call(instance, { size: { windowWidth: 900, windowHeight: 700 } })
    assert.equal(patches.at(-1).height, 700)
    assert.ok(state.read().every((n) => n.css.includes('top:')))
    def.onUnload.call(instance)
    const n = patches.length
    def.tap.call(instance, { currentTarget: { dataset: { id: button.id } } })
    assert.equal(patches.length, n)
  })
test('rows bind dense paint order across edits, reorders, inserts and removals', () => {
  const state = pageState()
  const patches = []
  const events = []
  const host = {
    setData(patch) {
      patches.push(patch)
      state.setData(patch)
    },
  }
  const surface = createSurface(
    miniAdapter(host, 'wechat', undefined, { compact: true, dataFormat: 'rows' }),
    { width: 390, height: 760, scale: 2 },
  )
  function render(order, text = 'hello') {
    const children = {
      image: h(Image, { key: 'logo', source: 'mark', fit: 'cover', label: 'Logo' }),
      input: h(TextInput, {
        key: 'name',
        label: 'Name',
        placeholder: '名字',
        value: '',
        onChangeText: (v) => events.push(v),
      }),
      text: h(Text, { key: 'copy' }, text),
      button: h(Text, { key: 'press', onPress: () => events.push('pressed') }, 'Press'),
    }
    surface.render(
      h(
        View,
        {},
        order.map((role) => children[role]),
      ),
    )
    assert.deepEqual(
      state.data.nodes.map((n) => n.role),
      order,
    )
    assert.deepEqual(
      state.data.order,
      order.map((_, i) => i),
    )
  }
  render(['image', 'text', 'input', 'button'])
  const [icon, copy, field, action] = state.data.nodes
  assert.deepEqual(
    [icon.source, icon.mode, field.placeholder, copy.label],
    ['/sinex-assets/mark.png', 'aspectFill', '名字', null],
  )
  render(['image', 'text', 'input', 'button'], 'updated')
  assert.deepEqual(patches.at(-1), { 'nodes[1].text': 'updated' })
  render(['button', 'input', 'text', 'image'])
  assert.deepEqual(
    state.data.nodes.map((n) => n.id),
    [action.id, field.id, copy.id, icon.id],
  )
  surface.press(action.id)
  surface.edit(field.id, '中文', 1)
  assert.deepEqual(events, ['pressed', '中文'])
  render(['button', 'text', 'image'])
  render(['input', 'button', 'text', 'image'])
  render(['input', 'button', 'text', 'image'], 'moved')
  assert.deepEqual(patches.at(-1), { 'nodes[2].text': 'moved' })
  render([])
  surface.unmount()
})

test('an independent adapter consumes frames without modifying the renderer', () => {
  const updates = []
  const root = createSurface(miniAdapter({ setData: (p) => updates.push(p) }, 'foo'), {
    width: 400,
    height: 800,
    scale: 2,
  })
  root.render(h(Button, { label: 'go' }, 'Action'))
  assert.equal(updates[0].nodes[0].role, 'button')
  root.unmount()
})
test('configuration rejects path traversal and collisions, plugin emits its own files', async (t) => {
  for (const id of ['bad', 'data/../../bad', 'a.b\n'])
    assert.throws(() => validate({ id, name: 'App' }))
  for (const name of ['../path', 'web', 'ios', 'wechat'])
    assert.throws(() => validateTargets({ ...c, plugins: [{ name }] }))
  for (const override of [
    { tap: 'bad"' },
    { projectFile: '../outside.json' },
    { projectFile: 'app.json' },
    { separator: ' ' },
    { markup: 'js' },
    { stylesheet: 'sxml' },
    { api: '1bad' },
  ]) {
    assert.throws(() => validateTargets({ ...c, miniPrograms: [{ ...extra, ...override }] }))
  }
  assert.throws(() => validateTargets({ ...c, mini: { typo: {} } }))
  const tmp = await mkdtemp(resolve('test-results', 'plugin-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const config = {
    ...c,
    plugins: [{ name: 'kiosk', build: ({ outDir, id }) => writeFile(join(outDir, 'info'), id) }],
  }
  const dir = await portable(tmp, config, 'kiosk', false, false)
  assert.equal(await readFile(join(dir, 'info'), 'utf8'), c.id)
})

test('native host metadata is project-scoped and cannot override the generated page', async (t) => {
  const tmp = await mkdtemp(resolve('test-results', 'metadata-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const settings = {
    project: { appid: 'test-client' },
    app: { pages: ['bad'], debug: true },
    window: { backgroundColor: '#efefff' },
    page: { enablePullDownRefresh: false },
  }
  for (const [target, config] of [
    ['wechat', 'project.config.json'],
    ['baidu', 'project.swan.json'],
    ['alipay', 'mini.project.json'],
  ]) {
    const out = await portable(
      tmp,
      { ...c, entry: join(root, 'src/App.tsx'), mini: { [target]: settings } },
      target,
      false,
      false,
    )
    const read = async (file) => JSON.parse(await readFile(join(out, file), 'utf8'))
    const app = await read('app.json')
    const project = await read(config)
    assert.equal(project.appid, 'test-client')
    if (target === 'wechat') assert.equal(project.miniprogramRoot, './')
    assert.deepEqual(app.pages, ['pages/home/index'])
    assert.equal(app.window.backgroundColor, '#efefff')
    assert.equal(app.window[target === 'alipay' ? 'defaultTitle' : 'navigationBarTitleText'], 'Demo')
    assert.deepEqual(await read('pages/home/index.json'), settings.page)
  }
  assert.equal(miniPrograms.find((p) => p.name === 'wechat').project.appid, 'touristappid')
})

test('reuses mini-program slots and sends only new rows plus order on window changes', async () => {
  const { WindowList, Text } = await import('sinex')
  const frames = []
  const surface = createSurface(miniAdapter({ setData: (p) => frames.push(p) }, 'wechat'), {
    width: 390,
    height: 844,
    scale: 3,
  })
  surface.render(
    h(WindowList, {
      count: 100000,
      rowHeight: 48,
      overscan: 12,
      renderRow: (i) => h(Text, {}, 'Item ' + i),
    }),
  )
  const nodes = frames[0].nodes.slice()
  let highWater = 0
  for (let step = 1; step <= 200; step++) {
    surface.scroll(step * 576)
    const patch = frames.at(-1)
    assert.equal(patch.nodes, undefined, 'full payload on window change')
    assert.equal(patch.order.length, 54)
    assert.equal(Object.keys(patch).length, 13)
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'order') continue
      const slot = Number(key.match(/nodes\[(\d+)\]/)[1])
      highWater = Math.max(highWater, slot)
      nodes[slot] = value
    }
    const texts = patch.order.map((slot) => nodes[slot].text)
    assert.deepEqual(
      texts,
      Array.from({ length: 54 }, (_, i) => 'Item ' + (i + (step - 1) * 12)),
    )
    assert.ok(
      Buffer.byteLength(JSON.stringify(patch)) < Buffer.byteLength(JSON.stringify(frames[0])) * 0.4,
    )
  }
  assert.equal(highWater, 53)
  surface.unmount()
})

test('mini preferences support positional and options APIs including empty strings', async () => {
  const { miniRuntime } = await import('sinex/mini')
  for (const platform of [...miniPrograms.map((d) => d.name), 'custom']) {
    const values = new Map()
    const api =
      platform === 'alipay' || platform === 'custom'
        ? {
            getStorageSync: ({ key }) => ({ data: values.get(key) }),
            setStorageSync: ({ key, data }) => values.set(key, data),
            removeStorageSync: ({ key }) => values.delete(key),
          }
        : {
            getStorageSync: (key) => values.get(key) ?? '',
            setStorageSync: (key, data) => values.set(key, data),
            removeStorageSync: (key) => values.delete(key),
          }
    const runtime = miniRuntime(api, platform, platform === 'custom' ? 'options' : undefined)
    const key = 'home.language'
    for (const value of ['中文', '']) {
      await runtime.invoke('storage.set', { key, value })
      assert.equal(await runtime.invoke('storage.get', { key }), value)
    }
    await runtime.invoke('storage.remove', { key })
    assert.equal(await runtime.invoke('storage.get', { key }), null)
  }
})

test('indexed input admits exactly 1 MiB of escaped JSON and recovers after one byte over', () => {
  const limit = 1024 ** 2
  const errors = []
  let patch
  const host = {
    setData(value) {
      patch = value
      assert.ok(Buffer.byteLength(JSON.stringify(value)) <= limit)
    },
  }
  const adapter = miniAdapter(host, 'wechat', undefined, {
    compact: true,
    dataFormat: 'indexed',
    onDeliveryError: (error) => errors.push(error),
  })
  const root = createSurface(adapter, { width: 390, height: 844, scale: 2 })
  const render = (placeholder) => root.render(h(TextInput, { label: 'Code', value: '', placeholder }))
  render('start')
  const mixed = '订单"\\\ud800x\ud840\udc00'
  render(mixed)
  const path = `nodes[0][${columns.extra}]`
  assert.deepEqual(patch, { [path]: mixed })
  const exact = mixed + 'a'.repeat(limit - Buffer.byteLength(JSON.stringify(patch)))
  render(exact)
  assert.equal(patch[path], exact)
  assert.deepEqual(errors, [])
  render(exact + 'b')
  assert.equal(errors.length, 1)
  assert.ok(errors[0] instanceof RangeError)
  assert.equal(patch.nodes[0][columns.text], 'Page update exceeds 1 MiB')
  render('recovered')
  assert.equal(patch.nodes[patch.order[0]][columns.extra], 'recovered')
  root.unmount()
})

test('indexed mini patches preserve CSS under recycling and bound storage with unique item styles', async () => {
  const { WindowList, Text, View } = await import('sinex')
  const plain = pageState(),
    indexed = pageState()
  const hosts = [
    miniAdapter(plain, 'regular', undefined, { compact: true }),
    miniAdapter(indexed, 'indexed', undefined, { compact: true, dataFormat: 'indexed' }),
  ]
  function fields(nodes) {
    return nodes.map(({ id, text, role, label, checked, disabled, css }) => ({
      id,
      text,
      role,
      label,
      checked,
      disabled,
      css: css.split(';').sort().join(';'),
    }))
  }
  let peak = 0,
    commits = 0
  const surface = createSurface(
    {
      platform: 'test',
      commit(frame) {
        for (const host of hosts) host.commit(frame)
        commits++
        const nodes = plain.read()
        peak = Math.max(peak, nodes.length)
        assert.deepEqual(fields(indexed.read()), fields(nodes))
        assert.ok(indexed.data.styles.length <= peak, 'unbounded style slots')
      },
    },
    { width: 390, height: 640, scale: 2 },
  )
  const render = (theme, rows) =>
    surface.render(
      h(
        View,
        {},
        h(WindowList, {
          count: rows,
          rowHeight: 45.5,
          blockSize: 5,
          renderRow: (i) =>
            h(
              Text,
              {
                style: {
                  color: '#' + (i + theme).toString(16).padStart(6, '0'),
                  weight: i % 3 === 0 ? 'regular' : 'bold',
                  background: '#ffffff',
                },
              },
              'Row ' + i,
            ),
        }),
      ),
    )
  render(0, 100000)
  for (let i = 1; i < 150; i++) {
    if (i % 29 === 0) surface.resize({ width: 390 + i, height: 460 + i, scale: 3 })
    if (i % 50 === 0) render(i * 30000, 100000)
    surface.scroll((i % 17 === 0 ? 4000000 : i * 228) + 0.25)
  }
  surface.scroll(0)
  render(0, 3)
  surface.unmount()
  assert.ok(commits > 150)
  assert.ok(peak < 40)
})
