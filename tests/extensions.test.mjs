import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createElement as h } from 'react'
import { Text, useRuntime, createRuntime } from 'sinex'
import { createMiniPage } from 'sinex/mini'
import { pageState } from './support/mini.mjs'
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { validate } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'
import { setTimeout as delay } from 'node:timers/promises'

const info = { windowWidth: 380, windowHeight: 720, pixelRatio: 2 }
const device = { getSystemInfoSync: () => info, getStorageSync: () => JSON.stringify('stored') }
const disabled = {
  platform: 'sample',
  supports: () => false,
  send: async () => {
    throw Error('unexpected transport')
  },
}

test('per-surface handlers share cancellation, request ids and input validation with the platform', async () => {
  const log = []
  const runtime = createRuntime(
    {
      ...disabled,
      supports: (m) => m === 'storage.get',
      send: async (req) => {
        log.push(req.id)
        return 'base'
      },
    },
    {
      greet: ({ name }, { id, platform }) => {
        log.push(id)
        return platform + ' ' + name
      },
      'storage.set': () => null,
      'storage.remove': () => new Promise(() => {}),
    },
  )
  assert.equal(runtime.supports('greet'), true)
  assert.equal(runtime.supports('constructor'), false)
  assert.equal(await runtime.invoke('greet', { name: 'Ana' }), 'sample Ana')
  assert.equal(await runtime.invoke('storage.get', { key: 'pref' }), 'base')
  assert.deepEqual(log, [1, 2])
  await assert.rejects(runtime.invoke('storage.set', { key: 'bad key', value: 'x' }), {
    code: 'INVALID',
  })
  await assert.rejects(runtime.invoke('storage.remove', { key: 'ok' }, { timeout: 4 }), {
    code: 'TIMEOUT',
  })
  runtime.dispose()
  assert.equal(runtime.supports('storage.get'), false)
  await assert.rejects(runtime.invoke('greet', { name: 'Ana' }), { code: 'ABORTED' })
})

test('mini extensions are isolated per page, forward events and cancel pending calls on unload', async () => {
  const log = []
  const runtimes = []
  function App() {
    const runtime = useRuntime()
    runtimes.push(runtime)
    return h(Text, {}, runtime.platform)
  }
  const def = createMiniPage(App, device, 'x', undefined, {
    extension({ api, page, platform, query }) {
      assert.equal(api, device)
      assert.equal(platform, 'x')
      assert.ok(page.setData)
      const name = query.name
      return {
        methods: {
          'demo.echo': ({ text }) => name + text,
          'demo.wait': (_, ctx) =>
            new Promise(() => ctx.signal.addEventListener('abort', () => log.push(name + ' cancel'))),
        },
        onShow() {
          log.push(name + ' show')
        },
        onHide() {
          log.push(name + ' hide')
        },
        dispose() {
          log.push(name + ' dispose')
        },
      }
    },
  })
  const a = pageState(),
    b = pageState()
  def.onLoad.call(a, { name: 'A' })
  def.onShow.call(a)
  def.onLoad.call(b, { name: 'B' })
  def.onShow.call(b)
  def.onHide.call(a)
  assert.equal(await runtimes[0].invoke('demo.echo', { text: '1' }), 'A1')
  assert.equal(await runtimes[1].invoke('storage.get', { key: 'name' }), 'stored')
  const request = runtimes[0].invoke('demo.wait', {})
  def.onUnload.call(a)
  def.onUnload.call(a)
  def.onShow.call(a)
  await assert.rejects(request, { code: 'ABORTED' })
  assert.equal(await runtimes[1].invoke('demo.echo', { text: '2' }), 'B2')
  def.onUnload.call(b)
  assert.deepEqual(log, ['A show', 'B show', 'A hide', 'A cancel', 'A dispose', 'B dispose'])
  const shared = createRuntime(disabled, { 'demo.echo': () => true })
  const hosted = createMiniPage(App, device, 'x', shared)
  hosted.onLoad.call(a)
  hosted.onUnload.call(a)
  assert.equal(await shared.invoke('demo.echo', {}), true)
  shared.dispose()
})

test('CLI bundles an extension only for its declared mini target and watches dependencies', async (t) => {
  await mkdir('test-results', { recursive: true })
  const root = await mkdtemp(resolve('test-results', 'mini-extend-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const events = []
  await writeFile(
    join(root, 'App.tsx'),
    `
  import {useEffect,useState} from 'react'
  import {Text,useRuntime} from 'sinex'
  export default function Client(){
    const runtime=useRuntime()
    const [value,set]=useState('base')
    useEffect(()=>{if(runtime.supports('vendor.badge'))runtime.invoke('vendor.badge',{name:'Ada'}).then(set)},[runtime])
    return <Text>{value}</Text>
  }`,
  )
  await writeFile(join(root, 'badge.ts'), "export const icon='version-abc-'")
  await writeFile(
    join(root, 'host.ts'),
    `
  import {icon} from './badge'
  export default ({api,query})=>({
    methods:{'vendor.badge':({name})=>icon+query.scope+'-'+name},
    onShow:()=>api.testLog('show'),dispose:()=>api.testLog('dispose')
  })`,
  )
  const config = validate({
    id: 'dev.sinex.extension',
    name: 'App',
    entry: 'App.tsx',
    mini: { wechat: { extension: 'host.ts' } },
  })
  for (const [target, key] of [
    ['wechat', 'wx'],
    ['douyin', 'tt'],
  ]) {
    const files = []
    const dest = join(root, target)
    await portable(root, config, target, false, false, { out: dest, watch: (file) => files.push(file) })
    const js = await readFile(join(dest, 'pages/home/index.js'), 'utf8')
    assert.equal(js.includes('version-abc-'), target === 'wechat')
    for (const dependency of ['badge.ts', 'host.ts'])
      assert.equal(files.includes(join(root, dependency)), target === 'wechat')
    let def
    runInNewContext(
      js,
      {
        Page: (p) => (def = p),
        [key]: { ...device, testLog: (s) => events.push(s) },
        setTimeout,
        clearTimeout,
        console,
      },
      { timeout: 2000 },
    )
    const page = pageState()
    try {
      def.onLoad.call(page, { scope: 'team' })
      def.onShow.call(page)
      const expected = target === 'wechat' ? 'version-abc-team-Ada' : 'base'
      for (let i = 0; i < 100 && page.read()[0].text !== expected; i++) await delay(10)
      assert.equal(page.read()[0].text, expected)
    } finally {
      def.onUnload.call(page)
    }
  }
  assert.deepEqual(events, ['show', 'dispose'])
})
