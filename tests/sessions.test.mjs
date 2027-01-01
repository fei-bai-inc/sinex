import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createElement as h, useState } from 'react'
import { Button, TextInput, View, createPager, createOutbox, createMeasuredRows } from 'sinex'
import { createRouteStack, RouteStack } from 'sinex/navigation'
import { render } from 'sinex/testing'
import { miniRuntime, createMiniPage } from 'sinex/mini'
import { createMiniState } from 'sinex/mini-testing'

function stack(options) {
  return createRouteStack({
    scope: 'account.v1',
    initial: '',
    origin: 'orders://app',
    accept: (path, state) => typeof state === 'string' && !path.startsWith('/private'),
    resolve: (path, query) => (/^\/order\/[1-9]\d*$/.test(path) ? query.title : undefined),
    ...options,
  })
}

test('N1 N2 · guard duplicate events, distinct instances, rejected pushes and stale continuations', () => {
  const results = []
  let dirty = false
  const nav = stack({ beforeBack: () => !dirty })
  const main = nav.current().key
  const url = 'orders://app/order/42?title=' + encodeURIComponent('杭州 %2F +?&#')
  for (const invalid of [
    url + '&title=b',
    url + '%',
    url.replace('42', 'x'),
    url.replace('app', 'app.evil'),
    url.replace('/42', '/..'),
  ]) {
    assert.equal(nav.link(invalid), false)
    assert.equal(nav.current().key, main)
  }
  const signal = nav.signal
  assert.equal(nav.link(url), true)
  assert.equal(signal.aborted, true)
  const first = nav.current()
  assert.equal(first.state, '杭州 %2F +?&#')
  assert.equal(nav.link(url), false)
  assert.equal(nav.open(main, first.path, 'double tap'), false)
  assert.equal(nav.open(first.key, first.path, 'second', { onResult: (r) => results.push(r) }), true)
  const second = nav.current().key
  assert.notEqual(second, first.key)
  assert.equal(
    nav.open(second, '/edit', 'third', { replace: true, onResult: (r) => results.push(r) }),
    true,
  )
  assert.equal(nav.open(nav.current().key, '/private', ''), false)
  const editor = nav.current()
  assert.equal(nav.update(second, 'late'), false)
  assert.equal(nav.back(second, 'late'), false)
  dirty = true
  assert.equal(nav.back(), false)
  dirty = false
  assert.equal(nav.back(editor.key, 'accepted'), true)
  assert.equal(nav.back(editor.key, 'duplicate'), false)
  assert.equal(nav.current(), first)
  assert.deepEqual(results, ['accepted'])
  assert.equal(nav.back(), true)
  assert.equal(nav.back(), false)
  assert.equal(nav.current().key, main)
  nav.dispose()
  assert.equal(nav.signal.aborted, true)
  assert.equal(nav.link(url), false)
})

test('S1 S2 S3 · keep-alive and eviction isolate local state and disable hidden controls', () => {
  for (const keepAlive of [true, false]) {
    const nav = stack()
    let hits = 0
    function Screen({ entry }) {
      const [draft, change] = useState(entry.state)
      return h(
        View,
        null,
        h(TextInput, { label: 'Draft', value: draft, onChangeText: change }),
        h(
          Button,
          {
            onPress() {
              hits++
              nav.open(entry.key, '/dialog', 'new', { modal: true })
            },
          },
          'Open',
        ),
      )
    }
    const root = render(h(RouteStack, { stack: nav, keepAlive }, (entry) => h(Screen, { entry })))
    const item = root.byLabel('Draft').id
    const control = root.byLabel('Open').id
    assert.equal(root.edit(item, 'local'), 'local')
    assert.equal(root.press(control), true)
    assert.equal(root.press(control), false)
    assert.equal(root.edit(item, 'stale'), undefined)
    assert.equal(root.display.size, 2)
    assert.equal(root.byLabel('Draft').text, 'new')
    assert.equal(hits, 1)
    nav.back()
    root.resize({ width: 844, height: 390, scale: 2 })
    assert.equal(root.byLabel('Draft').text, keepAlive ? 'local' : '')
    assert.equal(root.byLabel('Draft').id === item, keepAlive)
    root.unmount()
    nav.dispose()
  }
})

test('S3 · reject corrupt, cross-account or no-longer-authorized route checkpoints atomically', () => {
  const nav = stack()
  nav.open(1, '/order/42', 'A')
  nav.open(2, '/edit', 'draft')
  const checkpoint = nav.checkpoint()
  const restored = stack({ checkpoint })
  assert.deepEqual(restored.getSnapshot(), nav.getSnapshot())
  restored.back()
  restored.open(2, '/edit', 'new')
  assert.equal(restored.current().key, 4)
  for (const saved of [
    checkpoint.slice(1),
    checkpoint.replace('account.v1', 'account.v2'),
    checkpoint.replace('/edit', '/private'),
    checkpoint.replace('"key":3', '"key":1'),
    checkpoint.replace('/edit', '//unsafe'),
  ]) {
    assert.deepEqual(stack({ checkpoint: saved }).getSnapshot(), [
      { key: 1, path: '/', state: '', modal: false },
    ])
  }
})

test('S3 · write survives lost HTTP acknowledgement and concurrent resume without a duplicate order', async (t) => {
  const records = new Map(),
    disk = new Map()
  let requests = 0
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    if (!records.has(req.url)) records.set(req.url, body)
    if (++requests === 1) return res.destroy()
    res.end(records.get(req.url))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  function session() {
    const runtime = miniRuntime(
      {
        getStorageSync: (key) => disk.get(key),
        setStorageSync: (key, value) => disk.set(key, value),
      },
      'wechat',
    )
    const outbox = createOutbox(runtime, 'writes', async (id, body) => {
      assert.ok(disk.has('sinex:writes'))
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${id}`, {
        method: 'PUT',
        body,
      })
      assert.equal(await response.text(), body)
    })
    return { runtime, outbox }
  }
  const a = session()
  await assert.rejects(a.outbox.submit('42', 'order'), /fetch failed/)
  await assert.rejects(a.outbox.submit('43', 'other'), /pending/)
  a.runtime.dispose()
  const b = session()
  await Promise.all([b.outbox.resume(), b.outbox.resume(), b.outbox.submit('42', 'order')])
  await assert.rejects(b.outbox.submit('42', 'conflict'), /Conflicting/)
  assert.equal(requests, 2)
  assert.deepEqual([...records], [['/42', 'order']])
  b.runtime.dispose()
})

test('N1 S3 · reject a second Page transition until success, refusal or abort and ignore late input', async () => {
  const calls = []
  const api = {
    getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }),
    navigateTo: (x) => calls.push(x),
  }
  const runtime = miniRuntime(api, 'wechat')
  const controller = new AbortController()
  const first = runtime.invoke('page.push', { path: '/pages/detail' }, { signal: controller.signal })
  await assert.rejects(runtime.invoke('page.push', { path: '/pages/detail' }), { code: 'BUSY' })
  assert.equal(calls.length, 1)
  controller.abort()
  await assert.rejects(first, { code: 'ABORTED' })
  const second = runtime.invoke('page.push', { path: '/pages/detail' })
  calls[0].success()
  await assert.rejects(runtime.invoke('page.push', { path: '/pages/detail' }), { code: 'BUSY' })
  calls[1].fail(Error('refused'))
  await assert.rejects(second, { code: 'FAILED' })
  function Editor() {
    const [text, update] = useState('fresh')
    return h(TextInput, { label: 'Name', value: text, onChangeText: update })
  }
  const def = createMiniPage(Editor, api, 'wechat', runtime)
  const page = createMiniState()
  def.onLoad.call(page)
  const id = page.byLabel('Name').id
  def.onUnload.call(page)
  def.onLoad.call(page)
  def.input.call(page, { currentTarget: { dataset: { id } }, detail: { value: 'late' } })
  assert.equal(page.byLabel('Name').text, 'fresh')
  def.onUnload.call(page)
  assert.ok(runtime.supports('page.push'))
  runtime.dispose()
})

test('L1 · first 20 interactive while next batch is pending, cancelled and retried to 10,000', async () => {
  const gate = Promise.withResolvers()
  const calls = []
  const page = createPager(async (cursor, signal) => {
    calls.push(cursor)
    if (calls.length === 2) return gate.promise
    if (calls.length === 3) throw Error('timeout')
    signal.throwIfAborted()
    const first = Number(cursor ?? 0),
      end = first ? Math.min(first + 1000, 10000) : 20
    return {
      items: Array.from({ length: end - first }, (_, i) => i + first),
      next: end === 10000 ? null : String(end),
    }
  })
  const items = [...(await page.next()).items]
  const late = page.next()
  await Promise.resolve()
  assert.equal(page.next(), late)
  let selected
  const app = render(
    h(
      Button,
      {
        onPress() {
          selected = items[19]
        },
      },
      'Select',
    ),
  )
  app.press(app.byLabel('Select').id)
  assert.equal(selected, 19)
  app.unmount()
  page.cancel()
  await assert.rejects(page.next(), /timeout/)
  gate.resolve({ items: [-1], next: null })
  assert.equal(await late, undefined)
  while (!page.done) items.push(...(await page.next()).items)
  assert.deepEqual(calls.slice(0, 4), [undefined, '20', '20', '20'])
  assert.deepEqual(
    items,
    Array.from({ length: 10000 }, (_, i) => i),
  )
  assert.equal(await page.next(), undefined)
})

test('X1 · late measurements preserve key and inset after prepend and fall forward on deletion', () => {
  const ids = Array.from({ length: 100000 }, (_, i) => i)
  const rows = createMeasuredRows(ids, 40)
  const anchor = rows.anchor(4007)
  assert.deepEqual(anchor, { key: 100, index: 100, inset: 7 })
  rows.measure(99, 128.25)
  rows.measure(23, 44.5)
  rows.measure(101, 110)
  assert.equal(rows.restore(anchor), 4099.75)
  assert.equal(rows.layout.indexAt(4092.75), 100)
  assert.equal(rows.layout.indexAt(4092.734375), 99)
  assert.equal(createMeasuredRows([-1, ...ids], 40).restore(anchor), 4047)
  ids.splice(100, 1)
  const deleted = createMeasuredRows(ids, 40)
  assert.equal(deleted.anchor(deleted.restore(anchor)).key, 101)
  assert.throws(() => createMeasuredRows([42, 42], 40), /Duplicate/)
})
