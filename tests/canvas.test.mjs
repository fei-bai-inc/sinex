import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createElement as h } from 'react'
import { View, Button, Image, Text, TextInput, WindowList } from 'sinex'
import { canvasAdapter, mountCanvas } from 'sinex/canvas'
import { verifyAdapter } from 'sinex/testing'

const viewport = { width: 390, height: 600, scale: 2 }
function mock() {
  const calls = [],
    frames = [],
    scheduled = [],
    sizes = []
  const ctx = new Proxy(
    {},
    {
      get(target, key) {
        if (key === 'measureText')
          return () => ({ fontBoundingBoxAscent: 12, fontBoundingBoxDescent: 4 })
        return (...args) => calls.push([key, ...args, target.fillStyle])
      },
    },
  )
  let now = 0
  const step = (ms = 0) => {
    now += ms
    for (const draw of scheduled.splice(0)) draw()
  }
  const options = {
    viewport,
    now: () => now,
    resizeBuffer: (w, h) => sizes.push([w, h]),
    requestFrame: (draw) => scheduled.push(draw),
    onFrame: (stats) => frames.push(stats),
  }
  return { ctx, options, calls, frames, scheduled, sizes, step }
}

test('canvas port replays reference frames, schedules at most one draw and ignores late callbacks', async () => {
  const { ctx, options, calls, scheduled, step } = mock()
  const host = canvasAdapter(ctx, options)
  assert.deepEqual(
    await verifyAdapter(host, () => {
      host.flush()
      return host.display.snapshot()
    }),
    { steps: 11, peakNodes: 17 },
  )
  assert.ok(calls.some((c) => c[0] === 'fillText' && c[1] === '你好 🌍'))
  assert.equal(scheduled.length, 1)
  const total = calls.length
  step()
  assert.equal(calls.length, total)
  assert.equal(
    calls.filter((c) => c[0] === 'save').length,
    calls.filter((c) => c[0] === 'restore').length,
  )
})

test('canvas damage unions old and new bounds, draws covered lower layers, and resizes in pixels', () => {
  const { ctx, options, calls, frames, sizes, scheduled, step } = mock()
  const app = (value, gap = 5) =>
    h(
      View,
      { style: { background: '#ff2222', height: 600, gap } },
      h(Text, { style: { width: value ? 170 : 115, height: 25 } }, value || 'Before'),
      h(Button, { onPress: () => {} }, 'Unaffected'),
    )
  const surface = mountCanvas(ctx, app(0), options)
  step()
  assert.deepEqual(sizes, [[780, 1200]])
  assert.deepEqual(frames[0].damage, { x: 0, y: 0, width: 780, height: 1200 })
  calls.length = 0
  surface.render(app(123))
  surface.render(app(0))
  assert.equal(scheduled.length, 1)
  step()
  assert.deepEqual(frames.at(-1).damage, { x: 0, y: 0, width: 342, height: 52 })
  assert.equal(frames.at(-1).drawn, 2)
  assert.ok(!calls.some((c) => c.includes('Unaffected')))
  surface.render(app(0, 0))
  step()
  surface.render(app(123, 0))
  step()
  // The 2px antialiasing guard also touches the next box when there is no gap.
  assert.equal(frames.at(-1).drawn, 3)
  assert.equal(frames.at(-1).damage.height, 52)
  surface.resize({ width: 322, height: 351, scale: 2.625 })
  step()
  assert.deepEqual(sizes.at(-1), [846, 922])
  assert.equal(frames.at(-1).damage.height, 922)
  surface.unmount()
})

test('canvas tap, controlled editing, image sizing and scrolling do not depend on a browser', async () => {
  let editing,
    change,
    submit,
    pressed = 0
  const { ctx, options, calls, step, frames } = mock()
  const picture = {}
  const field = h(TextInput, {
    label: 'Search',
    value: 'OK',
    onChangeText: (v) => {
      change = v
    },
    onSubmitEditing: (v) => {
      submit = v
    },
  })
  const app = h(
    View,
    {},
    h(Button, { onPress: () => pressed++ }, 'Go'),
    field,
    h(Image, { source: 'mark', fit: 'contain', style: { width: 120, height: 80 } }),
  )
  const surface = mountCanvas(ctx, app, {
    ...options,
    image: () => ({ source: picture, width: 100, height: 50 }),
    onInput: (p) => {
      editing = p
    },
  })
  step()
  assert.ok(surface.tap(10, 10))
  assert.equal(pressed, 1)
  assert.equal(surface.tap(1, -5), false)
  assert.ok(surface.tap(35, 64))
  assert.equal(editing.role, 'input')
  assert.equal(surface.edit(editing.id, '你好'), 'OK')
  assert.equal(change, '你好')
  assert.equal(surface.submit(editing.id), true)
  assert.equal(submit, 'OK')
  assert.deepEqual(calls.find((c) => c[0] === 'drawImage').slice(1, 6), [picture, 0, 100, 120, 60])
  const list = h(WindowList, {
    count: 100000,
    rowHeight: 45,
    renderRow: (i) =>
      h(
        Button,
        {
          style: { height: 45 },
          onPress: () => {
            pressed = i
          },
        },
        'Row ' + i,
      ),
  })
  surface.render(list)
  surface.scroll(1e8)
  step()
  assert.equal(surface.offset, 4500000 - 600)
  assert.equal(surface.tap(100, 599), true)
  assert.equal(pressed, 99999)
  assert.ok(frames.at(-1).drawn <= 15)
  assert.ok(calls.some((c) => c[0] === 'fillText' && c[1] === 'Row 99999'))
  assert.ok(surface.display.size < 100)
  surface.render(app)
  await Promise.resolve()
  step()
  assert.equal(surface.offset, 0)
  surface.render(list)
  step()
  assert.equal(surface.hit(100, 20).text, 'Row 0')
  surface.unmount()
  assert.equal(surface.tap(100, 20), false)
})

test('partial canvas transitions can reverse without a stale or discontinuous frame', () => {
  const { ctx, options, step, calls, scheduled } = mock()
  const app = (background) =>
    h(View, { style: { width: 40, height: 20, background, transitionMs: 100 } })
  const surface = mountCanvas(ctx, app('#000000'), options)
  step()
  const color = () =>
    calls
      .filter((c) => c[0] === 'fillRect')
      .at(-1)
      .at(-1)
  surface.render(app('#ffffff'))
  step(50)
  assert.equal(color(), '#808080ff')
  surface.render(app('#000000'))
  step()
  assert.equal(color(), '#808080ff')
  step(50)
  assert.equal(color(), '#404040ff')
  step(50)
  assert.equal(color(), '#000000')
  assert.equal(scheduled.length, 0)
  surface.unmount()
})

test('canvas without requestFrame flushes once in a microtask and does not animate on a timer', async () => {
  const { ctx, options, frames } = mock()
  const surface = mountCanvas(ctx, h(Text, {}, 'first'), { ...options, requestFrame: undefined })
  surface.render(h(Text, { style: { transitionMs: 100, color: '#808080' } }, 'second'))
  assert.equal(frames.length, 0)
  await Promise.resolve()
  assert.equal(frames.length, 1)
  surface.unmount()
})

test('one plugin boots the real Studio directly on a canvas without window, DOM or Page', async (t) => {
  const { portable } = await import('../packages/cli/dist/portable.js')
  const { readConfig } = await import('../packages/cli/dist/config.js')
  const { runInNewContext } = await import('node:vm')
  const { mkdtemp, rm, readFile } = await import('node:fs/promises')
  const { resolve, join } = await import('node:path')
  const root = resolve('examples/studio')
  const out = await mkdtemp(resolve('tests/panel-output-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  await portable(root, await readConfig(root), 'panel', false, true, { out, watch: () => {} })
  const code = await readFile(join(out, 'panel.js'), 'utf8')
  const { ctx, options, step, calls, frames } = mock()
  let surface
  const env = {
    console,
    setTimeout,
    clearTimeout,
    sinexPanel: {
      ...options,
      viewport: { ...viewport, height: 844 },
      context: ctx,
      connect: (app) => {
        surface = app
      },
    },
  }
  runInNewContext(code, env, { timeout: 5000, contextCodeGeneration: { strings: false, wasm: false } })
  try {
    step()
    assert.ok(calls.some((c) => c.includes('Shared React state')))
    assert.ok(surface.tap(90, 245))
    step()
    assert.ok(calls.some((c) => c.includes('1')))
    assert.ok(frames.at(-1).drawn < frames[0].drawn)
    assert.ok(frames.at(-1).damage.height < 220)
    assert.ok(surface.tap(110, 620))
    surface.scroll(5200000)
    step()
    assert.ok(calls.some((c) => c.includes('Record 100000')))
    assert.ok(surface.display.size < 130)
  } finally {
    surface.unmount()
  }
})
