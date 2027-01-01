import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createElement as h,
  useState,
  useEffect,
  createContext,
  useContext,
  memo,
  StrictMode,
} from 'react'
import { View, Row, Button, Text, WindowList, Checkbox, useViewport, createRowLayout } from 'sinex'
import { createSurface } from 'sinex/renderer'
import { encodeFrame } from 'sinex/binary'

const size = { width: 390, height: 844, scale: 3 }
function harness() {
  const frames = [],
    nodes = new Map()
  const surface = createSurface(
    {
      platform: 'test',
      commit(frame) {
        frames.push(frame)
        for (const id of frame.removed) nodes.delete(id)
        for (const p of frame.changed) nodes.set(p.id, p)
        if (frame.order) assert.deepEqual(new Set(frame.order), new Set(nodes.keys()))
      },
    },
    size,
  )
  return {
    frames,
    surface,
    nodes,
    byLabel: (text) => Array.from(nodes.values()).find((n) => n.label === text),
  }
}

test('inline styles preserve theme defaults, controlled fields and new callbacks', async () => {
  const { Image, TextInput, ThemeProvider, lightTheme } = await import('sinex')
  const { surface, byLabel, nodes } = harness()
  const calls = []
  const first = (value) => calls.push(['first', value])
  const latest = (value) => calls.push(['latest', value])
  const render = (theme, change, style, fit) =>
    surface.render(
      h(
        ThemeProvider,
        { value: theme },
        h(Text, { style: { ...style } }, 'title'),
        h(Image, { label: 'mark', source: 'mark', style: { height: 20 }, fit }),
        h(TextInput, { label: 'edit', value: 'A', style: { height: 40 }, onChangeText: change }),
      ),
    )
  render(lightTheme, first, {}, 'cover')
  const input = byLabel('edit').id
  assert.equal(byLabel('title').ink, lightTheme.foreground)
  render(lightTheme, latest, {}, 'cover')
  assert.equal(surface.edit(input, 'B'), 'A')
  assert.deepEqual(calls, [['latest', 'B']])
  render(lightTheme, latest, { color: undefined }, undefined)
  assert.equal(byLabel('title').ink, '#151923')
  assert.equal(byLabel('mark').fit, 'contain')
  render(lightTheme, latest, {}, undefined)
  assert.equal(byLabel('title').ink, lightTheme.foreground)
  render({ ...lightTheme, foreground: '#112233' }, latest, {}, undefined)
  assert.equal(byLabel('title').ink, '#112233')
  assert.equal(nodes.get(input).ink, '#112233')
  surface.unmount()
})

test('hooks, context, effects and memo preserve identity across sparse transactions', () => {
  const Context = createContext(0)
  const { frames, surface, byLabel } = harness()
  let effects = 0
  const Value = memo(() => h(Text, {}, 'Count ' + useContext(Context)))
  function App() {
    const [n, set] = useState(0)
    useEffect(() => {
      effects++
      return () => {
        effects--
      }
    }, [])
    return h(Context.Provider, { value: n }, h(Value), h(Button, { onPress: () => set(n + 1) }, 'Add'))
  }
  surface.render(h(StrictMode, {}, h(App)))
  const id = byLabel('Add').id
  for (let i = 1; i <= 100; i++) {
    assert.equal(surface.press(id), true)
    const frame = frames.at(-1)
    assert.equal(frame.revision, i + 1)
    assert.equal(frame.order, undefined)
    assert.equal(frame.changed.length, 1)
    assert.equal(frame.changed[0].text, 'Count ' + i)
  }
  assert.equal(effects, 1)
  surface.unmount()
  assert.equal(effects, 0)
  assert.equal(surface.press(id), false)
  assert.throws(() => surface.render(h(App)), /unmounted/)
})

test('child ordering, props-only callbacks, disabled state and stale ids', () => {
  const { surface, frames, byLabel } = harness()
  const clicks = []
  const make = (labels, version, disabled = false) =>
    h(
      Row,
      { style: { gap: 10 } },
      labels.map((text) =>
        h(Button, { key: text, onPress: () => clicks.push(version), disabled }, text),
      ),
    )
  surface.render(make(['a', 'b'], 1))
  const a = byLabel('a').id,
    b = byLabel('b').id
  assert.equal(byLabel('b').x, 200)
  surface.render(make(['a', 'b'], 2))
  assert.equal(frames.length, 1)
  surface.press(a)
  assert.deepEqual(clicks, [2])
  surface.render(make(['b', 'a'], 3))
  assert.deepEqual(frames.at(-1).order, [b, a])
  assert.equal(byLabel('a').x, 200)
  surface.render(make(['b'], 4, true))
  assert.deepEqual(frames.at(-1).removed, [a])
  assert.equal(surface.press(a), false)
  assert.equal(surface.press(b), false)
  surface.unmount()
})

test('layout-only boxes collapse and resizing preserves React state', () => {
  const { surface, frames, byLabel } = harness()
  function Example() {
    const { width } = useViewport()
    const [checked, toggle] = useState(false)
    return h(
      View,
      { style: { align: 'center', padding: 12 } },
      h(
        View,
        { style: { maxWidth: 360, gap: 10 } },
        h(Text, {}, 'Width ' + width),
        h(Checkbox, { label: 'remember', checked, onChange: toggle }),
      ),
    )
  }
  surface.render(h(Example))
  const box = byLabel('remember')
  assert.equal(box.x, 15)
  assert.equal(box.y, 43)
  assert.equal(box.w, 360)
  assert.equal(frames[0].order.length, 4)
  surface.press(box.id)
  assert.equal(byLabel('remember').checked, true)
  surface.resize({ ...size, width: 320 })
  assert.equal(byLabel('remember').w, 296)
  assert.equal(byLabel('Width 320').x, 12)
  assert.equal(byLabel('remember').id, box.id)
  assert.equal(byLabel('remember').checked, true)
  assert.throws(() => surface.resize({ ...size, width: NaN }), /viewport/)
  surface.unmount()
})

test('justify distributes space from minHeight after measuring intrinsic children', () => {
  const { surface, byLabel } = harness()
  for (const [justify, top, bottom] of [
    ['between', 20, 420],
    ['center', 200, 240],
    ['end', 380, 420],
    ['start', 20, 60],
  ]) {
    surface.render(
      h(
        View,
        { style: { paddingY: 20, gap: 10, minHeight: 500, justify } },
        h(Text, { style: { height: 30 } }, 'top'),
        h(Text, { style: { height: 60 } }, 'bottom'),
      ),
    )
    assert.equal(byLabel('top').y, top)
    assert.equal(byLabel('bottom').y, bottom)
  }
  surface.unmount()
})

test('100,000 rows: bounded mount set, no rendering within a block, exact end after jump', () => {
  const { surface, nodes, frames, byLabel } = harness()
  let renders = 0
  surface.render(
    h(WindowList, {
      count: 100000,
      rowHeight: 48,
      renderRow: (i) => {
        renders++
        return h(Text, {}, 'row ' + i)
      },
    }),
  )
  assert.equal(frames.at(-1).contentHeight, 4800000)
  assert.equal(renders, 35)
  for (let i = 0; i < 576; i++) surface.scroll(i)
  assert.equal(frames.length, 1)
  assert.equal(renders, 35)
  surface.scroll(576)
  assert.equal(nodes.size, 40)
  assert.equal(frames.at(-1).scrollCoverage.start, 7 * 48)
  assert.equal(frames.at(-1).scrollRange.start, 12 * 48)
  surface.scroll(4800000 - 844)
  assert.equal(byLabel('row 99999').y, 4799952)
  assert.ok(nodes.size <= 40)
  assert.equal(frames.at(-1).contentHeight, 4800000)
  surface.unmount()
  assert.equal(nodes.size, 0)
})

test('SX01 transmits little-endian metadata, UTF-8 and exact packet length', () => {
  const { surface, frames } = harness()
  const text = 'Sinex 中文 🌊'
  surface.render(h(Text, {}, text))
  const bytes = Buffer.from(encodeFrame(frames[0]))
  assert.equal(bytes.subarray(0, 4).toString(), 'SX01')
  assert.equal(bytes.readUInt32LE(4), 1)
  assert.equal(bytes.readFloatLE(8), 390)
  assert.equal(bytes.readUInt32LE(20), 1)
  assert.equal(bytes.readUInt32LE(28), 1)
  const n = Buffer.byteLength(text)
  assert.equal(bytes.readUInt32LE(84), n)
  assert.equal(bytes.subarray(88, 88 + n).toString(), text)
  assert.equal(bytes.length, 92 + n)
  const malformed = '\ud800x😃\udfff\u0001\u0800\u07ff'
  surface.render(h(Text, {}, malformed))
  const second = Buffer.from(encodeFrame(frames[1]))
  const length = Buffer.byteLength(malformed)
  assert.equal(second.readUInt32LE(80), length)
  assert.deepEqual(second.subarray(84, 84 + length), Buffer.from(malformed))
  surface.unmount()
})

test('list measures its own offset, accounts for one parent gap and reuses overlapping React rows', () => {
  const { surface, byLabel, frames } = harness()
  let renders = 0
  const renderRow = (i) => {
    renders++
    return h(Text, {}, 'Entry ' + i)
  }
  surface.render(
    h(
      View,
      { style: { padding: 10, gap: 7 } },
      h(View, { style: { height: 700 } }),
      h(WindowList, { rowHeight: 48, count: 100000, renderRow, overscan: 12 }),
      h(Text, {}, 'Footer'),
    ),
  )
  const top = 717
  assert.equal(byLabel('Entry 0').y, top)
  assert.equal(byLabel('Footer').y, top + 4800000 + 7)
  assert.equal(renders, 42)
  surface.scroll(top + 575)
  assert.equal(frames.length, 1)
  surface.scroll(top + 576)
  assert.equal(renders, 54)
  surface.scroll(top + 1152)
  assert.equal(renders, 66)
  assert.equal(byLabel('Entry 12').y, top + 576)
  assert.equal(byLabel('Entry 11'), undefined)
  assert.equal(frames.at(-1).changed.length, 12)
  surface.unmount()
})

test('per-root runtime and preference survive late reads without using a global platform', async () => {
  const { createRuntime, usePreference, usePlatform, useRuntime } = await import('sinex')
  const { setTimeout: wait } = await import('node:timers/promises')
  let complete
  const updates = []
  const runtime = createRuntime({
    platform: 'custom',
    supports: () => true,
    send({ method, params }) {
      if (method === 'storage.get')
        return new Promise((ready) => {
          complete = ready
        })
      updates.push(params)
      return Promise.resolve(null)
    },
  })
  const adapter = {
    platform: 'custom',
    runtime,
    commit: (frame) => {
      for (const p of frame.changed) adapter.button = p
    },
  }
  function App() {
    const pref = usePreference('locale', 'en')
    assert.equal(usePlatform(), 'custom')
    assert.equal(useRuntime(), runtime)
    return h(Button, { onPress: () => pref.setValue('zh') }, pref.value)
  }
  const surface = createSurface(adapter, size)
  surface.render(h(App))
  surface.press(adapter.button.id)
  assert.equal(adapter.button.text, 'zh')
  assert.deepEqual(updates, [{ key: 'locale', value: 'zh' }])
  complete('old')
  await wait(10)
  assert.equal(adapter.button.text, 'zh')
  surface.unmount()
})

test('layout caches sibling subtrees, moving nested boxes uses absolute coordinates only once', () => {
  const records = [],
    frames = []
  const surface = createSurface(
    {
      platform: 'test',
      commit: (frame) => frames.push(frame),
      trace: (report) => records.push(report),
    },
    size,
  )
  function tree(h1, color = '#222222') {
    return h(
      View,
      { style: { padding: 8 } },
      h(View, { style: { height: h1, background: color } }),
      h(
        View,
        { style: { padding: 6, gap: 4 } },
        ...Array.from({ length: 100 }, (_, i) => h(Text, { key: i }, 'Line ' + i)),
      ),
    )
  }
  surface.render(tree(30))
  assert.ok(records.at(-1).measured >= 100)
  surface.render(tree(30, '#303030'))
  assert.equal(records.at(-1).measured, 0)
  assert.equal(records.at(-1).painted, 1)
  for (let j = 0; j < 5; j++) {
    surface.render(tree(50 + j))
    assert.equal(records.at(-1).measured, 3)
    const first = frames.at(-1).changed.find((p) => p.text === 'Line 0')
    assert.equal(first.y, 64 + j)
    assert.equal(first.x, 14)
  }
  surface.resize({ ...size, width: 320 })
  assert.equal(frames.at(-1).changed.find((p) => p.text === 'Line 1').w, 292)
  surface.unmount()
})

test('TypeScript encoder and Rust decoder use identical cross-language fixtures', async () => {
  const { readFile } = await import('node:fs/promises')
  const packets = []
  const app = createSurface(
    { platform: 'test', commit: (f) => packets.push(Buffer.from(encodeFrame(f)).toString('hex')) },
    { width: 320, height: 640, scale: 2 },
  )
  for (const padding of [10, 60, 30])
    app.render(
      h(
        View,
        { style: { padding } },
        h(Button, { style: { transitionMs: 200, animateLayout: true }, label: 'accept' }, '提交 🌊'),
      ),
    )
  app.unmount()
  assert.equal(await readFile('packages/cli/native/src/sx01.hex', 'utf8'), packets.join('\n') + '\n')
})

test('synchronous binary sink consumes a bounded prefix of a reusable native buffer', async () => {
  const { createFrameWriter } = await import('sinex/binary')
  const { surface, frames } = harness()
  const seen = []
  const write = createFrameWriter((buffer, len) => {
    assert.deepEqual(Buffer.from(buffer, 0, len), Buffer.from(encodeFrame(frames.at(-1))))
    seen.push(buffer)
  })
  for (const text of ['A', 'B', '长'.repeat(300), 'end']) {
    surface.render(h(Text, {}, text))
    write(frames.at(-1))
  }
  assert.equal(seen[0], seen[1])
  assert.notEqual(seen[1], seen[2])
  assert.equal(seen[2], seen[3])
  surface.unmount()
})

test('standalone test surface renders assets, handles press coordinates and refuses invalid revisions', async () => {
  const { render } = await import('sinex/testing')
  const { Image } = await import('sinex')
  let clicks = 0
  const app = render(
    h(
      View,
      { onPress: () => clicks++, label: 'tile' },
      h(Image, { source: 'mark', fit: 'cover', label: 'logo', style: { width: 36, height: 36 } }),
    ),
  )
  assert.equal(app.display.size, 2)
  const image = app.byLabel('logo', 'image')
  assert.equal(image.source, 'mark')
  assert.equal(image.fit, 'cover')
  assert.equal(app.tap(10, 10), true)
  assert.equal(clicks, 1)
  assert.equal(app.tap(10, 36), false)
  assert.throws(() => app.display.apply({ version: 1, revision: 5 }), /revision/)
  assert.equal(app.display.snapshot().nodes.length, 2)
  app.unmount()
  assert.equal(app.display.size, 0)
})

test('Suspense resolves lazy output and unmount cleans the host', async () => {
  const { render } = await import('sinex/testing')
  const { Suspense, lazy } = await import('react')
  const { setTimeout: wait } = await import('node:timers/promises')
  let resolve
  const Page = lazy(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const app = render(h(Suspense, { fallback: h(Text, {}, 'Loading') }, h(Page)))
  assert.equal(app.byLabel('Loading').text, 'Loading')
  resolve({ default: () => h(Text, {}, 'Ready') })
  for (let i = 0; i < 100 && ![...app.display].some((n) => n.text === 'Ready'); i++) await wait(10)
  assert.equal(app.byLabel('Ready').text, 'Ready')
  assert.equal(app.display.size, 1)
  app.unmount()
})

test('controlled input ignores old events, echoes rejected edits and submits the accepted value', async () => {
  const { TextInput } = await import('sinex')
  const { readFile } = await import('node:fs/promises')
  const { frames, surface, byLabel } = harness()
  const changes = [],
    submissions = []
  function Form({ disabled = false }) {
    const [draft, update] = useState('')
    return h(TextInput, {
      label: 'Name',
      value: draft,
      disabled,
      placeholder: '名字',
      onChangeText(value) {
        changes.push(value)
        update(value.replaceAll('!', ''))
      },
      onSubmitEditing(value) {
        submissions.push(value)
        update('')
      },
    })
  }
  surface.render(h(Form))
  const item = byLabel('Name')
  assert.equal(item.role, 'input')
  assert.equal(item.inset, 12)
  assert.equal(item.editSequence, 0)
  assert.equal(item.text, '')
  assert.equal(item.placeholder, '名字')
  assert.equal(surface.edit(item.id, '测试 🌊!', 2), '测试 🌊')
  assert.equal(byLabel('Name').editSequence, 2)
  assert.equal(frames.at(-1).changed.length, 1)
  const packet = (frame) => Buffer.from(encodeFrame(frame)).toString('hex')
  assert.equal(
    await readFile('packages/cli/native/src/field.hex', 'utf8'),
    frames.map(packet).join('\n') + '\n',
  )
  for (const stale of [0, 1, 2, NaN, 3.1, 2 ** 31])
    assert.equal(surface.edit(item.id, 'obsolete', stale), undefined)
  assert.deepEqual(changes, ['测试 🌊!'])
  assert.equal(surface.edit(item.id, '测试 🌊!!', 3), '测试 🌊')
  assert.equal(frames.at(-1).changed[0].editSequence, 3)
  assert.equal(surface.submit(item.id), true)
  assert.deepEqual(submissions, ['测试 🌊'])
  assert.equal(byLabel('Name').text, '')
  assert.equal(surface.edit(item.id, 'A\nB\r\n C\tD'), 'A B  C D')
  surface.render(h(Form, { disabled: true }))
  assert.equal(surface.edit(item.id, 'forbidden'), undefined)
  assert.equal(surface.submit(item.id), false)
  surface.unmount()
  assert.equal(surface.edit(item.id, 'stale'), undefined)
  assert.equal(surface.submit(item.id), false)
})

test('scroll windows honour tiny blocks, direction reversals and fractional positions', () => {
  const { surface, frames, byLabel } = harness()
  const pitch = 3 * 10.125,
    top = 31.5
  const renderRow = (i) => h(Text, {}, 'tiny ' + i)
  surface.render(
    h(
      View,
      {},
      h(View, { style: { height: top } }),
      h(WindowList, { count: 5000, rowHeight: 10.125, blockSize: 3, renderRow }),
    ),
  )
  const boundary = top + pitch
  const range = () => frames.at(-1).scrollRange
  assert.deepEqual(range(), { start: 0, end: boundary })
  surface.scroll(boundary - 0.001)
  assert.equal(frames.length, 1)
  surface.scroll(boundary)
  assert.deepEqual(range(), { start: boundary, end: boundary + pitch })
  const bytes = Buffer.from(encodeFrame(frames.at(-1)))
  assert.equal(bytes.subarray(0, 4).toString(), 'SX03')
  assert.equal(bytes.readDoubleLE(32), boundary)
  assert.equal(bytes.readDoubleLE(40), boundary + pitch)
  assert.equal(bytes.readDoubleLE(48), 0)
  assert.equal(
    bytes.readDoubleLE(56),
    top + (Math.ceil(size.height / 10.125) + 9) * 10.125 - size.height,
  )
  const old = Buffer.from(encodeFrame({ ...frames.at(-1), scrollCoverage: undefined }))
  assert.equal(old.subarray(0, 4).toString(), 'SX02')
  assert.deepEqual(old.subarray(48), bytes.subarray(64))
  surface.scroll(top + pitch * 7)
  assert.ok(byLabel('tiny 21'))
  assert.equal(frames.at(-1).scrollCoverage.start, top + pitch * 6)
  surface.scroll(0)
  assert.ok(byLabel('tiny 0'))
  surface.scroll(70000)
  assert.equal(range().end, null)
  assert.equal(frames.at(-1).scrollCoverage.end, null)
  assert.ok(byLabel('tiny 4999'))
  surface.render(h(Text, {}, 'done'))
  assert.equal(range(), undefined)
  assert.equal(frames.at(-1).scrollCoverage, undefined)
  surface.unmount()
})

test('row layouts snapshot heights on the shared pixel grid with a half-open index', () => {
  const heights = [48, 31.26, 50.01]
  const layout = createRowLayout(heights)
  heights[0] = 0
  assert.equal(layout.height, 129.28125)
  assert.equal(layout.offsetAt(2), 79.265625)
  assert.equal(layout.offsetAt(3), layout.height)
  assert.equal(layout.heightAt(0), 48)
  for (const [y, i] of [
    [-1, 0],
    [47.999, 0],
    [48, 1],
    [79.26, 1],
    [79.265625, 2],
    [130, 2],
  ])
    assert.equal(layout.indexAt(y), i)
  assert.equal(createRowLayout([]).indexAt(0), -1)
  assert.equal(createRowLayout([]).offsetAt(0), 0)
  for (const input of [0, -2, 0.001, NaN, Infinity, Number.MAX_SAFE_INTEGER])
    assert.throws(() => createRowLayout([24, input]), RangeError)
  for (const index of [0.5, -1, 4]) assert.throws(() => layout.offsetAt(index), RangeError)
  assert.throws(() => layout.indexAt(NaN), RangeError)
  assert.throws(() => layout.heightAt(3), RangeError)
  assert.throws(() => createRowLayout(10.1, () => 1), RangeError)
})

test('the update interval stays covered with no extra guard rows', () => {
  for (const mixed of [false, true]) {
    const { surface, frames, byLabel } = harness()
    const count = 999
    const rowHeight = 49.375
    const layout = createRowLayout(count, (i) => (mixed ? (i % 3 === 0 ? 39.5 : 81.75) : rowHeight))
    const renderRow = (i) => h(Text, {}, String(i))
    const model = mixed ? { layout } : { rowHeight, count }
    surface.render(h(WindowList, { ...model, overscan: 0, blockSize: 7, renderRow }))
    for (const block of [1, 5, 53, 94, 140, 3, 0, 130]) {
      for (const displacement of [-0.125, 0, 0.125]) {
        const y = Math.max(0, layout.offsetAt(block * 7) + displacement)
        surface.scroll(y)
        const { scrollRange, scrollCoverage } = frames.at(-1)
        assert.ok(scrollRange.start <= y && (scrollRange.end === null || y < scrollRange.end))
        assert.ok(scrollCoverage.start <= scrollRange.start)
        assert.ok(
          scrollCoverage.end === null ||
            (scrollRange.end !== null && scrollCoverage.end >= scrollRange.end),
        )
        const a = layout.indexAt(y)
        const b = layout.indexAt(y + size.height - 0.001)
        for (let i = a; i <= b; i++) assert.equal(byLabel(String(i))?.y, layout.offsetAt(i))
      }
    }
    surface.unmount()
  }
})

test('100k mixed heights keep exact visible rows through jumps, resize and moving headers', () => {
  const { surface, frames, byLabel, nodes } = harness()
  let reads = 0,
    top = 18.375,
    height = size.height
  const offsets = [0]
  const layout = createRowLayout(100000, (i) => {
    const value = i % 127 === 0 ? 1048 : 28.125 + (i % 13) * 5.5
    reads++
    offsets.push(offsets[i] + value)
    return value
  })
  const renderRow = (i) => h(Text, { style: { height: layout.heightAt(i) } }, '条目 ' + i)
  const list = h(WindowList, { layout, renderRow, blockSize: 5 })
  const render = () => surface.render(h(View, {}, h(View, { style: { height: top } }), list))
  function check(y) {
    surface.scroll(y)
    const frame = frames.at(-1)
    for (const range of [frame.scrollRange, frame.scrollCoverage])
      assert.ok(y >= range.start && (range.end === null || y < range.end), JSON.stringify({ y, range }))
    const start = offsets.findIndex((v) => v > y - top)
    for (
      let i = start === -1 ? layout.count : Math.max(0, start - 1);
      i < layout.count && offsets[i] < y + height - top;
      i++
    ) {
      const node = byLabel('条目 ' + i)
      assert.ok(node, 'missing ' + i)
      assert.equal(node.y, offsets[i] + top)
      assert.equal(node.h, offsets[i + 1] - offsets[i])
    }
    assert.ok(nodes.size < 60)
  }
  render()
  check(0)
  check(top + offsets[5] - 0.001)
  assert.equal(frames.length, 1)
  check(top + offsets[5])
  assert.equal(frames.at(-1).scrollRange.start, top + offsets[5])
  for (const i of [30000, 99988, 99999, 99994, 0, 45045, 55771, 23456]) check(top + offsets[i] + 0.5)
  const current = top + offsets[23456] + 0.5
  height = 1170
  surface.resize({ ...size, height })
  check(current)
  top = 2094.5
  render()
  check(current)
  top = 0
  render()
  check(current)
  assert.equal(reads, 100000)
  surface.render(h(WindowList, { layout: createRowLayout([]), renderRow }))
  assert.equal(nodes.size, 0)
  surface.unmount()
})

test('overlapping list windows intersect and keep paint-only commits in the same window', () => {
  const { surface, frames } = harness()
  const left = { count: 1000, rowHeight: 40, blockSize: 4, renderRow: (i) => h(Text, {}, 'a' + i) }
  const right = { ...left, rowHeight: 70, blockSize: 3 }
  function Grid() {
    const [count, set] = useState(0)
    return h(
      View,
      {},
      h(Button, { onPress: () => set((n) => n + 1) }, String(count)),
      h(Row, { style: { align: 'start' } }, h(WindowList, left), h(WindowList, right)),
    )
  }
  surface.render(h(Grid))
  assert.deepEqual(frames.at(-1).scrollRange, { start: 0, end: 46 + 160 })
  assert.deepEqual(frames.at(-1).scrollCoverage, { start: 0, end: 46 + 30 * 40 - size.height })
  surface.scroll(46 + 200)
  assert.deepEqual(frames.at(-1).scrollRange, { start: 46 + 160, end: 46 + 210 })
  const button = frames[0].changed.find((n) => n.role === 'button')
  surface.press(button.id)
  assert.deepEqual(frames.at(-1).scrollRange, { start: 46 + 160, end: 46 + 210 })
  assert.equal(frames.at(-1).changed.length, 1)
  surface.scroll(46 + 210)
  assert.deepEqual(frames.at(-1).scrollRange, { start: 46 + 210, end: 46 + 320 })
  surface.unmount()
})
