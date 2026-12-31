'use strict'
const el = (id) => document.getElementById(id)
const data = JSON.parse(el('source').textContent)
const { android, touch, devices, peers, labels, mini, variants, captures, methods } = data
const display = ['sinex', 'nativeview', 'flutter', 'reactnative']
const colors = {
  sinex: '#2456df',
  immediate: '#627488',
  nativeview: '#00745f',
  flutter: '#b37418',
  reactnative: '#8952c0',
  native: '#00745f',
  binding: '#627488',
  rows: '#8952c0',
  template: '#8952c0',
  fifo: '#2456df',
  paced: '#8952c0',
}
labels.fifo = '默认调度'
labels.paced = '实验调度'
labels.immediate = '立即重绘'
const fix = (n, d = 2) => n.toFixed(d)
const tick = android.runs[0].refreshNs / 1e6
const rounds = android.runs.length / 4
function heading(key, grid = false) {
  if (typeof key === 'number') return '第 ' + key + ' 轮'
  return (
    '<i style="--tone:' +
    colors[key] +
    '"></i>' +
    (grid && key === 'nativeview' ? 'Android Views' : labels[key])
  )
}
function table(gridId, headers, rows) {
  const grid = gridId.startsWith('touch-')
  const cols = headers.map((t) => '<th scope="col">' + t + '</th>').join('')
  const body = rows
    .map(
      ([id, ...values]) =>
        '<tr class="' +
        (id === (gridId === 'template-table' ? 'template' : 'sinex') ? 'accent' : '') +
        '"><th scope="row">' +
        heading(id, grid) +
        '</th>' +
        values.map((v) => '<td>' + v + '</td>').join('') +
        '</tr>',
    )
    .join('')
  el(gridId).innerHTML = '<thead><tr>' + cols + '</tr></thead><tbody>' + body + '</tbody>'
}
function select(id, pairs, change) {
  el(id).replaceChildren(...pairs.map(([value, text]) => new Option(text, value)))
  el(id).onchange = change
}
function choices(id, pairs, active, onChange) {
  el(id).replaceChildren(
    ...pairs.map(([key, text]) => {
      const b = document.createElement('button')
      b.textContent = text
      b.setAttribute('aria-pressed', String(active === key))
      b.onclick = () => {
        onChange(key)
        el(id).querySelector('[aria-pressed=true]').focus({ preventScroll: true })
      }
      return b
    }),
  )
}
function download(name, value) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }),
  )
  const a = document.createElement('a')
  a.download = name + '.json'
  a.href = url
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
el('date').textContent = android.started.slice(0, 10) + ' UTC'
el('environment').textContent =
  'Android ' +
  android.android +
  ' · ARM64 模拟器 · ' +
  fix(1000 / tick, 0) +
  ' Hz · 每组 ' +
  rounds +
  ' 轮'
el('lead').textContent = devices.lead
el('limits').textContent =
  '每轮统计目标图层首次呈现后 0.75–5.25 秒的相邻间隔。合并 P99 使用全部轮次的间隔。FPS、P95、CPU、PSS 和启动时间取各轮中位数。慢帧栏为所有轮次中超过 ' +
  fix(1.5 * tick) +
  ' ms 的间隔数及占比。首次窗口显示不等于内容可操作。'
function scrollTable(id, stats) {
  table(
    id,
    ['实现', 'FPS', 'P95 ms', '合并 P99 ms', '慢帧数与占比', 'CPU 秒', 'PSS MiB', '首窗 ms', 'APK MiB'],
    display.map((id) => {
      const s = stats(id)
      return [
        id,
        fix(s.fps),
        fix(s.p95),
        fix(s.pooledP99),
        s.slow + ' · ' + fix(s.slowPct) + '%',
        fix(s.cpuMs / 1000),
        fix(s.pss),
        s.launch,
        fix(s.apk),
      ]
    }),
  )
}
scrollTable('main', (id) => peers[id].summary)
scrollTable('repeat-table', (id) => data.repeat.stats[id])
const repeatNames = display.toSorted((a, b) => data.repeat.stats[a].p95 - data.repeat.stats[b].p95)
el('scroll-repeat-result').textContent =
  '第二批按 P95 从短到长排列为 ' +
  repeatNames.map((id) => labels[id]).join('、') +
  '。每个时段只有一台模拟器，主机负载和缓存会影响排序。'
el('raw-scroll-repeat').onclick = () => download('sinex-scroll-repeat', data.repeat.raw)
const omissions = data.withoutRound
function sensitivity() {
  const selected = omissions.find((row) => row.omitted === Number(el('omit').value))
  const range = (id, field) => {
    const a = omissions.map((row) => row.stats[id][field])
    return fix(Math.min(...a)) + '–' + fix(Math.max(...a))
  }
  table(
    'sensitivity-table',
    ['实现', '本轮 / 全部慢帧', '重算 P95 ms', '重算 P99 ms', 'P95 范围 ms', 'P99 范围 ms'],
    display.map((id) => {
      const s = selected.stats[id]
      return [
        id,
        s.omittedSlow + ' / ' + peers[id].summary.slow,
        fix(s.p95Ms),
        fix(s.pooledP99Ms),
        range(id, 'p95Ms'),
        range(id, 'pooledP99Ms'),
      ]
    }),
  )
  el('omit-info').textContent =
    '暂不计第 ' +
    selected.omitted +
    ' 轮，Sinex 的合并 P99 从 ' +
    fix(peers.sinex.summary.pooledP99) +
    ' ms 变为 ' +
    fix(selected.stats.sinex.pooledP99Ms) +
    ' ms。'
}
select(
  'omit',
  omissions.map(({ omitted }) => [omitted, '第 ' + omitted + ' 轮']),
  sensitivity,
)
el('omit').value = String(
  omissions.reduce((a, b) => (a.stats.sinex.omittedSlow > b.stats.sinex.omittedSlow ? a : b)).omitted,
)
sensitivity()
el('raw-sensitivity').onclick = () => download('sinex-scroll-sensitivity', omissions)
function against() {
  const other = peers[el('reference').value]
  const current = peers.sinex
  const a = current.summary,
    b = other.summary
  const count = current.rows.filter((r, i) => r.p95 < other.rows[i].p95).length
  const diff = (v, unit) => (v === 0 ? '相同' : (v > 0 ? '多 ' : '少 ') + fix(Math.abs(v)) + ' ' + unit)
  el('delta').textContent =
    rounds +
    ' 轮中有 ' +
    count +
    ' 轮，Sinex 的 P95 帧间隔较短。把各轮样本合并后，Sinex 的 P99 帧间隔' +
    diff(a.pooledP99 - b.pooledP99, 'ms') +
    '。进程 CPU 时间' +
    diff((a.cpuMs - b.cpuMs) / 1000, '秒') +
    '，停稳后的 PSS ' +
    diff(a.pss - b.pss, 'MiB') +
    '。'
}
select(
  'reference',
  display.slice(1).map((n) => [n, labels[n]]),
  against,
)
against()
table(
  'more',
  [
    '实现',
    '区间数',
    '合并 P95 ms',
    '各轮 P99 中位数 ms',
    '最长 ms',
    '最差轮 FPS',
    '用户态 s',
    '内核态 s',
    '滚动 CPU',
    '全段慢帧',
    '最大采集延迟 ms',
  ],
  display.map((id) => {
    const s = peers[id].summary
    return [
      id,
      s.n,
      fix(s.pooledP95),
      fix(s.p99),
      fix(s.worst),
      fix(s.fpsMin),
      fix(s.userMs / 1000),
      fix(s.systemMs / 1000),
      fix(s.activeCpu, 1) + '%',
      s.fullSlow + ' / ' + s.fullCount,
      s.lag,
    ]
  }),
)
el('busy-note').textContent =
  '合并分位数直接使用统计窗口内的全部间隔。全段慢帧包括启动过渡和结束后的额外绘制。滚动 CPU 根据启动命令返回后约 0.9 至 4.9 秒的进程 CPU 增量和实际采样间距估算，100% 相当于一个逻辑核。采集延迟包含 ADB 往返。用户态和内核态分别取中位数，不能直接相加。'
el('raw-android').onclick = () => download('sinex-android', android)
table(
  'pace',
  ['Sinex', 'FPS', 'P95 ms', '合并 P99 ms', '最长 ms', 'CPU 秒', '主机忙碌'],
  data.pacing.stats.map((s) => [
    s.name,
    fix(s.fps),
    fix(s.p95),
    fix(s.pooledP99),
    fix(s.worst),
    fix(s.cpuMs / 1000, 3),
    fix(s.busy) + '%',
  ]),
)
el('raw-pace').onclick = () => download('sinex-pace', data.pacing.raw)
const fields = {
  p95: ['P95 帧间隔', 'ms', 2],
  fps: ['帧率', 'FPS', 2],
  p99: ['P99 帧间隔', 'ms', 2],
  slow: ['慢帧数', '次', 1],
  max: ['最长帧间隔', 'ms', 2],
  pss: ['滚动后 PSS', 'MiB', 1],
  cpuMs: ['进程 CPU 时间', 'ms', 0],
  activeCpu: ['滚动期 CPU 占用', '%', 1],
  launch: ['冷启首窗', 'ms', 1],
  lag: ['最大采集延迟', 'ms', 0],
}
let frames = []
function spread() {
  const field = el('field').value
  const [title, unit, digits] = fields[field]
  const all = display.flatMap((n) => peers[n].rows.map((r) => r[field]))
  const lo = Math.max(0, Math.floor(Math.min(...all) * 0.92))
  const hi = Math.max(lo + 1, Math.ceil(Math.max(...all) * 1.06))
  el('spread-help').textContent =
    title + '，单位为 ' + unit + '。每个点是一轮，右侧为中位数。点选可查看这一轮的所有帧。'
  el('spread').replaceChildren()
  for (const id of display) {
    const line = document.createElement('div')
    line.className = 'series'
    const sorted = peers[id].rows.map((r) => r[field]).sort((a, b) => a - b)
    const value = (sorted[(rounds - 1) >> 1] + sorted[rounds >> 1]) / 2
    line.innerHTML =
      '<span>' +
      heading(id) +
      '</span><div class="track"></div><strong>' +
      fix(value, digits) +
      '</strong>'
    peers[id].rows.forEach((row, i) => {
      const dot = document.createElement('button')
      dot.className = 'dot'
      dot.style.left = ((row[field] - lo) / (hi - lo)) * 100 + '%'
      dot.style.setProperty('--tone', colors[id])
      dot.dataset.n = id
      dot.dataset.r = i + 1
      dot.title = labels[id] + ' · 第 ' + (i + 1) + ' 轮 · ' + fix(row[field], digits) + ' ' + unit
      dot.setAttribute('aria-label', dot.title)
      dot.onclick = () => {
        el('app').value = id
        el('round').value = i + 1
        trace()
      }
      line.children[1].append(dot)
    })
    el('spread').append(line)
  }
  const scale = document.createElement('div')
  scale.className = 'range'
  scale.innerHTML = '<span>' + lo + '</span><span>' + hi + ' ' + unit + '</span>'
  el('spread').append(scale)
  trace()
}
function trace() {
  const id = el('app').value,
    r = Number(el('round').value)
  for (const dot of document.querySelectorAll('.dot'))
    dot.setAttribute('aria-pressed', String(dot.dataset.n === id && Number(dot.dataset.r) === r))
  const row = peers[id].rows[r - 1]
  const record = android.runs.find((o) => o.round === r && o.name === id)
  el('trace-data').innerHTML = [
    fix(row.fps) + ' FPS',
    'P95 ' + fix(row.p95) + ' ms',
    row.slow + ' 次慢帧',
    '最长 ' + fix(row.max) + ' ms',
    'PSS ' + fix(row.pss) + ' MiB',
    '采集延迟 ' + row.lag + ' ms',
  ]
    .map((s) => '<span>' + s + '</span>')
    .join('')
  const t = record.actualNs.map((ns) => Number(BigInt(ns) - BigInt(record.actualNs[0])) / 1e6)
  const n = t.length - 1
  const x = (i) => ((i + 0.5) * 1000) / n
  const y = (ms) => 160 - Math.min(ms, 64) * 2.25
  const threshold = 1.5 * tick
  frames = t.slice(1).map((end, i) => {
    const ms = end - t[i],
      mid = t[i] + ms / 2
    return { ms, mid, active: mid >= 750 && mid < 5250 }
  })
  const top = Math.max(...frames.map((f) => f.ms))
  const svg = el('trace')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.innerHTML =
    [tick, threshold, 50]
      .map(
        (v) =>
          '<path stroke="' +
          (v === threshold ? '#bf572f' : '#d8e2ee') +
          '" stroke-dasharray="' +
          (v === threshold ? '6 4' : 'none') +
          '" d="M0 ' +
          y(v) +
          'H1000"/>',
      )
      .join('') +
    frames
      .map(({ ms, active }, i) => {
        const color = !active ? '#c5d0de' : ms > threshold ? '#c24c29' : colors[id]
        return (
          '<path d="M' +
          x(i) +
          ' 160V' +
          y(ms) +
          '" stroke-width="2" stroke="' +
          color +
          '"/>' +
          (ms > 64 ? '<path d="M' + x(i) + ' 2l-5 9h10z" fill="' + color + '"/>' : '')
        )
      })
      .join('') +
    '<path d="M0 4v160" stroke="#141f34" stroke-width="1.8" id="guide"/>'
  const slider = el('cursor')
  slider.max = n
  slider.value = frames.findIndex((f) => f.ms === top) + 1
  slider.oninput = () => {
    const i = Number(slider.value) - 1,
      f = frames[i]
    el('guide').setAttribute('transform', 'translate(' + x(i) + ' 0)')
    const detail =
      '第 ' +
      (i + 1) +
      ' / ' +
      n +
      ' 个间隔 · ' +
      fix(f.ms, 3) +
      ' ms · 中点 ' +
      fix(f.mid / 1000, 3) +
      ' 秒 · ' +
      (!f.active ? '窗口外' : f.ms > threshold ? '慢帧' : '窗口内')
    el('readout').textContent = detail
    slider.setAttribute('aria-valuetext', detail)
  }
  svg.onpointerdown = (e) => {
    const rect = svg.getBoundingClientRect()
    slider.value = 1 + Math.floor((n * (e.clientX - rect.left)) / rect.width)
    slider.oninput()
  }
  slider.oninput()
}
select(
  'field',
  Object.entries(fields).map(([k, [v]]) => [k, v]),
  spread,
)
select(
  'app',
  display.map((n) => [n, labels[n]]),
  trace,
)
select(
  'round',
  Array.from({ length: rounds }, (_, i) => [i + 1, '第 ' + (i + 1) + ' 轮']),
  trace,
)
spread()

let touchCells = 1
function tapTrace() {
  const batch = el('tap-batch').value
  const id = el('tap-app').value
  const old = batch === 'control' || batch === 'repeat-control'
  const key = old ? 'immediate' : id
  const s = batch.startsWith('repeat')
    ? data.confirm.stats[key][touchCells]
    : old
      ? data.release[touchCells]
      : peers[id][batch][touchCells]
  const color = colors[key]
  const svg = el('tap-plot')
  const slider = el('tap-cursor')
  const x = (i) => ((i + 0.5) * 1024) / s.n
  const y = (v) => 132 - 1.2 * Math.min(100, v)
  const step = 1024 / s.n
  el('tap-info').textContent =
    s.n +
    ' 次点击 · 末帧 P95 ' +
    fix(s.p95) +
    ' ms · ' +
    s.over50 +
    ' 次超过 50 ms · ' +
    s.multiple +
    ' 次出现多帧'
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.innerHTML =
    s.events
      .map(
        ({ first, last, round }, i) =>
          (round % 2 === 0
            ? '<rect x="' + step * i + '" width="' + step + '" height="132" fill="#f2f6fb"/>'
            : '') +
          '<path stroke="' +
          color +
          '" stroke-width="5" opacity=".4" d="M' +
          x(i) +
          ' ' +
          y(first) +
          'V' +
          y(last) +
          '"/>' +
          '<path stroke="' +
          color +
          '" stroke-width="5" d="M' +
          x(i) +
          ' 132V' +
          y(first) +
          '"/>' +
          (last > 100 ? '<path fill="#bd431b" d="M' + x(i) + ' 1l-4 8h8z"/>' : ''),
      )
      .join('') +
    '<path stroke="#bf572f" stroke-dasharray="6 4" d="M0 72H1024"/>' +
    '<path id="tap-guide" d="M0 4v131" stroke="#141f34" stroke-width="2"/>'
  slider.max = s.n
  slider.value = 1 + s.events.findIndex((e) => e.last === s.max)
  slider.oninput = () => {
    const i = Number(slider.value) - 1
    const e = s.events[i]
    el('tap-guide').setAttribute('transform', 'translate(' + x(i) + ' 0)')
    const value =
      '第 ' +
      e.round +
      ' 轮 · 第 ' +
      e.step +
      ' 次 · 首帧 ' +
      fix(e.first) +
      ' ms · 末帧 ' +
      fix(e.last) +
      ' ms · 共 ' +
      e.frames +
      ' 帧'
    el('tap-value').textContent = value
    slider.setAttribute('aria-valuetext', value)
  }
  svg.onpointerdown = (e) => {
    const box = svg.getBoundingClientRect()
    slider.value = 1 + Math.floor((s.n * (e.clientX - box.left)) / box.width)
    slider.oninput()
  }
  slider.oninput()
}
const tapBatches = [['input', '本轮横评']]
if (data.release) tapBatches.push(['control', '同轮旧版'], ['prior', '第一批横评'])
if (data.confirm) tapBatches.push(['repeat', '独立复测'], ['repeat-control', '复测旧版'])
select(
  'tap-app',
  display.map((id) => [id, id === 'nativeview' ? 'Android Views' : labels[id]]),
  tapTrace,
)
select('tap-batch', tapBatches, () => {
  const app = el('tap-app')
  app.disabled = el('tap-batch').value.endsWith('control')
  if (app.disabled) app.value = 'sinex'
  tapTrace()
})
function showInput(cells) {
  choices(
    'touch-loads',
    [
      [1, '改 1 格'],
      [24, '改 24 格'],
    ],
    cells,
    showInput,
  )
  touchCells = cells
  tapTrace()
  const count = peers.sinex.input[cells]
  el('touch-count').textContent = '每组 ' + count.medians.length + ' 轮，共 ' + count.n + ' 次有效点击'
  table(
    'touch-table',
    ['实现', '首帧 P50', '末帧 P50', '末帧 P95', '末帧 P99', '末帧最长', '超过 50 ms', '多帧'],
    display.map((id) => {
      const t = peers[id].input[cells]
      return [id, fix(t.first50), fix(t.p50), fix(t.p95), fix(t.p99), fix(t.max), t.over50, t.multiple]
    }),
  )
  const hostPeak = touch.runs.reduce((a, b) =>
    (a.host?.busyPct ?? 0) > (b.host?.busyPct ?? 0) ? a : b,
  )
  if (hostPeak.host) {
    const id = hostPeak.name
    const s = peers[id].input[cells]
    el('peak-note').textContent =
      '四组中，主机 CPU 最繁忙时为 ' +
      fix(hostPeak.host.busyPct) +
      '%（' +
      (id === 'nativeview' ? 'Android Views' : labels[id]) +
      ' 第 ' +
      hostPeak.round +
      ' 轮）。当轮末帧中位数为 ' +
      fix(s.medians[hostPeak.round - 1]) +
      ' ms。此轮已保留，主机负载会影响各组的长尾。'
  }
  const headers = count.medians.map((_, i) => '第 ' + (i + 1) + ' 轮')
  const cohort = data.release ? [...display, 'immediate'] : display
  table(
    'touch-rounds',
    ['P50 ms', ...headers],
    cohort.map((id) => {
      const source = id === 'immediate' ? data.release[cells] : peers[id].input[cells]
      return [id, ...source.medians.map((v) => fix(v))]
    }),
  )
  table(
    'touch-load',
    ['主机 CPU', ...headers],
    cohort.map((id) => [
      id,
      ...(id === 'immediate' ? touch.control.runs : touch.runs.filter((r) => r.name === id)).map((r) =>
        r.host ? fix(r.host.busyPct, 1) + '%' : '缺测',
      ),
    ]),
  )
  if (data.release) {
    el('release').hidden = false
    const old = data.release[cells]
    const faster = count.medians.filter((n, i) => n < old.medians[i]).length
    el('release-note').textContent =
      '改 ' +
      cells +
      ' 格时，' +
      count.medians.length +
      ' 轮里有 ' +
      faster +
      ' 轮的末帧中位数降低。共有 ' +
      count.n +
      ' 对点击，两个版本的每一次网格字形摘要都匹配。'
    const columns = ['实现', '首帧 P50', '末帧 P50', '末帧 P95', '末帧 P99', '末帧最长', '多帧占比']
    const row = (id, t) => [
      id,
      fix(t.first50),
      fix(t.p50),
      fix(t.p95),
      fix(t.p99),
      fix(t.max),
      fix((100 * t.multiple) / t.n, 1) + '%',
    ]
    table('release-table', columns, [row('immediate', old), row('sinex', count)])
    table(
      'touch-prior',
      columns,
      display.map((n) => row(n, peers[n].prior[cells])),
    )
    el('raw-prior').onclick = () => download('sinex-touch-first', data.prior)
    if (data.confirm) {
      const { raw, stats, pixels } = data.confirm
      el('repeat').hidden = false
      const busy = [...raw.runs, ...raw.control.runs].map((r) => r.host.busyPct)
      el('repeat-note').textContent =
        '每组再测 ' +
        stats.sinex[cells].n +
        ' 次，不并入此前的结果。复测的主机 CPU 占用范围为 ' +
        fix(Math.min(...busy), 1) +
        '% 到 ' +
        fix(Math.max(...busy), 1) +
        '%。时间单位为 ms。'
      table(
        'touch-repeat',
        columns,
        cohort.map((id) => row(id, stats[id][cells])),
      )
      const total = (k) => pixels.reduce((n, p) => n + p[k], 0)
      el('repeat-pixels').textContent =
        '新旧 Sinex 最终画面逐轮比较。数字网格与按钮区域合计 ' +
        total('compared').toLocaleString('en-US') +
        ' 个像素，RGB 不同的有 ' +
        total('content') +
        ' 个。区域上方有 ' +
        total('above') +
        ' 个不同，下方有 ' +
        total('below') +
        ' 个不同。'
      el('raw-repeat').onclick = () => download('sinex-touch-repeat', raw)
    }
  }
}
showInput(1)
el('raw-touch').onclick = () => download('sinex-touch', touch)

const sources = Object.keys(mini)
let platform = sources[0],
  cells = 1
let incoming = 12
function showWindows() {
  const { windows, templates, info } = mini[platform]
  el('window-heading').textContent = info.name + ' · 十万行列表'
  choices(
    'window-loads',
    [
      [12, '前进 12 行'],
      [28, '跳转 1,212 行'],
    ],
    incoming,
    (n) => {
      incoming = n
      showWindows()
    },
  )
  el('window-lead').textContent =
    (incoming === 12 ? '保留 16 行，换入 12 行。' : '整窗替换 28 行。') +
    '两次行模板实验和两次数组实验中，手写原生的 P95 都最低。每一项各 300 次，耗时单位为 ms。'
  function showPair(tableId, batches, third) {
    table(
      tableId,
      [
        '实现',
        '首批 P50',
        '首批 P95',
        '复测 P50',
        '复测 P95',
        '复测平均提交前',
        '复测平均回调等待',
        'JSON 字节',
      ],
      ['native', 'sinex', third].map((id, i) => {
        const [a, b] = batches.map((w) => w.groups[incoming][i])
        return [
          id,
          fix(a.p50),
          fix(a.p95),
          fix(b.p50),
          fix(b.p95),
          fix(b.before, 3),
          fix(b.host, 3),
          b.bytes,
        ]
      }),
    )
  }
  showPair('template-table', templates, 'template')
  showPair('window-table', windows, 'rows')
  const [native, indexed, repeated] = templates[1].groups[incoming]
  el('template-benefit').textContent =
    '复测中，Sinex 的 P95 从 ' +
    fix(indexed.p95) +
    ' ms 降到 ' +
    fix(repeated.p95) +
    ' ms，缩短 ' +
    fix(100 * (1 - repeated.p95 / indexed.p95), 1) +
    '%。仍比手写原生多 ' +
    fix(repeated.p95 - native.p95) +
    ' ms。'
  el('template-load').textContent =
    '首批和复测期间，主机 CPU 采样的平均忙碌比例分别为 ' +
    templates.map((t) => fix(t.host.mean) + '%').join(' 和 ') +
    '。抽样时段和计时窗口未完全重合。这是整台电脑的负载，不能归给某个实现。'
  const paired = templates.map(({ groups }) => {
    const [a, b, c] = groups[incoming].map((g) => g.p95ByRound)
    return a.map((v, k) => [v, b[k], c[k]])
  })
  // Compare implementations within a round. Keep both batches separate in the table.
  const all = paired.flat()
  const faster = all.filter(([, b, c]) => c < b).length
  const nativeFaster = all.filter(([a, , c]) => a < c).length
  el('template-paired-result').textContent =
    '换入 ' +
    incoming +
    ' 行时，两批共 ' +
    all.length +
    ' 轮。行模板有 ' +
    faster +
    ' 轮 P95 低于默认模板，手写原生有 ' +
    nativeFaster +
    ' 轮低于行模板。'
  table(
    'template-rounds',
    ['轮次', '首批原生', '首批默认', '首批行模板', '复测原生', '复测默认', '复测行模板'],
    paired[0].map((row, i) => [i + 1, ...row.concat(paired[1][i]).map((v) => fix(v))]),
  )
  el('raw-templates').onclick = () =>
    download(
      'sinex-' + platform + '-row-template',
      templates.map(({ result, host }) => ({ result, host })),
    )
  el('raw-windows').onclick = () =>
    download(
      'sinex-' + platform + '-windows',
      windows.map((w) => w.result),
    )
}
function host() {
  showWindows()
  const { raw, info, stats, size, paired } = mini[platform]
  labels.indexed = '默认 indexed'
  colors.indexed = colors.sinex
  table(
    'payloads',
    ['模板', '首页首屏', '计数加一', '新增任务', '列表滚动 960', '筛选训练'],
    ['indexed', 'rows'].map((mode, i) => [
      mode,
      ...mini[platform].payloads[i].map((n) => n.toLocaleString('en-US')),
    ]),
  )
  el('raw-transfers').onclick = () => download('sinex-mini-transfers', data.transfers)
  el('we-experiment').hidden = platform !== 'wechat'
  choices(
    'hosts',
    sources.map((p) => [p, mini[p].info.name]),
    platform,
    (p) => {
      platform = p
      host()
    },
  )
  choices(
    'loads',
    [
      [1, '改 1 格'],
      [24, '改 24 格'],
    ],
    cells,
    (n) => {
      cells = n
      host()
    },
  )
  const list = ['native', 'sinex', 'binding']
  const group = stats[cells]
  el('paired-lead').textContent =
    info.name +
    ' · 改 ' +
    cells +
    ' 格。' +
    (platform === 'wechat'
      ? '两批中，rows 的中位数都低于默认模板。手写原生仍然最快。'
      : '两批中，rows 的中位数都没有低于默认模板。手写原生最快。')
  table(
    'paired-result',
    ['实现', '首批 P50 ms', '首批 P95 ms', '复测 P50 ms', '复测 P95 ms', 'JSON 字节'],
    ['native', 'sinex', 'rows'].map((id, i) => {
      const samples = paired.map((p) => p.groups[cells][i])
      return [id, ...samples.flatMap((s) => [fix(s.p50), fix(s.p95)]), samples[0].bytes]
    }),
  )
  el('raw-paired').onclick = () =>
    download(
      'sinex-' + platform + '-rows',
      paired.map((p) => p.result),
    )
  table(
    'micro',
    ['实现', 'P50 ms', 'P95 ms', 'P99 ms', '平均 ms', '提交前 ms', '回调等待 ms', 'JSON 字节'],
    list.map((id) => {
      const s = group[id]
      return [
        id,
        fix(s.p50),
        fix(s.p95),
        fix(s.p99),
        fix(s.mean, 3),
        fix(s.before, 3),
        fix(s.host, 3),
        s.bytes,
      ]
    }),
  )
  table(
    'mini-runs',
    ['P50 ms', ...group.native.medians.map((_, i) => '第 ' + (i + 1) + ' 轮')],
    list.map((id) => [id, ...group[id].medians.map((n) => fix(n))]),
  )
  const max = Math.max(0.001, ...list.map((id) => group[id].mean))
  el('bars').innerHTML = list
    .map((id) => {
      const s = group[id]
      return (
        '<div class="bar"><span>' +
        labels[id] +
        '</span><div class="stack"><span style="width:' +
        (s.before / max) * 100 +
        '%"></span><span style="width:' +
        (s.host / max) * 100 +
        '%"></span></div><strong>' +
        fix(s.mean, 3) +
        ' ms</strong></div>'
      )
    })
    .join('')
  const delta = group.sinex.mean - group.native.mean
  const difference =
    delta === 0 ? '相同' : (delta > 0 ? '多用 ' : '少用 ') + fix(Math.abs(delta), 3) + ' ms'
  el('mini-note').textContent =
    info.name +
    ' · ' +
    raw.size.width +
    ' × ' +
    raw.size.height +
    ' · 每组 ' +
    raw.rounds +
    ' 轮，共 ' +
    group.native.n +
    ' 次。Sinex 平均比手写原生' +
    difference +
    '，P95 相差 ' +
    fix(Math.abs(group.sinex.p95 - group.native.p95)) +
    ' ms。计时使用 ' +
    raw.clock +
    '。' +
    (raw.clock === 'Date.now' ? '毫秒时钟的单次精度有限，平均数的小数位来自多次采样。' : '')
  el('raw-mini').onclick = () => download('sinex-' + platform, raw)
  el('size-note').textContent =
    info.name +
    '对应的独立示例。Sinex 多出 ' +
    fix((size.sinex.total - size.native.total) / 1024) +
    ' KiB，其中 JS 多出 ' +
    fix((size.sinex.script - size.native.script) / 1024) +
    ' KiB。'
  table(
    'size-table',
    ['实现', 'JS', '模板', '样式与字体', '配置与许可', '合计'],
    ['native', 'sinex'].map((id) => {
      const { script, markup, style, total } = size[id]
      return [
        id,
        ...[script, markup, style, total - script - markup - style, total].map((n) => fix(n / 1024)),
      ]
    }),
  )
  el('raw-size').onclick = () => download('sinex-' + platform + '-sizes', size)
}
if (sources.length) host()
const headers = ['微信模板', '改 1 格 · P95 ms', 'JSON 字节', '改 24 格 · P95 ms', 'JSON 字节']
el('experiments').innerHTML =
  '<thead><tr>' +
  headers.map((t) => '<th scope="col">' + t + '</th>').join('') +
  '</tr></thead><tbody>' +
  variants
    .map(
      ({ title, cells }) =>
        '<tr><th scope="row">' +
        title +
        '</th>' +
        cells
          .map(
            (group) =>
              '<td>' +
              group.map((s) => fix(s.p95)).join(' / ') +
              '</td><td>' +
              group[1].bytes +
              '</td>',
          )
          .join('') +
        '</tr>',
    )
    .join('') +
  '</tbody>'
el('raw-experiments').onclick = () =>
  download(
    'sinex-wechat-probes',
    variants.map(({ title, raw }) => ({ title, raw })),
  )
el('geometry').textContent = devices.geometry
function shot(container, id, image, description, file) {
  const grid = container === 'grid-shots'
  const name = grid && id === 'nativeview' ? 'Android Views' : labels[id]
  const figure = document.createElement('figure')
  figure.innerHTML =
    '<figcaption>' +
    heading(id, grid) +
    '</figcaption><button aria-label="查看 ' +
    name +
    ' ' +
    description +
    ' 原图"><img alt="' +
    name +
    ' ' +
    description +
    '"/></button>'
  figure.querySelector('img').src = image
  figure.querySelector('button').onclick = () => {
    el('picture').src = image
    el('picture').alt = name + ' ' + description
    el('caption').textContent = name + ' · ' + description
    el('original').href = image
    el('original').download = file + '.png'
    el('zoom').showModal()
    el('zoom').scrollTop = 0
  }
  el(container).append(figure)
  return figure
}
function showMotion() {
  const { images, batches, inspected, cards, unmatched, maxError } = data.motion
  const slider = el('motion-step')
  el('motion-overview').textContent =
    '两个完成批次共 ' +
    inspected +
    ' 张途中截图，' +
    (cards - unmatched).toLocaleString('zh-CN') +
    ' / ' +
    cards.toLocaleString('zh-CN') +
    ' 张完整卡片的两列文字与位置相符。卡片边缘距预期坐标最大差 ' +
    fix(maxError, 2) +
    ' 个物理像素。'
  function render(phase) {
    const {
      capture,
      audit: { runs },
    } = batches[phase]
    choices(
      'motion-mode',
      [
        ['forward', '正序'],
        ['reverse', '反序重跑'],
      ],
      phase,
      render,
    )
    table(
      'motion-stats',
      ['实现', '途中截图', '滚动步数范围', '完整卡片', '文字未匹配', '位置倒退', '最大偏差 px'],
      display.map((id) => {
        const s = runs[id].summary
        return [
          id,
          s.interior,
          s.first + '–' + s.last,
          s.cards,
          s.unmatched,
          s.reversals,
          fix(s.maxError),
        ]
      }),
    )
    const retained = new Map()
    el('motion-shots').replaceChildren()
    slider.oninput = () => {
      const cursor = Number(slider.value)
      el('motion-position').textContent =
        '目标第 ' + cursor + ' 步 · ' + (cursor * 32).toLocaleString('zh-CN') + ' dp'
      for (const id of display) {
        const run = runs[id]
        const matches = run.records.filter((r) => r.step > 0 && r.step < 329)
        const closest = matches.reduce((a, b) =>
          Math.abs(cursor - b.step) < Math.abs(cursor - a.step) ? b : a,
        )
        const { file, first, step } = closest
        const old = retained.get(id)
        if (old?.file === file) continue
        const source = capture.frames[id].find((f) => f.file === file)
        const last = first + closest.cards.length - 1
        const description = '第 ' + step + ' 步 · 第 ' + first + '–' + last + ' 行'
        const figure = shot(
          'motion-shots',
          id,
          images[source.sha256],
          description,
          phase + '-' + file.slice(0, -4),
        )
        const caption = document.createElement('div')
        caption.className = 'motion-info'
        caption.textContent = description
        figure.append(caption)
        if (old) old.figure.replaceWith(figure)
        retained.set(id, { file, figure })
      }
    }
    slider.oninput()
  }
  render('forward')
  const failed = batches.stalled.capture.frames.reactnative
  el('motion-interrupted-text').textContent =
    '反序首次尝试中，RN 应用已显示列表，' +
    fix(failed.at(-1).after / 1000, 1) +
    ' 秒内采集的 ' +
    failed.length +
    ' 张截图的应用区域逐字节相同，测试驱动未报告完成。使用同一个 APK 重跑成功。这个问题发生在自动滚动启动阶段，原因未确定。它没有进入滚动耗时样本。'
  for (const [frame, label] of [
    [failed[0], '第一张'],
    [failed.at(-1), '最后一张'],
  ]) {
    const figure = shot(
      'motion-stalled',
      'reactnative',
      images[frame.sha256],
      label,
      'stalled-' + frame.file.slice(0, -4),
    )
    figure.querySelector('figcaption').append(' · ' + label)
  }
  el('raw-motion').onclick = () => download('sinex-motion', batches)
}
showMotion()
for (const id of display) shot('shots', id, peers[id].image, '长列表终点', id)
for (const id of display) shot('grid-shots', id, peers[id].grid, '点击更新', 'touch-' + id)
const { area } = captures
el('mini-geometry').textContent =
  '两种实现的 24 个数字逐一匹配。下方为未裁切原图。对比从第 ' +
  (area.y + 1) +
  ' 行开始的 ' +
  area.width +
  ' × ' +
  area.height +
  ' 像素网格区域，RGB 不同的像素数为 ' +
  area.pixels +
  '。标题、统计表和切换按钮均在比较范围外。微信只核对了两种状态的页面文本。'
for (const id of ['native', 'sinex'])
  shot('mini-shots', id, captures.shots[id].image, '抖音小程序', 'douyin-' + id)
const other = data.rowCaptures
el('rows-geometry').textContent =
  '第二批复测结束后切换预览。相同网格区域共 ' +
  (other.area.width * other.area.height).toLocaleString('en-US') +
  ' 个像素，RGB 不同的像素数为 ' +
  other.area.pixels +
  '。'
for (const id of ['native', 'rows'])
  shot('rows-shots', id, other.shots[id].image, '抖音小程序复测', 'douyin-rows-' + id)
for (const [host, { area, shots, maxEdge }] of Object.entries(data.templateCaptures)) {
  const label = host === 'wechat' ? '微信' : '抖音'
  el(host + '-template-diff').textContent =
    (host === 'wechat'
      ? '第二批微信工具窗口 JPEG，86% 缩放，按原分辨率保留模拟器屏幕。16 处文字的可见边界最大相差 ' +
        maxEdge +
        ' 像素。'
      : '第二批抖音工具直接导出的 PNG。与默认模板相比，行模板在这块区域内的像素完全相同。') +
    '对比手写原生，列表区域共 ' +
    (area.width * area.height).toLocaleString('en-US') +
    ' 个像素，' +
    area.pixels.toLocaleString('en-US') +
    ' 个有差异，单通道最大差为 ' +
    area.max +
    ' / 255。'
  for (const id of ['native', 'template'])
    shot(host + '-template-shots', id, shots[id].image, label + '十万行列表复测', host + '-row-' + id)
}
for (const [index, { area, first, shots }] of data.windowCaptures.entries()) {
  const title = index ? 'deep' : 'first'
  el(title + '-diff').textContent =
    (index ? '第二批保留跳转后的两组页面数据。' : '第一批结束后重建首屏。') +
    '第 ' +
    first.toLocaleString('en-US') +
    ' 至 ' +
    (first + 7).toLocaleString('en-US') +
    ' 行共 ' +
    (area.width * area.height).toLocaleString('en-US') +
    ' 像素，其中 ' +
    area.pixels.toLocaleString('en-US') +
    ' 个 RGB 值有差异，单通道最大相差 ' +
    area.max +
    ' / 255。'
  for (const id of ['native', 'sinex'])
    shot(
      title + '-shots',
      id,
      shots[id].image,
      '抖音列表 · 第 ' + first + ' 行',
      'douyin-' + title + '-' + id,
    )
}
el('close').onclick = () => el('zoom').close()
for (const [title, text] of methods) {
  const item = document.createElement('article')
  const h = document.createElement('h3'),
    p = document.createElement('p')
  h.textContent = title
  p.textContent = text
  item.append(h, p)
  el('notes').append(item)
}
