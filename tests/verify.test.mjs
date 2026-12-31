import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { AdapterProbe, verifyAdapter } from 'sinex/testing'
import { createMiniState, readMiniState, verifyMiniPage } from 'sinex/mini-testing'
import { createMiniPage, miniAdapter } from 'sinex/mini'
import { verifyMiniTargets } from '../packages/cli/dist/verify.js'
import { validate } from '../packages/cli/dist/config.js'

const dialect = {
  name: 'pocket',
  api: 'pocket',
  directive: 'p',
  separator: '-',
  loop: 'in',
  keyed: false,
  markup: 'pxml',
  stylesheet: 'pcss',
  tap: 'onTap',
  input: 'onType',
  confirm: 'onConfirm',
}
const base = { name: 'Portable', id: 'dev.sinex.probe', entry: 'app.tsx', miniPrograms: [dialect] }

test('new mini dialect can check a real multi-page project without launching it or touching dist', async (t) => {
  const root = await mkdtemp(resolve('tests/mini-check-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(
    join(root, 'app.tsx'),
    "throw Error('Do not launch app');export default function App(){return null}",
  )
  const out = join(root, 'dist/pocket')
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'app.json'), 'IDE state')
  const calls = []
  let temp
  const config = validate({
    ...base,
    miniPages: [{ path: 'pages/list/index' }],
    miniPrograms: [
      {
        ...dialect,
        async verify(info) {
          temp = info.outDir
          assert.equal(info.target, 'pocket')
          assert.deepEqual(info.pages, ['pages/home/index', 'pages/list/index'])
          const xml = await readFile(join(info.outDir, 'pages/list/index.pxml'), 'utf8')
          assert.match(xml, /p-for="item in order"/)
          assert.doesNotMatch(xml, /p-key=/)
          assert.match(xml, /nodes\[item\]\.css/)
          assert.match(xml, /onType="input" onConfirm="submit"/)
          calls.push('vendor')
        },
      },
    ],
    mini: {
      pocket: {
        dataFormat: 'plain',
        setDataMode: 'coalesce',
        maxBytes: 1500000,
        verify(project) {
          assert.ok(project.bytes > project.scriptBytes && project.styleBytes > 0)
          calls.push('app')
        },
      },
    },
  })
  const [result] = await verifyMiniTargets(root, config, 'pocket')
  assert.deepEqual(calls, ['vendor', 'app'])
  assert.equal(result.checks, 2)
  assert.equal(result.probe.steps, 11)
  assert.equal(result.probe.peakNodes, 17)
  assert.equal(result.probe.patchBytes.length, 10)
  assert.equal(await readFile(join(out, 'app.json'), 'utf8'), 'IDE state')
  await assert.rejects(readFile(join(temp, 'app.json')), { code: 'ENOENT' })
  await assert.rejects(
    verifyMiniTargets(root, validate({ ...base, mini: { pocket: { maxBytes: 1 } } }), 'pocket'),
    /Verify pocket .* exceeds maxBytes 1/,
  )
  await assert.rejects(
    verifyMiniTargets(
      root,
      validate({
        ...base,
        mini: {
          pocket: {
            verify: () => {
              throw Error('vendor failed')
            },
          },
        },
      }),
      'pocket',
    ),
    /Verify pocket .*vendor failed/,
  )
  await assert.rejects(
    verifyMiniTargets(root, validate({ ...base, mini: { pocket: { maxBytes: -1 } } }), 'pocket'),
    /positive integer/,
  )
  await assert.rejects(verifyMiniTargets(root, config, 'windows'), /mini-program target/)
  await assert.rejects(
    verifyMiniTargets(
      root,
      validate({ ...base, mini: { pocket: { setDataMode: 'unsafe' } } }),
      'pocket',
    ),
    /Invalid setData mode/,
  )
})

test('captured mini states survive JSON round trips and reject invalid slot paths', async () => {
  for (const dataFormat of ['plain', 'indexed', 'rows']) {
    const host = createMiniState()
    await verifyAdapter(miniAdapter(host, 'pocket', undefined, { dataFormat, compact: true }), () =>
      readMiniState(structuredClone(host.data)),
    )
    assert.equal(host.patchBytes.length, 11)
    assert.equal(host.snapshot().nodes.length, 0)
  }
  const host = createMiniState()
  assert.throws(() => host.setData({ 'nodes[0].__proto__': 'x' }), /Unexpected/)
  assert.throws(() => host.setData({ 'nodes[5]': [] }), /Sparse/)
  host.setData({ order: [2] })
  assert.throws(() => host.snapshot(), /Missing mini slot/)
})

test('page conformance catches a disconnected vendor event and always unloads', () => {
  let device,
    disposed = 0
  const page = createMiniPage(AdapterProbe, { getSystemInfoSync: () => device }, 'pocket', undefined, {
    dataFormat: 'indexed',
    compact: true,
    extension: () => ({ dispose: () => disposed++ }),
  })
  page.input = () => {}
  assert.throws(
    () =>
      verifyMiniPage(page, ({ width, height, scale }) => {
        device = { windowWidth: width, windowHeight: height, pixelRatio: scale }
      }),
    /edit .*\.text expected/,
  )
  assert.equal(disposed, 1)
})
