// Replay newly generated Page bundles against the ordered live nodes that
// were saved with each Douyin simulator capture. No device is driven here.
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { miniPrograms } from '@sinex/cli'
import { createMiniState, readMiniState } from 'sinex/mini-testing'
import { portable } from '../packages/cli/dist/portable.js'
import { readConfig } from '../packages/cli/dist/config.js'
import { hash, loadHosts } from './report/hosts.mjs'

const baseline = JSON.parse(await readFile('docs/results/mini-runtime.json', 'utf8'))
const builds = JSON.parse(await readFile('docs/results/mini-builds.json', 'utf8'))
const { frames, states } = loadHosts('docs/results')
assert.deepEqual(Object.keys(baseline).sort(), Object.keys(states).sort())
const screen = {
  windowWidth: 393,
  windowHeight: 741,
  pixelRatio: 3,
  screenHeight: 852,
  safeArea: { bottom: 818 },
}
const results = []
const transfers = []
// Deliberately synthetic windows, in logical units. Exercise both sides of
// each example breakpoint and alternate gesture insets on a mounted page.
const windows = [
  [320, 480, 2, 0],
  [327, 255, 3, 0],
  [346, 690, 3.125, 22],
  [364, 708, 3, 0],
  [365, 720, 3.5, 28],
  [379, 720, 2, 0],
  [380, 720, 2, 0],
  [390, 753, 3, 34],
  [402, 776, 3, 34],
  [412, 826, 2.625, 24],
  [639, 694, 2, 0],
  [640, 694, 2, 0],
  [717, 673, 3.125, 20],
  [719, 650, 2, 20],
  [720, 650, 2, 20],
  [744, 1020, 2, 20],
  [920, 620, 1, 0],
  [1032, 1260, 2, 20],
  [844, 300, 3, 21],
]
const resizeSamples = new Map()
// Direct bindings inline top in the position properties. Indexed templates
// append it to a shared style. Preserve every other declaration and its order.
function comparableRow({
  role,
  label,
  text,
  checked,
  disabled,
  css,
  placeholder,
  source,
  mode,
  x,
  y,
  w,
  h,
  ...extra
}) {
  assert.deepEqual(extra, {})
  const top = 'top:' + y + 'px;'
  assert.equal(css.split(top).length, 2)
  return {
    role,
    label,
    text,
    checked,
    disabled,
    css: css.replace(top, '') + top,
    placeholder,
    source,
    mode,
    x,
    y,
    w,
    h,
  }
}
const sample = (data) => ({
  safeBar: data.safeBar,
  safePage: data.safePage,
  height: data.height,
  // Internal allocator IDs and style slot indices have no semantic meaning.
  nodes: readMiniState(data).nodes.map(({ id, ...fields }, i) =>
    Array.isArray(data.nodes[data.order[i]]) ? fields : comparableRow(fields),
  ),
})
const execute = (js, env) =>
  runInNewContext(js, env, { timeout: 5000, contextCodeGeneration: { strings: false, wasm: false } })
async function verify(d, app, out, direct) {
  const read = (file) => readFile(join(out, file), 'utf8')
  const history = []
  let viewport = screen
  const api = {
    getSystemInfoSync: () => viewport,
    navigateTo({ url, success }) {
      history.push(url)
      success()
    },
    ...(d.name === 'alipay'
      ? {
          setClipboard({ text, success }) {
            history.push(text)
            success()
          },
        }
      : {
          setClipboardData({ data, success }) {
            history.push(data)
            success()
          },
        }),
  }
  const env = { [d.api]: api, console, setTimeout, clearTimeout }
  const shared = { exports: {} }
  if (app === 'palette')
    execute(await read('sinex-pages.js'), { ...env, module: shared, exports: shared.exports })
  async function open(path = 'pages/home/index', query = {}) {
    let page
    execute(await read(path + '.js'), {
      ...env,
      Page(p) {
        page = p
      },
      require(file) {
        assert.equal(resolve(out, dirname(path), file), join(out, 'sinex-pages.js'))
        return shared.exports
      },
    })
    const host = createMiniState()
    if (direct) {
      const send = host.setData
      host.setData = (patch, done) => {
        send(patch)
        const { nodes, order } = host.data
        assert.equal(nodes.length, order.length)
        assert.ok(nodes.every((n, i) => n && !Array.isArray(n) && order[i] === i))
        done?.()
      }
    }
    function measure(action, run) {
      const start = host.patchBytes.length
      run()
      transfers.push({
        target: d.name,
        app,
        path,
        format: direct ? 'rows' : 'indexed',
        action,
        bytes: host.patchBytes.slice(start),
      })
    }
    const event = (label) => ({ currentTarget: { dataset: { id: host.byLabel(label).id } } })
    measure('load', () => page.onLoad.call(host, query))
    page.onShow.call(host)
    return {
      tap(label) {
        measure(label, () => page.tap.call(host, event(label)))
      },
      // Clipboard responses render on React's scheduler, after the native
      // callback. Wait for a committed patch instead of sleeping for a frame.
      async tapAndCommit(label) {
        const send = host.setData
        let timer
        try {
          await new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Error(d.name + ' no commit after ' + label)), 2000)
            host.setData = (...args) => {
              send(...args)
              resolve()
            }
            page.tap.call(host, event(label))
          })
        } finally {
          clearTimeout(timer)
          host.setData = send
        }
      },
      input(label, value) {
        measure(label, () => page.input.call(host, { ...event(label), detail: { value } }))
      },
      scroll(scrollTop) {
        measure('scroll ' + scrollTop, () => page.onPageScroll.call(host, { scrollTop }))
      },
      labels() {
        return host.snapshot().nodes.map((node) => node.label)
      },
      resizeAndRestore() {
        const original = sample(host.data)
        const resize = (info) => {
          viewport = info
          const { windowWidth, windowHeight } = info
          page.onResize.call(host, { size: { windowWidth, windowHeight } })
          return sample(host.data)
        }
        for (const [w, h, dpr, inset] of windows) {
          const context = [app, d.name, w, h].join(' ')
          const state = resize({
            windowWidth: w,
            windowHeight: h,
            pixelRatio: dpr,
            screenTop: 64,
            screenHeight: h + 64,
            safeArea: { bottom: h + 64 - inset },
          })
          const root = state.nodes[0]
          assert.equal(root.w, w, context)
          assert.equal(state.safeBar ?? 0, inset, context)
          assert.equal(state.height, root.h + inset, context)
          assert.ok(state.height >= h, context + ' short page')
          for (const node of state.nodes) {
            assert.ok(
              node.x >= 0 && node.w >= 0 && node.x + node.w <= w + 0.02,
              context + ' horizontal overflow ' + node.label,
            )
            assert.ok(
              node.y >= 0 && node.h >= 0 && node.y + node.h <= root.h + 0.02,
              context + ' vertical overflow ' + node.label,
            )
          }
          const find = (name) => {
            const node = state.nodes.find((n) => n.label === name)
            assert.ok(node, context + ' missing ' + name)
            return node
          }
          if (app === 'studio') {
            const caption = find('共享 React 状态')
            const heading = find('今日任务')
            assert.equal(caption.x, Math.max(w - 920, 0) / 2 + (w < 380 ? 14 : 22) + 24, context)
            assert.ok(find('Sinex').css.includes('font-size:' + (w < 365 ? 22 : 28) + 'px'), context)
            if (w >= 720)
              assert.ok(heading.x > caption.x + caption.w && heading.y < caption.y + caption.h, context)
            else assert.ok(heading.y > find('加一').y + find('加一').h, context)
            assert.ok(find('新任务').x + find('新任务').w < find('添加').x, context)
          } else if (app === 'stride') {
            assert.equal(
              find('Training log').x,
              Math.max(w - 720, 0) / 2 + (w < 640 ? 14 : 28),
              context,
            )
            assert.equal(find('Search runs').text, 'tempo', context)
            find('22.6 mi')
            find('28 activities')
          } else {
            const back = find('返回色谱')
            assert.equal(root.h - back.y - back.h, 24, context + ' last button')
            assert.ok(find('复制色值').y + find('复制色值').h < find('下一色').y, context)
          }
          const key = app + '/' + w
          const digest = hash(JSON.stringify(state))
          if (!resizeSamples.has(key))
            resizeSamples.set(key, {
              app,
              w,
              h,
              dpr,
              inset,
              nodes: state.nodes.length,
              digest,
              targets: [],
            })
          const row = resizeSamples.get(key)
          assert.equal(digest, row.digest, context + ' ordered nodes differ')
          row.targets.push(d.name)
        }
        assert.deepEqual(resize(screen), original, d.name + ' resize round trip ' + app)
      },
      close() {
        page.onHide.call(host)
        page.onUnload.call(host)
      },
      compare(name) {
        const id = app + '-' + name
        const context = d.name + ' ' + id
        const reference = baseline[id]
        assert.equal(path, reference.path)
        assert.equal(frames['douyin/' + id].sha256, reference.screenshot)
        const original = sample(reference.data)
        const current = sample(host.data)
        assert.equal(current.height, original.height, context + ' height')
        assert.equal(current.safeBar, original.safeBar, context + ' safe area')
        assert.equal(current.safePage, original.safePage, context + ' background')
        assert.equal(current.nodes.length, original.nodes.length, context + ' count')
        for (const [i, node] of current.nodes.entries())
          assert.deepEqual(node, original.nodes[i], context + ' node ' + i)
        results.push({ target: d.name, id, nodes: current.nodes.length })
      },
    }
  }
  const home = await open()
  try {
    if (app === 'studio') {
      home.compare('first')
      home.tap('中文')
      home.compare('zh')
      home.resizeAndRestore()
      home.tap('EN')
      home.tap('Increment')
      home.tap('Switch the theme')
      home.tap('Dark')
      home.compare('dark')
      home.tap('Light')
      home.tap('Reset')
      home.tap('Switch the theme')
      home.input('New task', 'Entry')
      home.compare('edit')
      home.input(
        'New task',
        'Entry for the mobile and desktop layout review with different font sizes and accessible controls',
      )
      home.tap('Add')
      home.compare('wrap')
      home.scroll(60)
      home.compare('bottom')
      home.scroll(0)
      home.tap('Explore 100,000 rows')
      home.compare('list')
      // Same virtual window as the capture. The compositor owns sub-row scrolling.
      home.scroll(960)
      home.compare('scroll')
    } else if (app === 'stride') {
      home.compare('home')
      home.tap('Change units')
      home.compare('units')
      home.input('Search runs', 'tempo')
      home.compare('filter')
      home.resizeAndRestore()
    } else {
      home.compare('home')
      home.tap('查看晴空')
      assert.deepEqual(history, ['/pages/color/index?id=0'])
      const detail = await open('pages/color/index', { id: '0' })
      try {
        detail.compare('detail')
        detail.resizeAndRestore()
        await detail.tapAndCommit('复制色值')
        assert.equal(history.at(-1), '#345DDD')
        assert.ok(detail.labels().includes('已复制'))
      } finally {
        detail.close()
      }
      delete api.setClipboard
      delete api.setClipboardData
      const fallback = await open('pages/color/index', { id: '0' })
      try {
        assert.ok(!fallback.labels().includes('复制色值'))
        assert.ok(fallback.labels().includes('下一色'))
      } finally {
        fallback.close()
      }
    }
  } finally {
    home.close()
  }
}
await mkdir('test-results', { recursive: true })
const work = await mkdtemp(resolve('test-results/scene-'))
try {
  let reference
  for (const direct of [false, true]) {
    results.length = 0
    resizeSamples.clear()
    for (const [app, example] of [
      ['studio', 'studio'],
      ['stride', 'restyle'],
      ['palette', 'mini-pages'],
    ]) {
      const root = resolve('examples', example)
      const config = await readConfig(root)
      for (const d of miniPrograms) {
        const out = join(work, app, d.name)
        const settings = direct
          ? {
              ...config,
              mini: { ...config.mini, [d.name]: { ...config.mini?.[d.name], dataFormat: 'rows' } },
            }
          : config
        await portable(root, settings, d.name, false, false, { out, watch() {} })
        const expected = builds[example + '/' + d.name]
        if (expected && !direct) {
          for (const [name, digest] of Object.entries(expected)) {
            // Page behavior is checked below. For an exact reproduction on
            // the capture machine, also compare the minified bundles and IDs.
            if (
              !process.argv.includes('--verify-files') &&
              (name.endsWith('.js') || name === 'project.config.json')
            )
              continue
            assert.equal(
              hash(await readFile(join(out, name))),
              digest,
              example + '/' + d.name + '/' + name + ' changed since capture',
            )
          }
        }
        await verify(d, app, out, direct)
      }
    }
    const nodes = results.reduce((total, row) => total + row.nodes, 0)
    assert.equal(
      new Set(results.map((r) => r.target + '/' + r.id)).size,
      miniPrograms.length * Object.keys(states).length,
    )
    console.log(
      direct ? 'rows' : 'indexed',
      'Replayed',
      results.length,
      'states from generated mini programs ·',
      nodes,
      'ordered nodes match',
    )
    const suffix = direct ? '-rows' : ''
    await writeFile(
      'test-results/mini-scenes' + suffix + '.json',
      JSON.stringify(results, null, 2) + '\n',
    )
    assert.equal(resizeSamples.size, windows.length * 3)
    const sizes = [...resizeSamples.values()]
    for (const row of sizes)
      assert.deepEqual(
        row.targets,
        miniPrograms.map((d) => d.name),
      )
    console.log(
      'Simulated resize checks',
      sizes.length * miniPrograms.length,
      'plus',
      3 * miniPrograms.length,
      'round trips',
    )
    if (direct) assert.deepEqual(sizes, reference, 'rows and indexed resize states differ')
    else reference = sizes
    await writeFile(
      'test-results/mini-resize' + suffix + '.json',
      JSON.stringify(sizes, null, 2) + '\n',
    )
    if (process.argv.includes('--verify-files')) {
      const previous = JSON.parse(await readFile('docs/results/mini-resize.json', 'utf8'))
      assert.deepEqual(sizes, previous, 'Resize samples changed since the capture build')
    }
  }
  await writeFile('test-results/mini-transport.json', JSON.stringify(transfers, null, 2) + '\n')
  if (process.argv.includes('--verify-files')) {
    const saved = JSON.parse(await readFile('docs/results/peers/probes/transport.json', 'utf8'))
    assert.deepEqual(transfers, saved, 'Change in serialized mini-program patch sizes')
  }
} finally {
  await rm(work, { recursive: true, force: true })
}
