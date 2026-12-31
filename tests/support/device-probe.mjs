import { strict as assert } from 'node:assert'
import { runInNewContext } from 'node:vm'
import { createMiniState } from 'sinex/mini-testing'

// A manually advanced host clock makes rejection, timeout, duplicate, late and
// synchronous completions deterministic. Its values are never device samples.
export function probeHarness(
  script,
  api,
  { coarse = false, width = 390, height = 844, scale = 2 } = {},
) {
  const state = createMiniState()
  const timers = new Map()
  const messages = []
  let page,
    serial = 0,
    elapsed = 0,
    mode = 'normal',
    late,
    patches = []
  const info = { windowWidth: width, windowHeight: height, pixelRatio: scale }
  const test = {
    [api]: { getWindowInfo: () => info },
    Page: (definition) => {
      page = definition
    },
    performance: coarse ? undefined : { now: () => elapsed },
    Date: class extends Date {
      static now() {
        return elapsed
      }
    },
    console: {
      ...console,
      log: (message) => {
        if (message.startsWith('SINEX_PROBE '))
          messages.push(JSON.parse(message.slice('SINEX_PROBE '.length)))
      },
    },
    setTimeout(task, after = 0) {
      timers.set(++serial, { when: elapsed + after, task })
      return serial
    },
    clearTimeout(i) {
      timers.delete(i)
    },
  }
  runInNewContext(script, test, {
    timeout: 5000,
    contextCodeGeneration: { strings: false, wasm: false },
  })
  assert.ok(page)
  const host = {
    data: state.data,
    setData(patch, complete) {
      if (!complete) return state.setData(patch)
      patches.push(Buffer.byteLength(JSON.stringify(patch)))
      if (mode === 'throw') throw new Error('No callback API')
      if (mode !== 'drop') state.setData(patch)
      late = complete
      if (mode === 'never') return
      if (mode === 'sync') return complete()
      test.setTimeout(
        () => {
          complete()
          if (mode === 'duplicate') complete()
        },
        mode === 'variable' ? patches.length % 10 : 7,
      )
    },
  }
  function tap(label) {
    const id = state.byLabel(label, 'button').id
    page.tap.call(host, { currentTarget: { dataset: { id: String(id) } } })
  }
  function step() {
    const item = [...timers].sort((a, b) => a[1].when - b[1].when)[0]
    if (!item) return false
    const [id, { when, task }] = item
    timers.delete(id)
    elapsed = when
    task()
    return true
  }
  function flush() {
    let limit = 2000
    while (step()) assert.ok(--limit, 'Non-terminating device test')
  }
  page.onLoad.call(host)
  return {
    host,
    state,
    messages,
    tap,
    step,
    flush,
    patches,
    mode(name) {
      mode = name
    },
    late() {
      late?.()
    },
    rotate() {
      page.onResize.call(host, { size: { windowWidth: 768, windowHeight: 690 } })
    },
    hide() {
      page.onHide.call(host)
    },
    unload() {
      page.onUnload.call(host)
    },
  }
}
