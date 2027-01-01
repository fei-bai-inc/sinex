import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createMiniState } from 'sinex/mini-testing'
import { validate } from '../../packages/cli/dist/config.js'
import { portable } from '../../packages/cli/dist/portable.js'
import { compile, compiledPage } from '../../tests/support/wx-compiler.mjs'
import { miniLimit } from './gates.mjs'

const read = (file) => readFile(file, 'utf8')
const home = 'pages/home/index'
const execute = (code, context) =>
  runInNewContext(code, context, {
    timeout: 3000,
    contextCodeGeneration: { strings: false, wasm: false },
  })

async function build(root, n, version) {
  await mkdir(root, { recursive: true })
  const pages = Array.from({ length: n }, (_, i) => ({
    path: i ? `pages/order${i}/index` : home,
    entry: `Order${i}.tsx`,
  }))
  for (const [i, p] of pages.entries()) {
    await writeFile(
      join(root, p.entry),
      `
      import {Text} from 'sinex'
      globalThis.loaded.push(${i})
      export default function Order(){ return <Text>${version} order ${i}</Text> }
    `,
    )
  }
  const config = validate({
    id: 'dev.sinex.routes',
    name: 'Routes',
    entry: pages[0].entry,
    miniPages: pages.slice(1),
  })
  const out = await portable(root, config, 'wechat', false, false)
  const manifest = JSON.parse(await read(join(out, 'app.json')))
  const files = await readdir(out, { recursive: true, withFileTypes: true })
  const bytes = await Promise.all(
    files
      .filter((f) => f.isFile())
      .map(async (f) => (await readFile(join(f.parentPath, f.name))).length),
  )
  return { out, manifest, bytes: bytes.reduce((a, b) => a + b, 0), routes: pages.map((p) => p.path) }
}

// Evaluate the actual entry and everything it synchronously requires. A module initializer is
// observable even if the CLI changes chunk names, compresses strings or inlines the dependency.
async function entry(app, route, from = app) {
  const loaded = [],
    required = []
  let definition
  const wx = { getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }) }
  const base = { loaded, console, wx, setTimeout, clearTimeout }
  const file = join(app.out, route + '.js')
  const source = await read(file)
  execute(source, {
    ...base,
    Page(p) {
      definition = p
    },
    require(id) {
      required.push(id)
      const module = { exports: {} }
      const path = resolve(from.out, dirname(route), id)
      execute(readFileSync(path, 'utf8'), { ...base, module, exports: module.exports })
      return module.exports
    },
  })
  const host = createMiniState()
  definition.onLoad.call(host)
  try {
    return { loaded, required, text: host.snapshot().nodes.map((p) => p.text) }
  } finally {
    definition.onUnload.call(host)
  }
}

export async function packages(run, root) {
  for (const n of [2, 20, 100]) {
    let app
    await run(
      'L2',
      `routes-${n}-cold`,
      async (data) => {
        app = await build(join(root, 'routes-' + n), n, 'v2')
        const last = app.routes.at(-1)
        data.bytes = app.bytes
        data.subpackages = app.manifest.subPackages ?? app.manifest.subpackages ?? []
        data.routes = app.manifest.pages.length
        assert.deepEqual(app.manifest.pages, app.routes)
        data.direct = await entry(app, last)
        assert.deepEqual(data.direct.text, ['v2 order ' + (n - 1)])
        assert.ok(app.bytes <= miniLimit, 'unsplit package exceeds budget')
      },
      'build',
    )
    if (!app) continue
    await run(
      'L2',
      `routes-${n}-private`,
      async (data) => {
        Object.assign(data, await entry(app, home))
        assert.deepEqual(data.text, ['v2 order 0'])
        assert.deepEqual(data.loaded, [0], 'private routes evaluated while entering Home')
      },
      'build',
    )
    await run(
      'L2',
      `wcc-wcsc-${n}`,
      (data) => {
        data.commands = ['wcsc ./app.wxss']
        data.styles = compile(app.out, 'wcsc', './app.wxss').length
        assert.ok(data.styles > 0)
        data.pages = []
        for (const path of [home, app.routes.at(-1)]) {
          data.commands.push(`wcc -d ./${path}.wxml`, `wcsc ./${path}.wxss`)
          const { draw, styles } = compiledPage(app.out, './' + path)
          assert.equal(typeof draw, 'function')
          data.pages.push([path, styles.length])
        }
      },
      'vendor',
    )
    if (n !== 2) continue
    const old = await build(join(root, 'old'), n, 'v1')
    for (const [label, from] of [
      ['missing', { out: join(root, 'absent') }],
      ['wrong-version', old],
    ]) {
      await run(
        'L2',
        label,
        async (data) => {
          data.source = label
          const result = await entry(app, app.routes[1], from)
          data.text = result.text
          assert.ok(
            result.text.some((value) => /retry|reload|重试|重新加载/i.test(value)),
            'expected recovery UI, received ' + result.text,
          )
        },
        'build',
      )
    }
    await run(
      'L2',
      'whole-build-upgrade-rollback',
      async (data) => {
        data.views = []
        for (const [version, current] of [
          ['v1', old],
          ['v2', app],
          ['v1', old],
        ]) {
          const result = await entry(current, current.routes[1])
          data.views.push(result.text)
          assert.deepEqual(result.text, [version + ' order 1'])
        }
      },
      'build',
    )
  }
}
