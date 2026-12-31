import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import {
  SinexProvider,
  Button,
  TextField,
  Switch,
  Stack,
  useAppState,
  useMedia,
  useRuntime,
  windowRange,
  VirtualList,
} from 'sinex/dom'
import { createNavigation } from 'sinex/navigation'
import { createRuntime, SinexError } from 'sinex/runtime'

test('DOM components SSR without browser globals, with accessible input names and validation', () => {
  function Sample() {
    return h(
      Stack,
      { direction: 'row' },
      h(Button, { loading: true }, useRuntime().platform),
      h(Switch, { label: 'Enable', defaultChecked: true }),
      h(TextField, { label: 'Name', error: 'Required' }),
      h('span', {}, String(useAppState().online && useMedia('(min-width:600px)', true))),
    )
  }
  const html = renderToString(h(SinexProvider, { tokens: { radius: '4px' } }, h(Sample)))
  assert.match(html, /--sx-radius:4px/)
  assert.match(html, /aria-busy="true"/)
  assert.match(html, /role="switch"/)
  assert.match(html, /aria-invalid="true"/)
  assert.match(html, /aria-describedby=".+?-error"/)
  assert.match(html, />true</)
})
test('list geometry clamps offsets, handles a shrinking collection, rejects invalid dimensions', () => {
  assert.deepEqual(windowRange(0, 48, 480, -1), { start: 0, end: 0 })
  assert.deepEqual(windowRange(12, 48, 480, 500), { start: 0, end: 12 })
  assert.deepEqual(windowRange(100000, 48, 480, 4800000), { start: 99986, end: 100000 })
  assert.throws(() => windowRange(1, 0, 100, 0), RangeError)
  const html = renderToString(
    h(VirtualList, { count: 100000, height: 480, rowHeight: 48, renderRow: (i) => i }),
  )
  assert.equal(html.match(/role="listitem"/g).length, 14)
})
test('memory navigation isolates roots and validates local paths', () => {
  const nav = createNavigation({ mode: 'memory', initial: '/start' })
  let count = 0
  const stop = nav.subscribe(() => count++)
  nav.push('/next?x=1')
  nav.replace('/third')
  nav.back()
  nav.back()
  assert.equal(nav.getSnapshot(), '/start')
  assert.equal(count, 3)
  stop()
  nav.push('/ok')
  assert.equal(count, 3)
  for (const path of ['//other', 'https://site', '/#abc', '/x\\foo'])
    assert.throws(() => nav.push(path))
})
test('capability contract validates requests and handles cancellation and timeouts', async () => {
  const calls = []
  const runtime = createRuntime({
    platform: 'web',
    supports: (m) => m !== 'share.text',
    send: async (request) => {
      calls.push(request)
      return 'OK'
    },
  })
  assert.equal(await runtime.invoke('storage.get', { key: 'user.settings' }), 'OK')
  assert.equal(calls.length, 1)
  await assert.rejects(runtime.invoke('storage.get', { key: 'bad/key' }), { code: 'INVALID' })
  await assert.rejects(runtime.invoke('share.text', { text: 'x' }), { code: 'UNAVAILABLE' })
  assert.equal(calls.length, 1)
  const controller = new AbortController()
  const pending = createRuntime({
    platform: 'web',
    supports: () => true,
    send: () => new Promise(() => {}),
  })
  const job = pending.invoke('haptics.tap', {}, { signal: controller.signal })
  controller.abort()
  await assert.rejects(job, { code: 'ABORTED' })
  await assert.rejects(pending.invoke('haptics.tap', {}, { timeout: 5 }), { code: 'TIMEOUT' })
  await assert.rejects(createRuntime().invoke('storage.get', { key: 'a' }), SinexError)
})
