import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { runInNewContext } from 'node:vm'
import { miniPrograms } from '@sinex/cli'
import { miniRuntime } from 'sinex/mini'
import { validate } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'
import { pageState } from './support/mini.mjs'

const home = 'pages/home/index'
const detail = 'pages/catalog/detail/index'
const about = 'pages/about'
const main = `
import {useState} from 'react'
import {Button,Text,View,usePage,useRuntime} from 'sinex'
export default function App(){
  const {path,query}=usePage()
  const [n,set]=useState(0)
  const runtime=useRuntime()
  return <View>
    <Text>{path+' '+query.from+' '+n}</Text>
    <Button onPress={()=>set(i=>i+1)}>Count</Button>
    <Button onPress={()=>runtime.invoke('page.push',{path:'/pages/catalog/detail/index',query:{from:query.from}})}>Open</Button>
  </View>
}`
const extra = {
  name: 'custom',
  api: 'host',
  directive: 'h',
  markup: 'hxml',
  stylesheet: 'hcss',
  tap: 'onPress',
}
const base = { id: 'dev.test.pages', name: 'Page Test', entry: 'App.tsx', miniPrograms: [extra] }
const read = (path) => readFile(path, 'utf8')
const evaluate = (source, context) =>
  runInNewContext(source, context, {
    timeout: 3000,
    contextCodeGeneration: { strings: false, wasm: false },
  })

for (const platform of [...miniPrograms, extra]) {
  test('shared runtime and independent host pages · ' + platform.name, async (t) => {
    const root = await mkdtemp(resolve('tests/pages-'))
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
    await writeFile(join(root, 'App.tsx'), main)
    await writeFile(
      join(root, 'Detail.tsx'),
      `
import {Text, usePage} from 'sinex'
export default function Detail(){const {path,query}=usePage();return <Text>{'Details '+path+' '+query.id}</Text>}`,
    )
    const config = validate({
      ...base,
      miniPages: [{ path: detail, entry: 'Detail.tsx', config: { title: 'Item' } }],
      mini: {
        [platform.name]: { pages: [{ path: about }], page: { title: 'Client' } },
        [platform.name === 'wechat' ? 'douyin' : 'wechat']: {
          pages: [{ path: 'pages/unrelated', entry: 'MISSING.tsx' }],
        },
      },
    })
    const out = await portable(root, config, platform.name, false, false)
    assert.deepEqual(JSON.parse(await read(join(out, 'app.json'))).pages, [home, detail, about])
    assert.equal(JSON.parse(await read(join(out, detail + '.json'))).title, 'Item')
    assert.equal(JSON.parse(await read(join(out, about + '.json'))).title, 'Client')
    const shared = join(out, 'sinex-pages.js')
    const source = await read(shared)
    assert.match(source, /Details /)
    assert.ok(source.length < 220000)
    assert.match(await read(join(out, 'app.' + platform.stylesheet)), /@font-face/)
    const history = []
    const api = {
      getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }),
      navigateTo({ url, success }) {
        history.push(url)
        success()
      },
    }
    const module = { exports: {} }
    evaluate(source, {
      [platform.api]: api,
      console,
      module,
      exports: module.exports,
      setTimeout,
      clearTimeout,
    })
    async function open(route, query) {
      const file = join(out, route + '.js')
      const shim = await read(file)
      assert.ok(shim.length < 140)
      assert.doesNotMatch(await read(join(out, route + '.' + platform.stylesheet)), /@font-face/)
      let def
      evaluate(shim, {
        require(id) {
          assert.equal(resolve(dirname(file), id), shared)
          return module.exports
        },
        Page(p) {
          def = p
        },
      })
      const page = pageState()
      def.onLoad.call(page, query)
      return {
        text: () => page.read()[0].text,
        tap(label) {
          const id = page.read().find((n) => (n.label ?? n.text) === label).id
          def.tap.call(page, { currentTarget: { dataset: { id } } })
        },
        close() {
          def.onUnload.call(page)
        },
      }
    }
    const query = { from: '广州 & +?#' }
    const a = await open(home, query)
    query.from = 'mutated'
    const b = await open(about, { from: 'separate' })
    const d = await open(detail, { id: '42' })
    a.tap('Count')
    a.tap('Open')
    assert.deepEqual(history, ['/pages/catalog/detail/index?from=' + encodeURIComponent('广州 & +?#')])
    assert.equal(a.text(), '/pages/home/index 广州 & +?# 1')
    assert.equal(d.text(), 'Details /pages/catalog/detail/index 42')
    assert.equal(b.text(), '/pages/about separate 0')
    a.close()
    b.tap('Count')
    assert.equal(b.text(), '/pages/about separate 1')
    b.close()
    d.close()
    const ide = join(out, 'pages/catalog/detail/private.json')
    await writeFile(ide, 'local')
    await portable(root, validate(base), platform.name, false, false)
    assert.equal(await read(ide), 'local')
    for (const old of [
      shared,
      join(out, 'app.' + platform.stylesheet),
      join(out, detail + '.js'),
      join(out, about + '.json'),
    ]) {
      await assert.rejects(read(old), { code: 'ENOENT' })
    }
    assert.match(await read(join(out, home + '.' + platform.stylesheet)), /@font-face/)
  })
}

test('page operations require valid paths, serialize query values and handle SDK errors', async () => {
  const calls = []
  const runtime = miniRuntime(
    {
      redirectTo({ url, success }) {
        calls.push(url)
        success()
      },
      navigateBack({ delta, success, fail }) {
        if (delta === 3) fail({ errMsg: 'not found' })
        else {
          calls.push(delta)
          success()
        }
      },
    },
    'custom',
  )
  assert.equal(runtime.supports('page.push'), false)
  await assert.rejects(runtime.invoke('page.push', { path: '/pages/home/index' }), {
    code: 'UNAVAILABLE',
  })
  for (const path of [
    'relative',
    '//other',
    '/pages/../bad',
    'https://example.org',
    '/bad?x=y',
    '/path#name',
  ]) {
    await assert.rejects(runtime.invoke('page.replace', { path }), { code: 'INVALID' })
  }
  await assert.rejects(runtime.invoke('page.replace', { path: '/pages/p', query: { bad: 5 } }), {
    code: 'INVALID',
  })
  await assert.rejects(runtime.invoke('page.back', { delta: -1 }), { code: 'INVALID' })
  await assert.rejects(runtime.invoke('page.back', { delta: 3 }), { code: 'FAILED' })
  await runtime.invoke('page.replace', { path: '/pages/profile', query: { 'a&b': 'v /?', k: 'x' } })
  await runtime.invoke('page.back', {})
  await runtime.invoke('page.back', { delta: 2 })
  assert.deepEqual(calls, ['/pages/profile?a%26b=v%20%2F%3F&k=x', 1, 2])
  runtime.dispose()
})

test('navigation completed before unload stays successful, unfinished calls are cancelled', async () => {
  let resolve
  const runtime = miniRuntime(
    {
      navigateBack({ success }) {
        success()
      },
      navigateTo({ success }) {
        resolve = success
      },
    },
    'custom',
  )
  const completed = runtime.invoke('page.back', {})
  const pending = runtime.invoke('page.push', { path: '/pages/next' })
  runtime.dispose()
  resolve()
  assert.equal(await completed, null)
  await assert.rejects(pending, { code: 'ABORTED' })
})

test('page output paths are unique and confined to pages/', async (t) => {
  const root = await mkdtemp(resolve('tests/pages-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const path of [
    'pages/../private',
    'pages//index',
    'pages/home/INDEX',
    'pages/x.js',
    'outside',
    'app',
    '/page',
    'pages/a\\b',
    'pages/a?x',
  ]) {
    await assert.rejects(
      portable(root, validate({ ...base, miniPages: [{ path }] }), 'wechat', false, false),
      /Invalid or duplicate mini-program page/,
    )
  }
})
