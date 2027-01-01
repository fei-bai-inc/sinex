import assert from 'node:assert/strict'
import { createSurface, DisplayList } from 'sinex/renderer'
import { createFrameWriter } from 'sinex/binary'
import { miniAdapter } from 'sinex/mini'
import { createMiniState } from 'sinex/mini-testing'
import { resident } from '../fixtures/Resident.jsx'

const count = 10000
const keys = Array.from({ length: count }, (_, i) => i)
const colors = new Map()
const host = createMiniState()
const mini = miniAdapter(host, 'wechat', undefined, { dataFormat: 'indexed', compact: true })
const display = new DisplayList()
let sxBytes, metrics
const encode = createFrameWriter((bytes, length) => {
  sxBytes = length ?? bytes.byteLength
})
const frames = []
const page = createSurface(
  {
    platform: 'bench',
    commit(frame) {
      display.apply(frame)
      encode(frame)
      mini.commit(frame)
    },
    trace(data) {
      metrics = data
    },
  },
  { width: 390, height: 844, scale: 2 },
)
function run(op, expected, execute = () => page.render(resident(keys, colors, 32))) {
  const cpu = process.cpuUsage()
  const start = performance.now()
  execute()
  const ms = performance.now() - start
  const used = process.cpuUsage(cpu)
  const patchBytes = host.patchBytes.at(-1)
  frames.push({
    op,
    ms,
    cpuUs: used.user + used.system,
    sxBytes,
    patchBytes,
    rss: process.memoryUsage.rss(),
    ...metrics,
  })
  assert.equal(metrics.changed, expected, op)
  assert.equal(display.size, keys.length)
  assert.equal(host.data.order.length, keys.length)
}
run('mount', count)
const id = display.snapshot().nodes[0].id
let accepted
run('input', 1, () => {
  accepted = page.edit(id, '已编辑', 1)
})
assert.equal(accepted, '已编辑')
assert.equal(host.data.nodes[host.data.order[0]][4], '已编辑')
if (process.argv[2] === 'updates') {
  for (const [n, color] of [
    [1, '#112233'],
    [100, '#445566'],
    [1000, '#778899'],
    [10000, '#eeeeee'],
  ]) {
    for (let i = 0; i < n; i++) colors.set(i, color)
    run('update' + n, n)
  }
  keys.unshift(count)
  run('prepend', count + 1)
  keys.reverse()
  run('reverse', count)
  assert.equal(host.data.nodes[host.data.order.at(-2)][4], '已编辑')
}
keys.length = 0
run('unmount', 0, page.unmount)
mini.dispose()
console.log(JSON.stringify(frames))
