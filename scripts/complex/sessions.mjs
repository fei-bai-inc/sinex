import assert from 'node:assert/strict'
import { createElement as h, useState } from 'react'
import { createStore, useStore } from 'zustand'
import { Button, Text, TextInput, View, WindowList, usePage, useRuntime } from 'sinex'
import { createMiniPage, miniRuntime } from 'sinex/mini'
import { createMiniState } from 'sinex/mini-testing'
import { createNavigation } from 'sinex/navigation'

const device = { getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }) }
const event = (id) => ({ currentTarget: { dataset: { id } } })
const tap = (def, host, name) => def.tap.call(host, event(host.byLabel(name, 'button').id))
const edit = (def, host, name, value) =>
  def.input.call(host, { ...event(host.byLabel(name, 'input').id), detail: { value } })
function open(def, query) {
  const host = createMiniState()
  def.onLoad.call(host, query)
  def.onShow.call(host)
  return host
}
function Draft() {
  const [value, set] = useState(usePage().query.title ?? '')
  return h(TextInput, { label: 'Draft', value, onChangeText: set })
}

async function navigation(data) {
  const calls = []
  const rt = miniRuntime(
    {
      navigateTo: (args) => calls.push(args),
      redirectTo: (args) => calls.push(args),
      navigateBack: (args) => calls.push(args),
    },
    'wechat',
  )
  const title = '广州 %2F & +?#'
  const def = createMiniPage(Draft, device, 'wechat', undefined, { path: '/pages/order' })
  const sessions = new Map()
  const nav = createNavigation({ mode: 'memory', initial: '/A' })
  data.stack = []
  try {
    sessions.set('A', open(def, { title: 'A' }))
    for (const [action, key, from, expected] of [
      ['push', 'B1', 'A', '/B1'],
      ['push', 'B2', 'B1', '/B2'],
      ['replace', 'C', 'B2', '/C'],
      ['reject', 'D', 'C', '/C'],
      ['back', '', 'C', '/B1'],
      ['back', '', 'B1', '/A'],
      ['root', '', 'A', '/A'],
    ]) {
      assert.equal(nav.getSnapshot(), '/' + from)
      const previous = sessions.get(from)
      const back = action === 'back' || action === 'root'
      const request = rt.invoke(
        back ? 'page.back' : action === 'replace' ? 'page.replace' : 'page.push',
        back ? {} : { path: '/pages/order', query: { title, key } },
      )
      assert.equal(calls.length, 1)
      const call = calls.shift()
      if (back) assert.equal(call.delta, 1)
      else assert.equal(call.url, '/pages/order?title=' + encodeURIComponent(title) + '&key=' + key)
      if (action === 'reject' || action === 'root') {
        call.fail(new Error('host refused'))
        call.success()
        await assert.rejects(request, { code: 'FAILED' })
        if (back) nav.back()
      } else {
        call.success()
        call.fail(new Error('late refusal'))
        assert.equal(await request, null)
        def.onHide.call(previous)
        if (action !== 'push') {
          def.onUnload.call(previous)
          sessions.delete(from)
        }
        if (back) {
          nav.back()
          def.onShow.call(sessions.get(nav.getSnapshot().slice(1)))
        } else {
          const query = Object.fromEntries(new URL(call.url, 'https://example.invalid').searchParams)
          const next = open(def, query)
          assert.equal(next.byLabel('Draft').text, title)
          edit(def, next, 'Draft', key)
          sessions.set(query.key, next)
          nav[action]('/' + query.key)
        }
      }
      const path = nav.getSnapshot()
      assert.equal(path, expected)
      assert.equal(sessions.get(path.slice(1)).byLabel('Draft').text, expected.slice(1))
      data.stack.push([action, path, [...sessions.keys()]])
    }
    assert.equal(sessions.size, 1)
  } finally {
    for (const host of sessions.values()) def.onUnload.call(host)
    rt.dispose()
  }
}

// One shared application and three independent Page roots. The host owns scrollTo and page lifetime.
// The application owns the snapshot, result delivery and idempotency keys, exactly as in Dispatch.
async function roundTrips(data, origin, rebuild) {
  const store = createStore(() => ({ filter: '', draft: '', result: '' }))
  const endpoint = origin + 'api/orders'
  const start = (await (await fetch(endpoint)).json()).length
  const entries = Array.from({ length: 4000 }, (_, i) => i)
  const orderId = (id) => (rebuild ? '1' : '0') + String(id).padStart(35, '0')
  let next,
    writes = 0,
    deliveries = 0
  /** @type {Promise<unknown>} */
  let pending
  const api = {
    ...device,
    navigateTo({ url, success }) {
      next = new URL(url, origin)
      success()
    },
    navigateBack({ delta, success }) {
      next = delta
      data.returns = (data.returns ?? 0) + 1
      success()
    },
    request({ url, method, data, header, success, fail }) {
      writes++
      const controller = new AbortController()
      fetch(url, { method, headers: header, body: data, signal: controller.signal })
        .then(async (res) => success({ statusCode: res.status, data: await res.text() }))
        .catch(fail)
      return { abort: () => controller.abort() }
    },
  }
  function Orders() {
    const { filter, draft, result } = useStore(store)
    const runtime = useRuntime()
    const list = filter === 'odd' ? entries.filter((n) => n % 2 === 1) : entries
    return h(
      View,
      null,
      h(TextInput, {
        label: 'Filter',
        value: filter,
        onChangeText: (value) => store.setState({ filter: value }),
      }),
      h(TextInput, {
        label: 'Draft',
        value: draft,
        onChangeText: (value) => store.setState({ draft: value }),
      }),
      h(Text, { label: 'Result', style: { height: 24 } }, result),
      h(WindowList, {
        count: list.length,
        rowHeight: 44,
        itemKey: (i) => list[i],
        renderRow(i) {
          const id = String(list[i])
          return h(
            Button,
            {
              style: { height: 44 },
              onPress() {
                pending = runtime.invoke('page.push', { path: '/pages/order', query: { id } })
              },
            },
            'Order ' + id,
          )
        },
      }),
    )
  }
  function Detail() {
    const runtime = useRuntime(),
      { query } = usePage()
    return h(
      Button,
      {
        onPress() {
          pending = runtime.invoke('page.push', { path: '/pages/edit', query })
        },
      },
      'Edit ' + query.id,
    )
  }
  function Editor() {
    const runtime = useRuntime(),
      { query } = usePage()
    const [title, set] = useState('')
    const [busy, lock] = useState(false)
    async function done(save) {
      lock(true)
      if (save) {
        const order = { id: orderId(query.id), title }
        const response = await runtime.invoke('http.request', {
          method: 'PUT',
          url: endpoint + '/' + order.id,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(order),
        })
        assert.equal(response.status, 200)
        assert.deepEqual(JSON.parse(response.body), order)
        store.setState({ result: title })
        deliveries++
      }
      await runtime.invoke('page.back', { delta: 2 })
    }
    return h(
      View,
      null,
      h(TextInput, { label: 'Edit ' + query.id, value: title, onChangeText: set }),
      ...['Save', 'Cancel'].map((op) =>
        h(
          Button,
          {
            key: op,
            disabled: busy,
            onPress() {
              pending = done(op === 'Save')
            },
          },
          op,
        ),
      ),
    )
  }
  const list = createMiniPage(Orders, api, 'wechat')
  const detail = createMiniPage(Detail, api, 'wechat', undefined, { path: '/pages/order' })
  const editor = createMiniPage(Editor, api, 'wechat', undefined, { path: '/pages/edit' })
  const expected = []
  let a = open(list),
    b,
    c
  data.trips = []
  try {
    edit(list, a, 'Filter', 'odd')
    for (let i = 0; i < 100; i++) {
      const anchor = 2001 + 4 * i,
        saved = i % 2 === 0,
        remove = i % 4 >= 2
      const delta = 7,
        y = 112 + 44 * ((anchor - 1) / 2) + delta
      const backBefore = data.returns ?? 0
      const title = '工单 ' + anchor,
        draft = 'Draft ' + i
      const target = orderId(anchor)
      edit(list, a, 'Draft', draft)
      list.onPageScroll.call(a, { scrollTop: y })
      assert.equal(a.byLabel('Order ' + anchor).y, y - delta)
      tap(list, a, 'Order ' + anchor)
      await pending
      assert.equal(next.pathname, '/pages/order')
      assert.equal(next.searchParams.get('id'), String(anchor))
      const snapshot = JSON.stringify(store.getState())
      list.onHide.call(a)
      if (rebuild) {
        list.onUnload.call(a)
        store.setState({ filter: '', draft: '', result: '' }, true)
        store.setState(JSON.parse(snapshot), true)
      }
      b = open(detail, Object.fromEntries(next.searchParams))
      tap(detail, b, 'Edit ' + anchor)
      await pending
      assert.equal(next.pathname, '/pages/edit')
      assert.equal(next.searchParams.get('id'), String(anchor))
      detail.onHide.call(b)
      c = open(editor, Object.fromEntries(next.searchParams))
      edit(editor, c, 'Edit ' + anchor, title)
      if (remove) entries.splice(anchor, 1)
      else entries.unshift(4001)
      const action = saved ? 'Save' : 'Cancel'
      tap(editor, c, action)
      tap(editor, c, action)
      await pending
      assert.equal(next, 2)
      assert.equal(data.returns, backBefore + 1)
      editor.onUnload.call(c)
      detail.onUnload.call(b)
      if (saved) expected.push({ id: target, title })
      assert.equal(writes, expected.length)
      assert.equal(deliveries, expected.length)
      // Recompute the destination by business key. A deleted anchor falls forward to the next row.
      const visible = entries.filter((id) => id % 2 === 1)
      const index = visible.indexOf(anchor)
      const position = index === -1 ? visible.findIndex((id) => id > anchor) : index
      if (rebuild) a = open(list)
      else {
        list.onShow.call(a)
        list.onResize.call(a, { size: { windowWidth: i % 2 ? 390 : 391, windowHeight: 844 } })
      }
      const restored = 112 + position * 44 + delta
      list.onPageScroll.call(a, { scrollTop: restored })
      const key = remove ? anchor + 2 : anchor
      assert.equal(a.byLabel('Order ' + key).y - restored, -delta)
      assert.equal(a.byLabel('Filter').text, 'odd')
      assert.equal(a.byLabel('Draft').text, draft)
      assert.equal(a.byLabel('Result').text, expected.at(-1).title)
      data.trips.push([
        i,
        anchor,
        key,
        saved,
        writes,
        deliveries,
        restored,
        draft,
        a.byLabel('Result').text,
      ])
      if (remove) entries.splice(anchor, 0, anchor)
      else entries.shift()
    }
    const rows = await (await fetch(endpoint)).json()
    assert.equal(rows.length, start + 50)
    assert.deepEqual(rows.slice(0, 50), expected.reverse())
    data.serverRecords = rows.length - start
    data.persisted = rows.slice(0, 50)
  } finally {
    if (c) editor.onUnload.call(c)
    if (b) detail.onUnload.call(b)
    list.onUnload.call(a)
  }
}

async function lifecycle(data) {
  const queue = [],
    runtimes = [],
    events = []
  function Screen() {
    runtimes.push(useRuntime())
    return h(Draft)
  }
  const def = createMiniPage(Screen, device, 'wechat', undefined, {
    extension({ query }) {
      const name = query.title
      return {
        methods: {
          'order.read': (_, { signal }) =>
            new Promise((resolve) => {
              queue.push(resolve)
              signal.addEventListener('abort', () => events.push(name + ':abort'))
            }),
        },
        onHide: () => events.push(name + ':hide'),
        onShow: () => events.push(name + ':show'),
        dispose: () => events.push(name + ':dispose'),
      }
    },
  })
  const a = open(def, { title: 'A' }),
    b = open(def, { title: 'B' })
  const late = { ...event(a.byLabel('Draft').id), detail: { value: 'stale' } }
  assert.equal(a.byLabel('Draft').id, b.byLabel('Draft').id)
  const old = runtimes[0].invoke('order.read', {}),
    current = runtimes[1].invoke('order.read', {})
  const aborted = assert.rejects(old, { code: 'ABORTED' })
  def.onHide.call(a)
  edit(def, b, 'Draft', 'new')
  queue[1]('B')
  queue[1]('duplicate')
  assert.equal(await current, 'B')
  def.onShow.call(a)
  def.onUnload.call(a)
  def.onUnload.call(a)
  const writes = a.patchBytes.length
  const fresh = open(def, { title: 'A2' })
  queue[0]('A')
  def.input.call(a, late)
  await aborted
  assert.equal(a.patchBytes.length, writes)
  assert.equal(b.byLabel('Draft').text, 'new')
  assert.equal(fresh.byLabel('Draft').text, 'A2')
  def.onUnload.call(b)
  def.onUnload.call(fresh)
  assert.equal(runtimes.filter((rt) => rt.supports('order.read')).length, 0)
  data.events = events
  assert.deepEqual(events, [
    'A:show',
    'B:show',
    'A:hide',
    'A:show',
    'A:abort',
    'A:dispose',
    'A2:show',
    'B:dispose',
    'A2:dispose',
  ])
}

export async function sessions(run, origin) {
  await run('N1 N2', 'page-stack-query-rejection', navigation)
  await run('N1', 'same-path-independent-pushes', (data) => {
    const nav = createNavigation({ mode: 'memory' })
    nav.push('/order/42')
    nav.push('/order/42')
    nav.replace('/edit/42')
    nav.back()
    data.afterBack = nav.getSnapshot()
    assert.equal(data.afterBack, '/order/42')
    nav.back()
    assert.equal(nav.getSnapshot(), '/')
  })
  await run('N1', 'double-submit-before-ack', async (data) => {
    const calls = []
    const rt = miniRuntime({ navigateTo: (args) => calls.push(args) }, 'wechat')
    try {
      const push = () => rt.invoke('page.push', { path: '/pages/order', query: { id: '42' } })
      const replies = [push(), push()]
      data.submitted = calls.map((call) => call.url)
      for (const call of calls) call.success()
      await Promise.allSettled(replies)
      assert.equal(calls.length, 1, 'one unresolved navigation per target')
    } finally {
      rt.dispose()
    }
  })
  for (const rebuild of [false, true]) {
    await run('S1', rebuild ? 'restore-100' : 'retained-100', (data) =>
      roundTrips(data, origin, rebuild),
    )
  }
  await run('S3', 'late-reply-after-unload', lifecycle)
  await run('S3', 'late-input-after-host-reuse', (data) => {
    const def = createMiniPage(Draft, device, 'wechat')
    const host = open(def, { title: 'old' })
    const late = { ...event(host.byLabel('Draft').id), detail: { value: 'stale' } }
    def.onUnload.call(host)
    def.onLoad.call(host, { title: 'new' })
    try {
      def.input.call(host, late)
      data.current = host.byLabel('Draft').text
      assert.equal(data.current, 'new')
    } finally {
      def.onUnload.call(host)
    }
  })
  await run('X1', 'tabs-eviction', (data) => {
    const nav = [createNavigation({ mode: 'memory' }), createNavigation({ mode: 'memory' })]
    const def = createMiniPage(Draft, device, 'wechat')
    const a = open(def),
      b = open(def)
    nav[0].push('/A')
    nav[1].push('/B')
    nav[0].push('/C')
    edit(def, a, 'Draft', 'A')
    edit(def, b, 'Draft', 'B')
    const snapshot = a.byLabel('Draft').text
    def.onUnload.call(a)
    const writes = a.patchBytes.length
    edit(def, a, 'Draft', 'late')
    assert.equal(writes, a.patchBytes.length)
    const restored = open(def, { title: snapshot })
    nav[0].back()
    data.tabs = nav.map((n) => n.getSnapshot())
    assert.deepEqual(data.tabs, ['/A', '/B'])
    assert.deepEqual([restored.byLabel('Draft').text, b.byLabel('Draft').text], ['A', 'B'])
    def.onUnload.call(restored)
    def.onUnload.call(b)
  })
}
