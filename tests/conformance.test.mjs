import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { adapterTrace, verifyAdapter } from 'sinex/testing'
import { miniAdapter } from 'sinex/mini'
import { DisplayList } from 'sinex/renderer'
import { encodeFrame } from 'sinex/binary'
import { pageState } from './support/mini.mjs'

test('adapter trace covers logical geometry, UTF-8, deltas, recycling, reorder and teardown', async () => {
  const trace = adapterTrace()
  assert.equal(trace.length, 11)
  assert.ok(
    trace.some(({ frame }) => Buffer.from(encodeFrame(frame)).subarray(0, 4).toString() === 'SX03'),
  )
  assert.ok(trace.some(({ expected }) => expected.nodes.some((n) => n.text === '你好 🌍')))
  assert.ok(trace.some(({ expected }) => expected.nodes.some((n) => n.text === 'Row 99999')))
  const display = new DisplayList()
  const result = await verifyAdapter(
    { platform: 'test', commit: (frame) => display.apply(frame) },
    () => display.snapshot(),
  )
  assert.deepEqual(result, { steps: 11, peakNodes: 17 })
  assert.equal(display.size, 0)
})

test('adapter verifier diagnoses the first corrupt field and always disposes the host', async () => {
  const display = new DisplayList()
  let disposed = 0
  await assert.rejects(
    verifyAdapter(
      { platform: 'test', commit: (f) => display.apply(f), dispose: () => disposed++ },
      () => {
        const store = display.snapshot()
        if (display.revision === 4)
          store.nodes = store.nodes.map((n) => (n.role === 'input' ? { ...n, text: '' } : n))
        return store
      },
    ),
    /edit · nodes\[\d+\].text expected/,
  )
  assert.equal(disposed, 1)
})

test('a host that writes into a transaction cannot corrupt its reference snapshot', async () => {
  const display = new DisplayList()
  await assert.rejects(
    verifyAdapter(
      {
        platform: 'mutation',
        commit(frame) {
          frame.changed[0].text = 'corrupt'
          display.apply(frame)
        },
      },
      () => display.snapshot(),
    ),
    /mount .*text expected/,
  )
})

test('display snapshots retain scroll windows, reject invalid geometry atomically and reset on unmount', () => {
  const display = new DisplayList()
  for (const { frame } of adapterTrace()) {
    if (frame.scrollRange) {
      for (const change of [
        { width: NaN },
        { height: 0 },
        { contentHeight: 1 },
        { scrollRange: { start: 5, end: 2 } },
        { scrollRange: undefined },
        { scrollCoverage: { start: 0, end: NaN } },
        { scrollCoverage: { start: 0, end: 0 } },
      ]) {
        const previous = display.snapshot()
        assert.throws(() => display.apply({ ...frame, ...change }), /Invalid/)
        assert.deepEqual(display.snapshot(), previous)
      }
    }
    display.apply(frame)
    assert.deepEqual(display.snapshot().scrollRange, frame.scrollRange)
    assert.deepEqual(display.snapshot().scrollCoverage, frame.scrollCoverage)
  }
  assert.equal(display.scrollRange, undefined)
  assert.equal(display.scrollCoverage, undefined)
})

for (const options of [
  { compact: false },
  { compact: true },
  { compact: true, dataFormat: 'indexed' },
  { compact: true, dataFormat: 'rows' },
])
  test('mini adapter replays all reference states, ' + JSON.stringify(options), async () => {
    const { data, setData, read } = pageState()
    let patches = 0
    const adapter = miniAdapter(
      {
        setData(patch) {
          patches++
          setData(patch)
        },
      },
      'example',
      undefined,
      options,
    )
    const report = await verifyAdapter(adapter, async () => ({
      contentHeight: data.height,
      nodes: read().map((node) => {
        const css = Object.fromEntries(node.css.split(';').map((item) => item.split(':')))
        return {
          ...node,
          label: node.label ?? node.text,
          x: parseFloat(css.left),
          y: parseFloat(css.top),
          w: parseFloat(css.width),
          h: parseFloat(css.height),
        }
      }),
    }))
    assert.equal(patches, report.steps)
  })
