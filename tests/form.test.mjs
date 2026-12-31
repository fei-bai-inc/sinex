import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { setTimeout as delay } from 'node:timers/promises'
import { createMiniState } from 'sinex/mini-testing'
import { bundleFor } from '../packages/cli/dist/portable.js'

test('React Hook Form accepts host input and submit events, reports errors and resets both fields', async () => {
  const bundle = bundleFor(process.cwd(), { entry: resolve('tests/fixtures/Form.tsx') }, 'custom')
  const js = await bundle(`
    import {createMiniPage} from 'sinex/mini'
    Page(createMiniPage(App,device,'custom',undefined,{compact:true,dataFormat:'indexed',setDataMode:'coalesce'}))
  `)
  const host = createMiniState()
  let page
  runInNewContext(
    Buffer.from(js).toString(),
    {
      Page: (p) => {
        page = p
      },
      device: { getWindowInfo: () => ({ windowWidth: 380, windowHeight: 780, pixelRatio: 2 }) },
      console,
      setTimeout,
      clearTimeout,
    },
    { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
  )
  const target = (label) => ({ currentTarget: { dataset: { id: host.byLabel(label).id } } })
  async function shown(value) {
    for (let i = 0; i < 100; i++) {
      if (host.snapshot().nodes.some((n) => n.text === value)) return
      await delay(10)
    }
    assert.fail('Missing ' + value + ' in ' + JSON.stringify(host.snapshot().nodes.map((n) => n.text)))
  }
  page.onLoad.call(host)
  try {
    page.tap.call(host, target('Save'))
    await shown('Enter a name')
    await shown('Confirm first')
    const field = target('Display name')
    page.input.call(host, { ...field, detail: { value: ' 你好 🌊 ' } })
    await shown(' 你好 🌊 ')
    page.tap.call(host, target('Confirm'))
    page.submit.call(host, field)
    await shown('Saved 你好 🌊')
    assert.equal(host.byLabel('Display name').text, '')
    assert.equal(host.byLabel('Confirm').checked, false)
    assert.ok(!host.snapshot().nodes.some((n) => ['Enter a name', 'Confirm first'].includes(n.text)))
  } finally {
    page.onUnload.call(host)
  }
})
