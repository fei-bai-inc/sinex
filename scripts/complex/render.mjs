import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createElement as h } from 'react'
import { Button, Text, WindowList, createRowLayout } from 'sinex'
import { createSurface, DisplayList } from 'sinex/renderer'
import { createNavigation } from 'sinex/navigation'
import { encodeFrame } from 'sinex/binary'
import { adapterTrace, assertAdapterState, render, verifyAdapter } from 'sinex/testing'
import { miniAdapter } from 'sinex/mini'
import { createMiniState } from 'sinex/mini-testing'
import { tree } from '../../tests/complex/nodes.mjs'
import { frameLimit } from './gates.mjs'

const viewport = { width: 390, height: 844, scale: 2 }
const ids = (n) => Array.from({ length: n }, (_, i) => i)

function windowed(record, n, mixed) {
  const nav = createNavigation({ mode: 'memory' })
  let keys = ids(n),
    clicked
  const heights = (id) => (mixed ? 32 + (id % 7) * 6.25 : 48)
  let offsets
  function list() {
    offsets = [0]
    for (const id of keys) offsets.push(offsets.at(-1) + heights(id))
    return h(WindowList, {
      ...(mixed
        ? { layout: createRowLayout(keys.map(heights)) }
        : { count: keys.length, rowHeight: 48 }),
      blockSize: 6,
      overscan: 6,
      itemKey: (i) => keys[i],
      renderRow(i) {
        const id = keys[i]
        return h(
          Button,
          {
            style: { height: heights(id) },
            onPress: () => {
              clicked = id
              nav.push('/order/' + id)
            },
          },
          'Order ' + id,
        )
      },
    })
  }
  const page = render(list(), { viewport })
  record.samples = []
  try {
    function check(y) {
      page.scroll(y)
      const { nodes, scrollRange, scrollCoverage, contentHeight } = page.display.snapshot()
      assert.equal(contentHeight, offsets.at(-1))
      for (const { start, end } of [scrollRange, scrollCoverage]) {
        assert.ok(y >= start && (end === null || y < end), JSON.stringify({ y, start, end }))
      }
      // Linear search over the data, independent of the SDK binary search, blocks and cached IDs.
      const first = offsets.findIndex((x) => x > y) - 1
      const visible = nodes.filter((p) => p.y < y + viewport.height && p.y + p.h > y)
      let count = 0
      for (let i = first; i < keys.length && offsets[i] < y + viewport.height; i++) {
        const id = keys[i],
          node = visible[count++]
        assert.ok(node, 'missing order ' + id + ' at ' + y)
        assert.deepEqual([node.y, node.h, node.text], [offsets[i], heights(id), 'Order ' + id])
        const top = Math.max(y, node.y),
          bottom = Math.min(y + viewport.height, node.y + node.h)
        assert.equal(page.display.hit(24, (top + bottom) / 2)?.id, node.id)
      }
      assert.equal(visible.length, count)
      assert.ok(nodes.length <= Math.ceil(viewport.height / (mixed ? 32 : 48)) + 19)
      record.samples.push([y, keys[first], count, nodes.length, page.display.revision])
      record.peakMounted = Math.max(record.peakMounted ?? 0, nodes.length)
      return visible[0]
    }
    for (const y of [0, offsets[6] - 0.125, offsets[6], offsets[n - 35], offsets[73], offsets[n - 80]])
      check(y)
    const anchor = offsets[n - 80] + 3
    const top = check(anchor)
    assert.equal(page.tap(12, anchor + 1), true)
    assert.equal(clicked, n - 80)
    assert.equal(nav.getSnapshot(), '/order/' + clicked)
    keys.reverse()
    page.render(list())
    assert.notEqual(check(anchor).text, top.text)
    nav.back()
    assert.equal(nav.getSnapshot(), '/')
    check(offsets.at(-1) - viewport.height)
    keys = keys.slice(0, 100)
    page.render(list())
    check(offsets.at(-1) - viewport.height)
    check(0)
  } finally {
    page.unmount()
  }
  assert.equal(page.display.size, 0)
}

function resident(record, n, depth) {
  const keys = ids(n),
    colors = new Map(),
    identity = new Map()
  const display = new DisplayList(),
    state = createMiniState()
  const host = miniAdapter(state, 'wechat', undefined, { dataFormat: 'indexed', compact: true })
  let frame, metrics
  const page = createSurface(
    {
      platform: 'complex',
      commit(f) {
        frame = f
        display.apply(f)
      },
      trace(m) {
        metrics = m
      },
    },
    viewport,
  )
  record.frames = []
  const startMemory = process.memoryUsage().rss
  function transaction(op, expectedChanges, apply = () => page.render(tree(keys, colors, depth))) {
    const before = display.revision,
      cpu = process.cpuUsage(),
      start = performance.now()
    apply()
    const commit = performance.now()
    const bytes = encodeFrame(frame).byteLength
    const encoded = performance.now()
    host.commit(frame)
    const applied = performance.now(),
      used = process.cpuUsage(cpu)
    const data = {
      op,
      ...metrics,
      order: frame.order?.length ?? 0,
      removed: frame.removed.length,
      bytes,
      patch: state.patchBytes.at(-1),
      commitMs: commit - start,
      encodeMs: encoded - commit,
      patchMs: applied - encoded,
      cpuUs: used.user + used.system,
      rss: process.memoryUsage().rss,
    }
    record.frames.push(data)
    assert.equal(display.revision, before + 1, op)
    assert.equal(metrics.retained, keys.length, op)
    assert.equal(metrics.changed, expectedChanges, op)
    assert.equal(metrics.reordered, ['mount', 'prepend', 'reverse', 'unmount'].includes(op), op)
    const expected = display.snapshot(),
      actual = state.snapshot()
    assertAdapterState(op, expected, actual)
    assert.equal(expected.nodes.length, keys.length)
    for (const [i, p] of expected.nodes.entries()) {
      const key = keys[i],
        label = '工单 ' + key
      const role = ['input', 'image', 'text', 'text'][key % 4]
      const text = role === 'image' ? '' : key === 0 && op !== 'mount' ? '已编辑' : label
      if (!identity.has(key)) identity.set(key, p.id)
      assert.equal(p.id, identity.get(key), label)
      assert.equal(p.role, role, label)
      assert.equal(p.label, label)
      assert.equal(p.text, text, label)
      assert.equal(p.fill, colors.get(key) ?? '#ffffff', label)
      assert.equal(p.y, i * 36, label)
      assert.equal(p.h, 36, label)
      assert.equal(p.x, 0, label)
      assert.equal(p.w, viewport.width, label)
      if (role === 'image') assert.equal(actual.nodes[i].source, '/sinex-assets/stamp.png')
    }
  }
  try {
    transaction('mount', n)
    transaction('input', 1, () => assert.equal(page.edit(identity.get(0), '已编辑', 1), '已编辑'))
    for (const [op, count, color] of [
      ['one', 1, '#112233'],
      ['1%', n / 100, '#445566'],
      ['10%', n / 10, '#778899'],
      ['all', n, '#eeeeee'],
    ]) {
      for (let i = 0; i < count; i++) colors.set(keys[i], color)
      transaction(op, count)
    }
    keys.unshift(n)
    transaction('prepend', n + 1)
    keys.reverse()
    transaction('reverse', n)
    keys.length = 0
    transaction('unmount', 0, page.unmount)
    assert.equal(frame.removed.length, n + 1)
    record.rssStart = startMemory
    record.maxBytes = Math.max(...record.frames.flatMap((r) => [r.bytes, r.patch]))
    record.peakSampledRss = Math.max(startMemory, ...record.frames.map((r) => r.rss))
  } finally {
    page.unmount()
    host.dispose()
  }
}

function channel(record, mode) {
  const trace = adapterTrace(),
    state = createMiniState()
  const callbacks = []
  const adapter = miniAdapter(
    {
      setData(patch, done) {
        state.setData(patch)
        if (done) callbacks.push(done)
      },
    },
    'wechat',
    undefined,
    { setDataMode: mode, dataFormat: 'indexed', compact: true },
  )
  record.deliveries = []
  const compare = (i) => {
    const { step, expected } = trace[i]
    assertAdapterState(step, expected, state.snapshot())
    record.deliveries.push([i + 1, step, state.patchBytes.at(-1)])
  }
  try {
    for (const [i, entry] of trace.entries()) {
      adapter.commit(entry.frame)
      if (mode === 'direct' || i === 0) compare(i)
      else if (i % 3 === 0 || i === trace.length - 1) {
        const ack = callbacks.shift()
        ack()
        ack()
        compare(i)
        record.maxPending = Math.max(record.maxPending ?? 0, i + 1 - record.deliveries.at(-2)[0])
        assert.equal(callbacks.length, 1)
      }
    }
  } finally {
    adapter.dispose()
  }
  const writes = state.patchBytes.length
  for (const ack of callbacks) ack()
  assert.equal(state.patchBytes.length, writes)
  assert.equal(record.deliveries.length, writes)
}

async function lost(record) {
  const state = createMiniState(),
    trace = adapterTrace()
  const host = miniAdapter(
    {
      setData(patch) {
        state.setData(patch)
      },
    },
    'wechat',
    undefined,
    { setDataMode: 'coalesce' },
  )
  try {
    for (const { frame } of trace.slice(0, 4)) host.commit(frame)
    await delay(1000)
    record.patchBytes = state.patchBytes
    record.afterMs = 1000
    assertAdapterState(
      'missing ACK, recover latest edit or report transport failure',
      trace[3].expected,
      state.snapshot(),
    )
  } finally {
    host.dispose()
  }
}

export async function rendering(run) {
  for (const n of [10000, 100000])
    for (const mixed of [false, true]) {
      await run('V1', `${n}-${mixed ? 'mixed' : 'fixed'}`, (data) => windowed(data, n, mixed))
    }
  for (const depth of [0, 32])
    for (const n of [100, 1000, 5000, 10000]) {
      const name = `depth-${depth}-nodes-${n}`
      const result = await run('V2', name, (data) => resident(data, n, depth))
      if (result.data.maxBytes !== undefined)
        await run('V2', name + '-bytes', (data) => {
          data.max = result.data.maxBytes
          data.limit = frameLimit
          assert.ok(
            data.max <= data.limit,
            `largest SX or JSON delivery ${data.max} > ${data.limit} bytes`,
          )
        })
    }
  for (const mode of ['direct', 'coalesce']) {
    await run('F1 C', 'replay-' + mode, (data) => channel(data, mode))
    await run('F1 C', mode + '-wrong-version', (data) => {
      const state = createMiniState()
      const host = miniAdapter(state, 'wechat', undefined, { setDataMode: mode })
      try {
        const invalid = { ...adapterTrace()[0].frame, version: 2 }
        assert.throws(() => new DisplayList().apply(invalid), /revision|version/)
        data.displayList = 'rejected'
        data.writes = state.patchBytes
        assert.throws(() => host.commit(invalid), /revision|version/)
        assert.equal(state.patchBytes.length, 0)
      } finally {
        host.dispose()
      }
    })
    await run('F1', mode + '-oversized', (data) => {
      const state = createMiniState()
      const adapter = miniAdapter(state, 'wechat', undefined, { setDataMode: mode, compact: true })
      const surface = createSurface(adapter, viewport)
      try {
        surface.render(h(Text, null, '界'.repeat(350000)))
        let accepted = false
        surface.render(
          h(
            Button,
            {
              onPress() {
                accepted = true
              },
            },
            'Back',
          ),
        )
        assert.equal(surface.press(state.byLabel('Back').id), true)
        assert.equal(accepted, true)
        data.writes = state.patchBytes.slice()
        assert.ok(
          data.writes.every((n) => n <= frameLimit),
          `oversized setData: ${Math.max(...data.writes)} bytes`,
        )
      } finally {
        surface.unmount()
      }
    })
  }
  await run('F1', 'transport-write-failure', (data) => {
    const state = createMiniState()
    const trace = adapterTrace()
    const host = miniAdapter(
      {
        setData() {
          throw Error('host write failed')
        },
      },
      'wechat',
      undefined,
      { setDataMode: 'coalesce' },
    )
    assert.throws(() => host.commit(trace[0].frame), /write failed/)
    assert.throws(() => host.commit(trace[1].frame), /closed/)
    host.dispose()
    const fresh = miniAdapter(state, 'wechat', undefined, { setDataMode: 'coalesce' })
    for (const { frame, expected, step } of trace.slice(0, 5)) {
      fresh.commit(frame)
      assertAdapterState(step, expected, state.snapshot())
    }
    data.rebuilt = state.patchBytes
    fresh.dispose()
  })
  await run('F1', 'dropped-ack', lost)
  await run('C', 'first-difference', async (data) => {
    const display = new DisplayList()
    await assert.rejects(
      verifyAdapter(
        {
          platform: 'fault',
          commit(f) {
            display.apply(f)
          },
        },
        () => {
          const observed = display.snapshot()
          if (display.revision === 2) observed.nodes.reverse()
          return observed
        },
      ),
      (error) => {
        data.diagnostic = error.message
        return /keyed reorder .*nodes\[0\]\.id/.test(error.message)
      },
    )
  })
}
