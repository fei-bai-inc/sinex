import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { createElement as h } from 'react'
import { Text, View, TextInput, Row } from 'sinex'
import { createSurface } from 'sinex/renderer'
import { miniAdapter } from 'sinex/mini'
import { withRowTemplate } from 'sinex/mini-repeat'
import { createMiniState } from 'sinex/mini-testing'
import { miniPrograms } from '@sinex/cli'
import { validate } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'
import { buildPeer } from '../scripts/peers/mini-build.mjs'
import { replay } from '../scripts/peers/mini-test.mjs'
import { validateMini, miniStats } from '../scripts/peers/mini-stats.mjs'

const evidence = (name) => JSON.parse(readFileSync('docs/results/peers/probes/' + name + '.json'))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const roles = ['view', 'text', 'text']
const options = { dataFormat: 'indexed', compact: true }
const size = { width: 392, height: 416, scale: 2, bottomInset: 24 }
const normalize = (state) => {
  const scene = state.snapshot()
  return {
    height: scene.contentHeight,
    safe: [state.data.safeBar, state.data.safePage],
    nodes: scene.nodes.map(({ id, ...n }) => JSON.parse(JSON.stringify(n))),
  }
}

test('row templates preserve paint order and switch back for custom labels, controls and styles', () => {
  const baseline = createMiniState()
  const packed = createMiniState()
  const patches = []
  const ordinary = createSurface(miniAdapter(baseline, 'wechat', undefined, options), size)
  const compact = createSurface(
    withRowTemplate(roles)(
      {
        setData(patch) {
          patches.push(patch)
          packed.setData(patch)
        },
      },
      'wechat',
      undefined,
      options,
    ),
    size,
  )
  let taps = 0
  const draw = ({
    label,
    press,
    color,
    edit,
    shift = 0,
    count = 8,
    last,
    slot,
    order = false,
  } = {}) => {
    const rows = Array.from({ length: count }, (_, index) => {
      const i = order ? count - index - 1 : index
      return h(
        Row,
        { key: i, style: { height: 41, background: color === i ? '#feebee' : '#ffffff', paddingX: 6 } },
        h(
          Text,
          {
            label: label === i ? 'Accessible' : undefined,
            onPress: press === i ? () => taps++ : undefined,
          },
          '第' + (i + shift) + '行',
        ),
        h(Text, {}, edit === i ? 'Changed' : 'Code ' + i),
      )
    })
    const scene = h(
      View,
      { style: { background: '#e2e4ef' } },
      h(TextInput, { label: 'Search', value: '标题', onChangeText: () => {} }),
      slot,
      ...rows,
      last,
    )
    ordinary.render(scene)
    compact.render(scene)
    assert.deepEqual(normalize(packed), normalize(baseline))
  }
  draw()
  assert.equal(packed.data.rowValues.length, 8)
  assert.equal(packed.data.rowFields.length, 3)
  draw({ edit: 3 })
  assert.deepEqual(patches.at(-1), { 'rowValues[3].t2': 'Changed' })
  draw({ label: 2 })
  assert.equal(packed.data.rowValues.length, 5)
  assert.equal(packed.byLabel('Accessible').text, '第2行')
  draw({ press: 7 })
  assert.deepEqual(packed.data.rowValues, [])
  assert.ok(compact.press(packed.byLabel('第7行', 'button').id))
  assert.equal(taps, 1)
  draw({ color: 4 })
  assert.equal(packed.data.rowValues.length, 3)
  draw({ slot: h(Text, { key: 'title' }, 'Header'), order: true })
  draw({ last: h(TextInput, { label: 'Footer', value: 'Tail', onChangeText: () => {} }) })
  assert.deepEqual(packed.data.rowValues, [])
  draw({ count: 2 })
  draw({ shift: 100 })
  for (const surface of [ordinary, compact]) surface.resize({ ...size, width: 336, bottomInset: 0 })
  assert.deepEqual(normalize(packed), normalize(baseline))
  assert.ok(packed.patchBytes.some((n) => n < 48))
  for (const surface of [ordinary, compact]) surface.unmount()
})

test('row template coalescing keeps pending insertions and removed rows behind one acknowledgement', () => {
  const state = createMiniState(),
    pending = []
  const surface = createSurface(
    withRowTemplate(['text'])(
      {
        setData: (patch, done) => pending.push(() => state.setData(patch, done)),
      },
      'douyin',
      undefined,
      { ...options, setDataMode: 'coalesce' },
    ),
    size,
  )
  const draw = (prefix, n) =>
    surface.render(
      h(View, {}, ...Array.from({ length: n }, (_, i) => h(Text, { key: prefix + i }, prefix + i))),
    )
  draw('a', 6)
  draw('b', 2)
  draw('c', 10)
  draw('d', 4)
  assert.equal(pending.length, 1)
  pending.shift()()
  assert.equal(state.data.rowValues.length, 6)
  assert.equal(pending.length, 1)
  pending.shift()()
  assert.deepEqual(
    state.snapshot().nodes.map((n) => n.text),
    ['d0', 'd1', 'd2', 'd3'],
  )
  draw('e', 1)
  pending.shift()()
  assert.deepEqual(
    state.snapshot().nodes.map((n) => n.text),
    ['e0'],
  )
  assert.throws(() => state.setData({ 'rowValues[3].t4': 'invalid' }))
  surface.unmount()
})

test('invalid and conflicting row hints are rejected before a project is written', async () => {
  for (const v of [null, {}, [], ['button'], [null], Array(17).fill('text'), Array(2)])
    assert.throws(() => withRowTemplate(v), /passive/)
  assert.throws(
    () =>
      withRowTemplate(['view'])(createMiniState(), 'test', undefined, {
        ...options,
        dataFormat: 'rows',
      }),
    /indexed/,
  )
})

test('real CLI apps and counterbalanced list probes agree on every row and return to the first section', async () => {
  const root = resolve('.')
  const temp = mkdtempSync(join(tmpdir(), 'sinex-row-template-'))
  try {
    for (const d of miniPrograms) {
      const folder = join(temp, 'production', d.name)
      const config = validate({
        id: 'dev.sinex.rows',
        name: 'Sinex Rows',
        entry: 'tests/peers/android/List.tsx',
        mini: { [d.name]: { rowTemplate: roles, setDataMode: 'coalesce' } },
      })
      const build = () => portable(root, config, d.name, false, true, { out: folder })
      await build()
      const base = join(folder, 'pages/home/index.')
      const markup = readFileSync(base + d.markup, 'utf8')
      assert.match(markup, /rowFields\[1\]\.dy/)
      assert.match(markup, /item.t1/)
      const trial = await buildPeer(d, {
        root: join(temp, 'trial'),
        rounds: 2,
        count: 4,
        warmup: 2,
        experiment: 'template',
      })
      assert.ok(readFileSync(join(trial, 'pages/home/index.' + d.markup), 'utf8').includes(markup))
      const result = replay(trial, d)
      assert.equal(result.experiment, 'template')
      replay(trial, d, { missingCallback: true })
      replay(trial, d, { corrupt: true })
      if (['wechat', 'douyin'].includes(d.name)) {
        for (const batch of [1, 2]) {
          const base = d.name + '-template-' + batch
          const measured = evidence(base)
          validateMini(measured, d.name)
          assert.throws(
            () => validateMini({ ...measured, experiment: 'invalid' }, d.name),
            /Unexpected mini-program/,
          )
          assert.equal(measured.experiment, 'template')
          for (const t of measured.trials) {
            const stats = miniStats(measured, t.mode, t.cells)
            // Nearest-rank P95 within a 50-sample condition is its 48th value.
            assert.equal(
              stats.p95ByRound[t.round - 1],
              t.samples.map((x) => x[1]).sort((a, b) => a - b)[47] / 1000,
            )
          }
          assert.equal(
            measured.trials.reduce((n, t) => n + t.samples.length, 0),
            1800,
          )
          const inputs = evidence(base + '-inputs')
          for (const ext of [d.markup, d.stylesheet]) {
            const path = 'pages/home/index.' + ext
            assert.equal(sha256(readFileSync(join(trial, path))), inputs[path])
          }
          const { data, mean, start, end } = evidence(base + '-host')
          assert.ok(Date.parse(end) > Date.parse(start) && data.length > 0)
          assert.ok(data.every((x) => x >= 0 && x <= 100))
          assert.equal(Number((data.reduce((a, b) => a + b, 0) / data.length).toFixed(2)), mean)
        }
      }
      let page
      const info = { windowWidth: 393, windowHeight: 416, pixelRatio: 2 }
      runInNewContext(
        readFileSync(base + 'js', 'utf8'),
        {
          [d.api]: { getWindowInfo: () => info },
          Page: (p) => {
            page = p
          },
          setTimeout,
          clearTimeout,
          console,
        },
        { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
      )
      const host = createMiniState()
      page.onLoad.call(host, {})
      const check = (first, last, top, pad) => {
        const nodes = host.snapshot().nodes
        assert.equal(host.data.rowValues.length, last - first + 1)
        assert.equal(nodes.length, (last - first + 1) * 3 + 1)
        assert.equal(nodes[1].y, top)
        assert.equal(nodes[1].x, pad)
        for (let n = first; n <= last; n++) {
          const offset = 1 + 3 * (n - first)
          assert.equal(nodes[offset + 1].text, 'Record ' + n)
          assert.equal(nodes[offset + 2].text, 'ID ' + String(n).padStart(6, '0'))
        }
      }
      check(1, 24, 148, 22)
      for (const first of [13, 70297, 25]) {
        page.onPageScroll.call(host, { scrollTop: 148 + (first - 1) * 52 })
        check(first - 4, first + 23, 148 + (first - 5) * 52, 22)
      }
      page.onPageScroll.call(host, { scrollTop: 0 })
      info.windowWidth = 350
      page.onResize.call(host, { size: info })
      check(1, 24, 140, 14)
      page.onUnload.call(host)
      config.mini[d.name].dataFormat = 'rows'
      await assert.rejects(build(), /rowTemplate requires/)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('real row template captures preserve all 16 text regions and measured pixel differences', () => {
  const decode = (shot) => {
    const bytes = Buffer.from(shot.image.split(',')[1], 'base64')
    assert.equal(sha256(bytes), shot.sha256)
    const png = PNG.sync.read(bytes)
    assert.deepEqual([png.width, png.height], [shot.width, shot.height])
    return png
  }
  const indexed = decode(evidence('dy-list-images-2').shots.sinex)
  for (const [platform, batch] of [
    ['dy', 1],
    ['dy', 2],
    ['wx', 2],
  ]) {
    const record = evidence(platform + '-template-images-' + batch)
    const { first, area, shots } = record
    assert.equal(first, 70297)
    const [a, b] = [shots.native, shots.template].map(decode)
    const wx = platform === 'wx'
    assert.deepEqual(
      [area.x, area.y, area.width, area.height],
      wx ? [0, 229, 709, 716] : [0, 342, 786, 832],
    )
    assert.deepEqual(
      [a.width, b.width, a.height, b.height],
      [area.width, area.width, wx ? 1588 : 1704, wx ? 1588 : 1704],
    )
    if (!wx) {
      for (const { rows, ids } of Object.values(shots)) {
        for (let n = first; n < first + 8; n++)
          assert.equal(ids[rows.indexOf(n)], String(n).padStart(6, '0'))
      }
      const crop = (image) =>
        image.data.subarray(area.y * image.width * 4, (area.y + area.height) * image.width * 4)
      assert.equal(sha256(crop(b)), sha256(crop(indexed)))
    }
    let pixels = 0,
      over16 = 0,
      max = 0
    const boxes = [a, b].map(() => Array.from({ length: 16 }, () => [Infinity, Infinity, -1, -1]))
    for (let y = 0; y < area.height; y++)
      for (let x = 0; x < area.width; x++) {
        const iy = y + area.y
        const p = (iy * a.width + x) * 4
        let diff = 0
        for (let i = 0; i < 3; i++) diff = Math.max(diff, Math.abs(a.data[p + i] - b.data[p + i]))
        if (diff) pixels++
        if (diff > 16) over16++
        max = Math.max(max, diff)
        for (let i = 0; i < 2; i++) {
          const { data } = i ? b : a
          if (data[p] >= 180 || data[p + 1] >= 180 || data[p + 2] >= 180) continue
          const box = boxes[i][Math.floor((8 * y) / area.height) * 2 + Number(x >= area.width / 2)]
          box[0] = Math.min(box[0], x)
          box[1] = Math.min(box[1], iy)
          box[2] = Math.max(box[2], x)
          box[3] = Math.max(box[3], iy)
        }
      }
    assert.deepEqual([pixels, over16, max], [area.pixels, area.over16, area.max])
    assert.ok(max <= (wx ? 4 : 2))
    assert.ok(boxes.flat().every(([x, y, r, b]) => r - x > 40 && b - y > 8))
    if (wx) {
      assert.deepEqual(boxes, record.boxes)
      assert.deepEqual(boxes[0], boxes[1])
      assert.equal(record.maxEdge, 0)
    }
  }
})
