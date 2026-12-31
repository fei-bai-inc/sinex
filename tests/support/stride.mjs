import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { bundleFor } from '../../packages/cli/dist/portable.js'
import { readConfig } from '../../packages/cli/dist/config.js'

export const root = resolve('examples/restyle')
export const sources = {
  row: '../../tests/bench/stride.tsx',
  label: 'src/App.tsx',
}
async function replay(config, entry) {
  const bytes = await bundleFor(
    root,
    { ...config, entry },
    'wechat',
  )(`
    import {render} from 'sinex/testing'
    import {createElement} from 'react'
    globalThis.app=render(createElement(App),{trace: globalThis.trace})
  `)
  const commits = []
  const vm = { console, setTimeout, clearTimeout, trace: (record) => commits.push(record) }
  runInNewContext(Buffer.from(bytes).toString(), vm, { timeout: 5000 })
  const { app } = vm
  const frames = []
  const capture = () =>
    frames.push({
      height: app.display.contentHeight,
      nodes: [...app.display].map(({ id, ...paint }) => paint),
    })
  const units = () => assert.ok(app.press(app.byLabel('Change units').id))
  const input = (q) => assert.equal(app.edit(app.byLabel('Search runs').id, q), q)
  try {
    for (const width of [390, 320, 768]) {
      app.resize({ width, height: 844, scale: 3 })
      capture()
      units()
      capture()
      input('tempo')
      capture()
      units()
      capture()
      input('missing')
      capture()
      input('')
      capture()
    }
  } finally {
    app.unmount()
  }
  // Omit renderer-specific IDs and erase the test VM's foreign prototypes.
  return JSON.parse(JSON.stringify({ frames, toggle: commits[1] }))
}
export async function compareStride() {
  const config = await readConfig(root)
  const row = await replay(config, sources.row)
  const label = await replay(config, sources.label)
  assert.equal(row.frames.length, 18)
  let nodes = 0
  for (const [i, before] of row.frames.entries()) {
    const after = label.frames[i]
    assert.equal(after.height, before.height)
    assert.equal(after.nodes.length, before.nodes.length)
    for (const [k, item] of before.nodes.entries()) assert.deepEqual(after.nodes[k], item)
    nodes += before.nodes.length
  }
  assert.ok(row.toggle.measured > 0)
  assert.equal(label.toggle.measured, 0)
  assert.equal(row.toggle.changed, label.toggle.changed)
  assert.ok(row.toggle.changed > 20)
  return { states: row.frames.length, nodes, row: row.toggle, label: label.toggle }
}
