import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createElement as h, useState } from 'react'
import { Button, Text, View } from 'sinex'
import { adapterTrace } from 'sinex/testing'
import { createFrameQueue, DisplayList } from 'sinex/renderer'
import { createMiniPage, miniAdapter } from 'sinex/mini'
import { createMiniState } from 'sinex/mini-testing'

test('every acknowledgement schedule delivers valid deltas for the reference scene', () => {
  const trace = adapterTrace().map(({ frame }) => frame)
  const reference = new DisplayList()
  const expected = trace.map((frame) => {
    reference.apply(frame)
    return reference.snapshot()
  })
  // Exercise every subset of the ten possible delivery boundaries.
  for (let mask = 0; mask < 2 ** (trace.length - 1); mask++) {
    const host = new DisplayList()
    let ack,
      confirmed = 0,
      newest = 0
    const queue = createFrameQueue((frame, done, source) => {
      host.apply(frame)
      assert.equal(source, newest)
      assert.deepEqual(host.snapshot(), expected[source - 1])
      ack = done
      confirmed = source
    })
    for (let i = 0; i < trace.length; i++) {
      newest++
      queue.commit(trace[i])
      if (mask & (1 << i)) {
        const release = ack
        release()
        release() // A duplicate completion must not release the next frame.
      }
    }
    ack()
    assert.equal(confirmed, trace.length)
    assert.equal(host.size, 0)
    queue.dispose()
    ack()
  }
})

test('queue is stack safe for reentrant synchronous transports and fails closed on a write error', () => {
  const first = adapterTrace()[0].frame
  const frame = (revision) => ({ ...first, revision })
  let last
  const queue = createFrameQueue((f, ack) => {
    last = f.revision
    if (last < 10000) queue.commit(frame(last + 1))
    ack()
  })
  assert.throws(() => queue.commit(frame(2)), /next Sinex/)
  queue.commit(first)
  assert.equal(last, 10000)
  const broken = createFrameQueue(() => {
    throw new Error('write failed')
  })
  assert.throws(() => broken.commit(first), /write failed/)
  assert.throws(() => broken.commit(frame(2)), /closed/)
})

for (const dataFormat of ['indexed', 'plain', 'rows'])
  test(
    'deferred ' + dataFormat + ' mini patches reflect the latest input, order, window and style',
    () => {
      const trace = adapterTrace().map(({ frame }) => frame)
      const store = createMiniState()
      const direct = miniAdapter(store, 'test', undefined, { dataFormat, compact: true })
      const expected = trace.map((frame) => {
        direct.commit(frame)
        return store.snapshot()
      })
      // Include every contiguous interval so removals, new slots and input
      // changes can cross either boundary of a pending delivery.
      for (let start = 0; start < trace.length; start++)
        for (let end = start + 1; end < trace.length; end++) {
          const current = createMiniState()
          let ack
          const host = miniAdapter(
            {
              setData(patch, complete) {
                current.setData(patch)
                ack = complete
              },
            },
            'test',
            undefined,
            { dataFormat, compact: true, setDataMode: 'coalesce' },
          )
          for (let i = 0; i < start; i++) {
            host.commit(trace[i])
            ack?.()
          }
          host.commit(trace[start])
          const sent = current.patchBytes.length
          for (let i = start + 1; i <= end; i++) host.commit(trace[i])
          assert.equal(current.patchBytes.length, sent)
          ack()
          assert.deepEqual(current.snapshot(), expected[end])
          assert.ok(current.patchBytes.length <= sent + 1)
          host.dispose()
        }
    },
  )

test('slow setData never merges React actions, even when callbacks arrive twice or after page disposal', () => {
  function App() {
    const [n, set] = useState(0)
    return h(View, null, h(Button, { onPress: () => set((v) => v + 1) }, 'Add'), h(Text, null, n))
  }
  const page = createMiniPage(
    App,
    { getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 3 }) },
    'pocket',
    undefined,
    { dataFormat: 'indexed', setDataMode: 'coalesce' },
  )
  const state = createMiniState()
  const done = []
  const host = {
    setData(patch, complete) {
      state.setData(patch)
      done.push(complete)
    },
  }
  page.onLoad.call(host)
  const tap = () => page.tap.call(host, { currentTarget: { dataset: { id: state.byLabel('Add').id } } })
  for (let i = 0; i < 100; i++) tap()
  assert.equal(done.length, 1)
  done[0]()
  assert.equal(state.byLabel('100').text, '100')
  tap()
  done[0]()
  assert.equal(done.length, 2)
  done[1]()
  assert.equal(state.byLabel('101').text, '101')
  tap()
  page.onUnload.call(host)
  done[2]()
  assert.equal(done.length, 3)
})
