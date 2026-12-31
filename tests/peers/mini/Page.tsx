import { miniAdapter, miniViewport, type MiniAPI, type MiniHost, type MiniOptions } from 'sinex/mini'
import { columns } from 'sinex/mini-schema'
import { readMiniState, type MiniState } from 'sinex/mini-testing'
import { createSurface, type Surface } from 'sinex/renderer'
import { Grid, value } from './Grid'
import type { WindowCase } from './ListPage'

export type API = MiniAPI & { getPerformance?: () => { now?: () => number } }
export type Host = MiniHost & { data: MiniState & Record<string, unknown> }
type Patch = Record<string, unknown>
export type Config = {
  rounds: number
  warmup: number
  count: number
  endpoint?: string
  experiment?:
    'literal' | 'split' | 'padded' | 'plain' | 'text' | 'direct' | 'rows' | 'list' | 'template'
}
type Mode = 'native' | 'sinex' | 'binding' | 'rows' | 'template'
type Sample = [beforeUs: number, totalUs: number, bytes: number, shift?: number]
type Trial = { round: number; mode: Mode; cells: number; samples: Sample[]; verified: number }

function readClock(api: API) {
  // Some hosts randomize the least significant digits, so two consecutive
  // reads can go backwards. Reject such clocks before starting any trial.
  function monotonic(read: () => number) {
    let last = read()
    if (!Number.isFinite(last)) return false
    for (let i = 0; i < 128; i++) {
      const next = read()
      if (!Number.isFinite(next) || next < last) return false
      last = next
    }
    return true
  }
  try {
    const source = api.getPerformance?.()
    if (typeof source?.now === 'function' && monotonic(() => source.now!())) {
      return { read: () => source.now!(), label: 'getPerformance().now' }
    }
  } catch {
    /* Official APIs vary across hosts. */
  }
  if (
    typeof performance !== 'undefined' &&
    typeof performance.now === 'function' &&
    monotonic(() => performance.now())
  ) {
    return { read: () => performance.now(), label: 'performance.now' }
  }
  return { read: Date.now, label: 'Date.now' }
}
function initial() {
  const v: Patch = {}
  for (let i = 0; i < 24; i++) v['v' + i] = value(i, 0)
  return { nodes: [], order: [], styles: [], height: 0, safePage: '', safeBar: 0, ...v }
}
// Experimental projection for this fixed text-only fixture. Avoid exposing
// it as a normal mini-program format: it cannot handle structural changes.
function directFields(patch: Patch): Patch {
  if (Array.isArray(patch.nodes)) {
    for (let i = 0; i < patch.nodes.length; i++) patch['s' + i] = patch.nodes[i][columns.text]
    return patch
  }
  const out: Patch = {}
  for (const key of Object.keys(patch)) {
    const match = /^nodes\[(\d+)\]\[4\]$/.exec(key)
    if (!match) throw Error('Non-text patch in static probe')
    out['s' + match[1]] = patch[key]
  }
  return out
}
const title = {
  sinex: 'Sinex',
  native: 'Native',
  binding: 'Binding only',
  rows: 'Sinex rows',
  template: 'Sinex template',
}
function summary(trials: Trial[], modes: Mode[], loads: number[]) {
  return loads.flatMap((cells) =>
    modes.map((mode) => {
      const sorted = trials
        .filter((t) => t.cells === cells && t.mode === mode)
        .flatMap((t) => t.samples.map((s) => s[1]))
        .sort((a, b) => a - b)
      const median = (sorted[(sorted.length - 1) >> 1]! + sorted[sorted.length >> 1]!) / 2
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!
      return {
        label: title[mode] + '  ·  ' + cells,
        p50: (median / 1000).toFixed(2),
        p95: (p95 / 1000).toFixed(2),
      }
    }),
  )
}

function start(
  host: Host,
  api: API,
  platform: string,
  options: MiniOptions,
  config: Config,
  windows?: WindowCase,
) {
  const { count, warmup, rounds, experiment } = config
  const modes: Mode[] = [
    'native',
    'sinex',
    experiment === 'template' ? 'template' : windows || experiment === 'rows' ? 'rows' : 'binding',
  ]
  const previewMode = experiment === 'template' ? 'template' : 'sinex'
  const loads = windows ? [12, 28] : [1, 24]
  const split = experiment === 'split'
  const plain = options.dataFormat === 'plain'
  const info = api.getWindowInfo?.() ?? api.getSystemInfoSync()
  const size = miniViewport(info, info, false)
  const viewport = windows ? { ...size, height: windows.height } : size
  const trials: Trial[] = []
  const listPreview: Patch = {}
  let surface: Surface | undefined,
    ended = false,
    disposed = false
  let pending: ReturnType<typeof setTimeout> | undefined
  let alarm: ReturnType<typeof setTimeout> | undefined
  let prepared: ((patch: Patch) => void) | undefined
  let clock = readClock(api)
  let divisor = 1
  const now = () => clock.read() / divisor
  const defer = (f: () => void, ms = 0) => {
    pending = setTimeout(() => {
      if (!ended) f()
    }, ms)
  }
  function release() {
    prepared = undefined
    surface?.unmount()
    surface = undefined
  }
  function stop() {
    ended = true
    clearTimeout(pending)
    clearTimeout(alarm)
    release()
  }
  function fail(message: string) {
    if (ended) return
    stop()
    host.setData({ phase: 'error', message })
  }

  function finish() {
    const result = {
      schema: 1,
      experiment,
      list: windows?.geometry,
      platform,
      clock: clock.label,
      divisor,
      size,
      count,
      warmup,
      rounds,
      trials,
    }
    const json = JSON.stringify(result)
    // Data export occurs after the final timed callback, never inside a trial.
    if (windows) {
      const data = listPreview as Host['data']
      if (
        ![previewMode, 'native'].every((m) => windows.verify(data, m, 28, count + warmup, size.width))
      )
        return fail('Last range mismatch')
      host.setData({
        ...listPreview,
        mode: previewMode,
        phase: 'complete',
        message: 'Complete',
        result: json,
        rows: summary(trials, modes, loads),
      })
    } else {
      const preview = initial()
      for (let i = 0; i < 24; i++) Reflect.set(preview, 'v' + i, value(i, count + warmup))
      const showRows = experiment === 'rows'
      const adapter = miniAdapter(
        { setData: (patch) => prepared?.(patch) },
        platform,
        undefined,
        showRows ? { ...options, dataFormat: 'rows' } : options,
      )
      surface = createSurface(adapter, viewport)
      prepared = (patch) =>
        host.setData({
          ...preview,
          ...(split ? directFields(patch) : patch),
          mode: showRows ? 'rows' : 'sinex',
          phase: 'complete',
          message: showRows ? 'Complete · rows' : 'Complete',
          result: json,
          rows: summary(trials, modes, loads),
        })
      surface.render(<Grid cells={24} tick={count + warmup} />)
    }
    stop()
    if (config.endpoint && /^http:\/\/127\.0\.0\.1:\d+\/bench\/[a-f0-9]{32}$/.test(config.endpoint)) {
      api.request?.({
        url: config.endpoint,
        method: 'POST',
        dataType: 'text',
        timeout: 10000,
        header: { 'content-type': 'application/json' },
        data: json,
        success: (r) => {
          if (!disposed) host.setData({ delivered: r.statusCode === 200 })
        },
        fail: () => {
          if (!disposed) host.setData({ delivered: false })
        },
      })
    }
  }

  function next() {
    release()
    if (trials.length === rounds * 6) return finish()
    const round = Math.floor(trials.length / 6)
    const condition = ([0, 1, 5, 2, 4, 3][trials.length % 6]! + round) % 6
    const mode = modes[condition % 3]!
    const cells = loads[condition < 3 ? 0 : 1]!
    const trial: Trial = { round: round + 1, mode, cells, samples: [], verified: 0 }
    let tick = 0
    let slots: number[] = []
    function verify() {
      if (windows) return windows.verify(host.data, mode, cells, tick, size.width)
      for (let i = 0; i < 24; i++) {
        const row = host.data.nodes[slots[i]!]
        const actual =
          mode === 'native'
            ? host.data['v' + i]
            : split
              ? host.data['s' + slots[i]!]
              : Array.isArray(row)
                ? row[columns.text]
                : plain || mode === 'rows'
                  ? row?.text
                  : undefined
        if (actual !== value(i, i < cells ? tick : 0)) return false
      }
      return true
    }
    function ready() {
      if (ended) return
      clearTimeout(alarm)
      if (!windows && mode !== 'native') {
        const nodes = readMiniState(host.data).nodes
        slots = nodes.flatMap((n, i) => (n.label.startsWith('Cell ') ? [host.data.order[i]!] : []))
        if (slots.length !== 24 || new Set(slots).size !== 24) return fail('Invalid initial grid')
        if (
          (split || experiment === 'literal' || experiment === 'direct' || mode === 'rows') &&
          (nodes.length !== 24 || nodes.some((n, i) => n.role !== 'text' || slots[i] !== i))
        )
          return fail('Non-static grid')
      }
      if (experiment === 'padded' && host.data.nodes.length !== 24) return fail('Missing passive data')
      if (!verify()) return fail('Initial page data mismatch')
      defer(step, 100)
    }
    function step() {
      tick++
      let calls = 0
      alarm = setTimeout(() => fail('No callback within 4 seconds'), 4000)
      function commit(patch: Patch) {
        if (windows) patch.shift = windows.shift(size.width, cells, tick)
        if (mode !== 'native' && split) patch = directFields(patch)
        const sent = now()
        if (++calls !== 1) return fail('More than one update per step')
        host.setData(patch, () => {
          const received = now()
          if (ended) return
          clearTimeout(alarm)
          if (![begin, sent, received].every(Number.isFinite) || sent < begin || received < sent)
            return fail('Unstable clock · ' + clock.label)
          // Read host state and size the actual serialized patch *after* timing.
          defer(() => {
            if (!verify()) return fail('Page data mismatch after acknowledgement')
            const json = JSON.stringify(patch)
            if (/[^\x00-\x7f]/.test(json) || (!windows && Object.keys(patch).length !== cells))
              return fail('Unexpected patch')
            trial.verified++
            if (tick > warmup) {
              const sample: Sample = [
                Math.round((sent - begin) * 1000),
                Math.round((received - begin) * 1000),
                json.length,
              ]
              if (windows) sample.push(Number(host.data.shift))
              trial.samples.push(sample)
            }
            if (tick < warmup + count) step()
            else {
              // Reuse the acknowledged end states for the deep preview. Copy
              // only after both timing and validation of the last sample.
              if (
                windows &&
                cells === 28 &&
                round === rounds - 1 &&
                (mode === previewMode || mode === 'native')
              ) {
                const fields =
                  mode === 'native'
                    ? ['records']
                    : [
                        'nodes',
                        'order',
                        'styles',
                        'rowFields',
                        'rowValues',
                        'height',
                        'safePage',
                        'safeBar',
                        'shift',
                        'base',
                        'pad',
                      ]
                for (const key of fields) listPreview[key] = JSON.parse(JSON.stringify(host.data[key]))
              }
              trials.push(trial)
              next()
            }
          })
        })
      }
      prepared = commit
      const begin = now()
      if (windows) {
        if (mode === 'native') commit(windows.patch(cells, tick))
        else surface!.scroll(windows.shift(size.width, cells, tick))
      } else if (mode === 'sinex' || mode === 'rows') {
        surface!.render(<Grid cells={cells} tick={tick} />)
      } else {
        const patch: Patch = {}
        for (let i = 0; i < cells; i++) {
          const key =
            mode === 'native'
              ? 'v' + i
              : 'nodes[' + slots[i] + ']' + (plain ? '.text' : '[' + columns.text + ']')
          patch[key] = value(i, tick)
        }
        commit(patch)
      }
    }
    const message =
      title[mode] + '   /   ' + cells + '   ·   ' + (trials.length + 1) + ' of ' + rounds * 6
    alarm = setTimeout(() => fail('Initial scene did not load'), 6000)
    const reset = windows ? windows.initial(size.width, mode === 'native') : initial()
    host.setData({ ...reset, mode, phase: 'running', message }, () => {
      if (ended) return
      if (mode === 'native' && experiment !== 'padded') return ready()
      const factory = mode === 'template' ? windows!.template : miniAdapter
      const adapter = factory(
        { setData: (patch) => prepared?.(patch) },
        platform,
        undefined,
        mode === 'rows' ? { ...options, dataFormat: 'rows' } : options,
      )
      surface = createSurface(adapter, viewport)
      prepared = (patch) => host.setData(split ? directFields(patch) : patch, ready)
      surface.render(windows ? windows.scene() : <Grid cells={cells} tick={0} />)
    })
  }

  // Calibrate clocks whose host units may differ. Never assume a precision
  // higher than the simulator exposes.
  const wall = Date.now(),
    first = clock.read()
  defer(() => {
    const rate = (clock.read() - first) / (Date.now() - wall)
    if (rate > 500 && rate < 2000) divisor = 1000
    else if (!(rate > 0.5 && rate < 2)) clock = { read: Date.now, label: 'Date.now' }
    next()
  }, 900)
  return {
    close() {
      disposed = true
      stop()
    },
    hide() {
      fail('Test backgrounded')
    },
    resize(width: number, height: number) {
      if (width !== size.width || height !== size.height) fail('Viewport changed')
    },
  }
}

export default function benchmark(
  api: API,
  platform: string,
  options: MiniOptions,
  config: Config,
  windows?: WindowCase,
) {
  const sessions = new WeakMap<Host, ReturnType<typeof start>>()
  return {
    data: {
      ...(windows ? windows.initial(390, true) : initial()),
      phase: 'ready',
      mode: 'native',
      message: 'Calibrating',
      rows: [],
      result: '',
    },
    onReady(this: Host) {
      sessions.get(this)?.close()
      sessions.set(this, start(this, api, platform, options, config, windows))
    },
    onHide(this: Host) {
      sessions.get(this)?.hide()
    },
    preview(this: Host) {
      if (this.data.phase === 'complete') {
        const sinexMode =
          config.experiment === 'template'
            ? 'template'
            : config.experiment === 'rows'
              ? 'rows'
              : 'sinex'
        const mode = this.data.mode === 'native' ? sinexMode : 'native'
        this.setData({ mode, message: mode === 'rows' ? 'Complete · rows' : 'Complete' })
      }
    },
    onResize(this: Host, e: { size: { windowWidth: number; windowHeight: number } }) {
      sessions.get(this)?.resize(e.size.windowWidth, e.size.windowHeight)
    },
    onUnload(this: Host) {
      sessions.get(this)?.close()
      sessions.delete(this)
    },
  }
}
