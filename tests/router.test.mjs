import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { bundleFor } from '../packages/cli/dist/portable.js'
import { pageState } from './support/mini.mjs'

test('React Router navigates, decodes params and restores memory history in DOM-free mini hosts', async () => {
  const build = (entry) =>
    bundleFor(
      process.cwd(),
      { entry: resolve(entry) },
      'custom',
    )(`
    import {createMiniPage} from 'sinex/mini'
    Page(createMiniPage(App,host,'custom',undefined,{compact:true,dataFormat:'indexed'}))`)
  const decode = (bytes) => Buffer.from(bytes).toString()
  const source = decode(await build('tests/fixtures/Router.tsx'))
  const minimal = decode(await build('packages/cli/templates/app/App.tsx'))
  assert.ok(!minimal.includes('__core-js_shared__'), 'Unused URL modules must be removed')
  assert.ok(source.includes('__core-js_shared__'))
  for (const nativeUrl of [false, true]) {
    let page
    const seen = []
    const state = pageState()
    const instance = {
      setData(patch) {
        state.setData(patch)
        seen.push(
          state
            .read()
            .map((n) => n.text)
            .join(''),
        )
      },
    }
    const sandbox = {
      Page: (value) => {
        page = value
      },
      host: { getWindowInfo: () => ({ windowWidth: 390, windowHeight: 800, pixelRatio: 3 }) },
      console,
      setTimeout,
      clearTimeout,
      ...(nativeUrl ? { URL, URLSearchParams } : {}),
    }
    runInNewContext(source, sandbox, {
      timeout: 3000,
      contextCodeGeneration: { strings: false, wasm: false },
    })
    page.onLoad.call(instance)
    try {
      for (let i = 0; i < 100 && !seen.includes('Router ready'); i++) await delay(10)
      assert.deepEqual(seen, ['Home', 'Item 42', 'Router ready'])
      assert.equal(sandbox.URL, nativeUrl ? URL : undefined)
      assert.equal(sandbox.URLSearchParams, nativeUrl ? URLSearchParams : undefined)
    } finally {
      page.onUnload.call(instance)
    }
  }
})
