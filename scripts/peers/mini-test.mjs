import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createMiniState } from 'sinex/mini-testing'
import { validateMini } from './mini-stats.mjs'

// Pure functional replay of the actual generated entry. No time reported here
// is allowed into the device comparison.
export function replay(out, d, { missingCallback = false, corrupt = false, hide = false } = {}) {
  const base = join(out, 'pages/home/index.')
  const markup = readFileSync(base + d.markup, 'utf8')
  const list = markup.includes('class="list-viewport"')
  if (list) assert.ok(markup.includes('Record {{item.n}}') && markup.includes('ID {{item.code}}'))
  else for (let i = 0; i < 24; i++) assert.ok(markup.includes('{{v' + i + '}}'))
  assert.ok(['nodes[item][4]', 'nodes[item].text', '{{item.text}}'].some((v) => markup.includes(v)))
  let definition,
    stamp = 0,
    uid = 0,
    steps = 0
  const tasks = new Map()
  function later(f, ms = 0) {
    tasks.set(++uid, { f, time: stamp + ms })
    return uid
  }
  runInNewContext(
    readFileSync(base + 'js', 'utf8'),
    {
      Page: (x) => {
        definition = x
      },
      [d.api]: {
        getWindowInfo: () => ({ windowWidth: 393, windowHeight: 740, pixelRatio: 2 }),
        getPerformance: () => ({ now: () => stamp * 1000 }),
      },
      Date: class extends Date {
        static now() {
          return stamp
        }
      },
      setTimeout: later,
      clearTimeout: (i) => tasks.delete(i),
      console,
    },
    { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
  )
  assert.ok(definition.onReady)
  let state = createMiniState()
  const host = {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch, done) {
      const cloned = JSON.parse(JSON.stringify(patch))
      if (cloned.styles) {
        state = createMiniState()
        state.data.styles = cloned.styles
      }
      for (const [key, v] of Object.entries(cloned)) {
        const record = key.match(/^records\[(\d+)\]$/)
        if (record) {
          host.data.records[Number(record[1])] = v
          continue
        }
        if (
          /^(?:nodes|styles|rowValues)\[/.test(key) ||
          ['nodes', 'order', 'height', 'safePage', 'safeBar', 'rowFields', 'rowValues'].includes(key)
        )
          state.setData({ [key]: v })
        else host.data[key] = v
      }
      Object.assign(host.data, state.data)
      const timed = Object.hasOwn(cloned, list ? 'shift' : 'v0') && !cloned.phase
      if (corrupt && timed) {
        if (list) host.data.records[0].code = 'wrong'
        else host.data.v0 = 'wrong'
      }
      if (done && !(missingCallback && timed)) later(done, 2)
    },
  }
  definition.onReady.call(host)
  if (hide) definition.onHide.call(host)
  while (tasks.size) {
    assert.ok(++steps < 50000, 'Unbounded mini-program loop')
    const [id, { f, time }] = [...tasks].sort((a, b) => a[1].time - b[1].time)[0]
    tasks.delete(id)
    stamp = time
    f()
  }
  if (hide || corrupt || missingCallback) {
    assert.equal(host.data.phase, 'error')
    assert.equal(host.data.result, '')
  } else {
    assert.equal(host.data.phase, 'complete', host.data.message)
    const result = JSON.parse(host.data.result)
    validateMini(result, d.name)
    assert.equal(result.divisor, 1000)
    const labels = state.snapshot().nodes.filter((n) => n.label.startsWith('Cell '))
    if (list) {
      assert.ok(result.experiment === 'list' || result.experiment === 'template')
      assert.equal(host.data.records.length, 28)
      const nodes = state.snapshot().nodes
      assert.equal(nodes.length, 85)
      for (const [i, row] of host.data.records.toSorted((a, b) => a.n - b.n).entries()) {
        assert.equal(row.n, (result.warmup + result.count) * 1212 - 3 + i)
        assert.equal(nodes[2 + 3 * i].text, 'Record ' + row.n)
        assert.equal(nodes[3 + 3 * i].text, 'ID ' + row.code)
      }
    } else {
      assert.equal(labels.length, 24)
      labels.forEach((n, i) => {
        assert.equal(n.text, host.data['v' + i])
        if (result.experiment === 'split') assert.equal(host.data['s' + i], n.text)
      })
    }
    assert.ok(result.trials.every((t) => t.samples.every((s) => s[1] === 2000)))
    const mode = ['rows', 'template'].includes(result.experiment) ? result.experiment : 'sinex'
    assert.equal(host.data.mode, mode)
    if (mode === 'rows')
      assert.deepEqual(
        host.data.nodes.map((n) => n.text),
        labels.map((n) => n.text),
      )
    definition.preview.call(host)
    assert.equal(host.data.mode, 'native')
    definition.preview.call(host)
    assert.equal(host.data.mode, mode)
    definition.onUnload.call(host)
    return result
  }
  definition.onUnload.call(host)
}
