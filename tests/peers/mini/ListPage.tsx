import type { MiniOptions } from 'sinex/mini'
import { withRowTemplate } from 'sinex/mini-repeat'
import { readMiniState } from 'sinex/mini-testing'
import List from '../android/List'
import benchmark, { type API, type Config, type Host } from './Page'

// One real WindowList range transition per acknowledgement. The fixture moves
// the clipping origin in the same atomic patch on all three code paths. The
// measurement excludes touch, momentum, frame scheduling and the compositor.
const geometry = { count: 100000, pitch: 52, block: 12, visible: 8, guard: 4, slots: 28, jump: 1212 }
const pad = (width: number) => (width < 380 ? 14 : 22)
const base = (width: number) => pad(width) + 126
const first = (changed: number, tick: number) =>
  tick * (changed === 12 ? geometry.block : geometry.jump)
const shift = (width: number, changed: number, tick: number) =>
  base(width) + first(changed, tick) * geometry.pitch
const record = (index: number) => ({ n: index + 1, code: String(index + 1).padStart(6, '0') })
type RecordRow = ReturnType<typeof record>

function initial(width: number, native: boolean) {
  return {
    nodes: [],
    order: [],
    styles: [],
    rowFields: [],
    rowValues: [],
    height: 0,
    safePage: '',
    safeBar: 0,
    shift: base(width),
    base: base(width),
    pad: pad(width),
    records: native ? Array.from({ length: 24 }, (_, i) => record(i)) : [],
  }
}

// An independently written native circular buffer. Only entering rows cross
// setData. The host has static styles and derives absolute y from the ordinal.
function patch(changed: number, tick: number) {
  const end = first(changed, tick) + 24
  const fields: Record<string, unknown> = {}
  for (let i = end - changed; i < end; i++) fields['records[' + (i % geometry.slots) + ']'] = record(i)
  return fields
}

// Check the visible AND overscanned labels after every callback, outside timing.
function verify(data: Host['data'], mode: string, changed: number, tick: number, width: number) {
  const top = first(changed, tick)
  const start = Math.max(0, top - 4),
    end = top + 24
  if (data.shift !== shift(width, changed, tick) || data.base !== base(width) || end > geometry.count)
    return false
  if (mode === 'native') {
    const rows = data.records as RecordRow[]
    if (rows.length !== end - start) return false
    for (let i = start; i < end; i++) {
      const row = rows[i % geometry.slots]
      if (row?.n !== i + 1 || row.code !== record(i).code) return false
    }
    return true
  }
  if (
    mode === 'rows' &&
    (data.nodes.length !== data.order.length || data.order.some((k, i) => k !== i))
  )
    return false
  if (
    mode === 'template' &&
    (data.rowFields?.length !== 3 || data.rowValues?.length !== end - start || data.order.length !== 1)
  )
    return false
  const { nodes, contentHeight } = readMiniState(data)
  if (contentHeight !== base(width) + geometry.count * 52 || nodes.length !== (end - start) * 3 + 1)
    return false
  for (let i = start; i < end; i++) {
    const p = 1 + (i - start) * 3
    const card = nodes[p]!,
      name = nodes[p + 1]!,
      code = nodes[p + 2]!
    const y = base(width) + 52 * i
    if (
      card.role !== 'view' ||
      card.x !== pad(width) ||
      card.y !== y ||
      card.h !== 50 ||
      card.w !== width - pad(width) * 2 ||
      name.role !== 'text' ||
      name.y !== y + 14.5 ||
      code.y !== name.y ||
      code.role !== 'text' ||
      name.text !== 'Record ' + (i + 1) ||
      code.text !== 'ID ' + record(i).code
    )
      return false
  }
  return true
}
const windows = {
  template: withRowTemplate(['view', 'text', 'text']),
  geometry,
  height: geometry.visible * geometry.pitch,
  initial,
  shift,
  patch,
  verify,
  scene: () => <List />,
}
export type WindowCase = typeof windows
export default function listPage(api: API, platform: string, options: MiniOptions, config: Config) {
  return benchmark(api, platform, options, config, windows)
}
