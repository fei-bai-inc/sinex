const names = {
  macos: 'macOS',
  ios: 'iOS 模拟器',
  android: 'Android 模拟器',
  chromium: 'Chromium · DOM',
  webkit: 'WebKit · DOM',
  'chromium-canvas': 'Chromium · 画布',
  'webkit-canvas': 'WebKit · 画布',
}
const view = { device: 'macos', scene: 'scroll', round: 0 }
const number = (n) => n.toLocaleString('en-US')
const time = (n) => (n / 1000).toFixed(2) + ' ms'
const mb = (n) => (n / 1000000).toFixed(2) + ' MB'
const pct = (values, fraction = 0.95) =>
  values.slice().sort((a, b) => a - b)[Math.ceil(fraction * values.length) - 1]
const cells = (items, tag = 'td') =>
  '<tr>' + items.map((v) => '<' + tag + '>' + v + '</' + tag + '>').join('') + '</tr>'
const table = (head, rows) =>
  '<table><thead>' +
  cells(head, 'th') +
  '</thead><tbody>' +
  rows.map((row) => cells(row)).join('') +
  '</tbody></table>'
const kpi = (title, value, unit = '') =>
  '<div><span>' +
  title +
  '</span><strong>' +
  number(value) +
  '<small>' +
  unit +
  '</small></strong></div>'
const frame = $('#position')
const chart = $('#chart')
let current, control, scaleX, scaleY, baseline
function showFrame() {
  const index = Number(frame.value) - 1
  const us = current.intervalsUs[index]
  const jump = view.scene === 'jumps' && index % 12 === 0
  $('#frame').textContent = '第 ' + (index + 1) + ' 帧' + (jump ? ' · 跳转' : '')
  $('#current').textContent = time(us)
  $('#controlTime').textContent = control ? time(control.intervalsUs[index]) : ''
  frame.setAttribute(
    'aria-valuetext',
    $('#frame').textContent +
      '，网格复用 ' +
      time(us) +
      (control ? '，逐帧重绘 ' + time(control.intervalsUs[index]) : ''),
  )
  const x = scaleX(index)
  const dot = (t, c) =>
    '<circle r="4.5" stroke="white" stroke-width="2" cx="' +
    x +
    '" cy="' +
    scaleY(t) +
    '" fill="' +
    c +
    '"/>'
  $('#indicator').innerHTML =
    '<path d="M' +
    x +
    ' 3 V' +
    baseline +
    '" stroke="#8293af" stroke-dasharray="3 3"/>' +
    (control ? dot(control.intervalsUs[index], '#bc5b2e') : '') +
    dot(us, '#2757e9')
}
function plot() {
  const width = Math.max(chart.clientWidth, 200),
    h = chart.clientHeight
  const left = 38,
    right = width - 10
  baseline = h - 30
  const maxTime = Math.max(...current.intervalsUs, ...(control?.intervalsUs ?? []))
  const tick = Math.ceil((maxTime * 1.1) / 4000) * 1000
  scaleX = (i) => left + (i * (right - left)) / 299
  scaleY = (us) => baseline - (us / (4 * tick)) * (baseline - 9)
  const line = (values, color, weight) =>
    '<path stroke="' +
    color +
    '" fill="none" stroke-width="' +
    weight +
    '" stroke-linejoin="round" d="' +
    values.map((v, i) => (i ? 'L' : 'M') + scaleX(i).toFixed(2) + ' ' + scaleY(v).toFixed(2)).join('') +
    '"/>'
  const marks = []
  for (let i = 0; i <= 4; i++) {
    const y = scaleY(i * tick)
    marks.push('<path d="M' + left + ' ' + y + 'H' + right + '" stroke="#e0e6ef"/>')
    marks.push('<text text-anchor="end" x="28" y="' + (y + 4) + '">' + (i * tick) / 1000 + '</text>')
  }
  for (const n of width < 490 ? [1, 100, 200, 300] : [1, 50, 100, 150, 200, 250, 300]) {
    marks.push(
      '<text text-anchor="middle" x="' + scaleX(n - 1) + '" y="' + (h - 7) + '">' + n + '</text>',
    )
  }
  if (!control)
    for (let i = 0; i < 300; i += 12) {
      marks.push('<path d="M' + scaleX(i) + ' 9V' + baseline + '" stroke="#e5eaf5" stroke-width="4"/>')
    }
  if (control) marks.push(line(control.intervalsUs, '#d2885d', 1.4))
  marks.push(line(current.intervalsUs, '#2757e9', 1.9), '<g id="indicator"></g>')
  chart.innerHTML = marks.join('')
  chart.setAttribute(
    'aria-label',
    names[view.device] + ' 第 ' + (view.round + 1) + ' 轮，300 个提交间隔，单位为毫秒',
  )
  showFrame()
}
function render() {
  const series = data[$('#session').value] ?? data
  const device = series.devices[view.device]
  const runs = device[view.scene]
  view.round = Math.min(view.round, runs.length - 1)
  $('#round').innerHTML = runs
    .map((_, i) => '<option value="' + i + '">第 ' + (i + 1) + ' 轮</option>')
    .join('')
  $('#round').value = view.round
  current = runs[view.round]
  control = view.scene === 'scroll' ? device.repaint[view.round] : null
  $('#control').hidden = !control
  $('#jump').hidden = !!control
  const m = current.scroll
  $('#numbers').innerHTML = [
    kpi('中位间隔', (m.interval_p50_us / 1000).toFixed(2), 'ms'),
    kpi('P95 间隔', (m.interval_p95_us / 1000).toFixed(2), 'ms'),
    kpi('最长间隔', (m.interval_max_us / 1000).toFixed(2), 'ms'),
    kpi('复用网格', m.reused_frames, '/ ' + m.frames + ' 帧'),
  ].join('')
  const line = (title, v) => [
    title,
    time(v.interval_p95_us),
    time(v.interval_p99_us),
    v.gaps_over_25ms + ' 次',
    v.commits,
    mb(v.mesh_bytes),
    time(v.reused_commands_us + v.rebuilt_commands_us),
    v.missing_cells + ' / ' + number(v.checked_cells),
  ]
  $('#traceSummary').innerHTML = control
    ? table(
        [
          '绘制方式',
          '间隔 P95',
          '间隔 P99',
          '超过 25 ms',
          '列表提交',
          '网格上传',
          '命令总耗时',
          '缺失 / 检查',
        ],
        [line('网格复用', m), line('逐帧重绘', control.scroll)],
      )
    : table(
        ['范围', '跳转间隔', '工作线程', '主线程接收及应用', '超过 25 ms', '缺失 / 检查'],
        [
          [
            '25 次跳转的 P95',
            ...['intervalUs', 'workerUs', 'deliveryUs'].map((k) =>
              time(pct(current.jumpTimings.map((t) => t[k]))),
            ),
            current.jumpTimings.filter((t) => t.intervalUs > 25000).length + ' 次',
            m.missing_cells + ' / ' + number(m.checked_cells),
          ],
        ],
      )
  $('#setup').textContent = [
    names[view.device],
    current.date.slice(0, 19).replace('T', ' ') + ' UTC',
    current.device ?? current.cpu,
    current.gpu,
    m.logical_width + ' × ' + m.logical_height + ' @' + m.dpr_milli / 1000 + '×',
    '共 ' + m.frames + ' 帧',
    '峰值 ' + m.peak_nodes + ' 个绘制节点',
    '通知 JS ' + m.scroll_notifications + ' 次',
  ].join('　·　')
  frame.value = current.intervalsUs.indexOf(m.interval_max_us) + 1
  plot()
}
$('#when').textContent = data.devices.macos.scroll[0].date.slice(0, 10) + '  UTC'
buttons('#devices', view.device, (key) => {
  view.device = key
  render()
})
buttons('#workloads', view.scene, (key) => {
  view.scene = key
  render()
})
$('#session').onchange = render
$('#round').onchange = (e) => {
  view.round = Number(e.target.value)
  render()
}
frame.oninput = showFrame
frame.onpointermove = (e) => {
  if (e.pointerType !== 'mouse') return
  const rect = frame.getBoundingClientRect()
  frame.value = 1 + Math.round((299 * (e.clientX - rect.left)) / rect.width)
  showFrame()
}
new ResizeObserver(plot).observe(chart)

const screenTest = data.viewportTest
const selector = $('#projectionRound')
selector.innerHTML = ['合并六轮', ...screenTest.offscreen.rounds.map((_, i) => '第 ' + (i + 1) + ' 轮')]
  .map((label, i) => '<option value="' + i + '">' + label + '</option>')
  .join('')
function projectionResults() {
  const round = Number(selector.value)
  const total = (a) => a.reduce((s, n) => s + n, 0)
  const rows = ['android', 'ios'].map((os) => {
    const runs = screenTest[os].filter((r) => !round || round === r.round)
    function summary(variant) {
      const selected = runs.filter((r) => r.variant === variant)
      const intervals = selected.flatMap((r) => r.intervalsUs)
      const commands = total(
        selected.map(({ scroll }) => scroll.rebuilt_commands_us + scroll.reused_commands_us),
      )
      return [
        (commands / intervals.length).toFixed(1) + ' µs',
        time(pct(intervals)),
        intervals.filter((v) => v > 25000).length,
      ]
    }
    const inline = summary('scroll'),
      buffer = summary('uniform')
    return [names[os], inline[0], buffer[0], inline[1], buffer[1], inline[2] + ' / ' + buffer[2]]
  })
  $('#projectionTable').innerHTML = table(
    [
      '设备',
      '内联命令均值',
      '缓冲区命令均值',
      '内联间隔 P95',
      '缓冲区间隔 P95',
      '超过 25 ms（内联 / 缓冲区）',
    ],
    rows,
  )
  const off = screenTest.offscreen
  const selected = off.rounds.filter((_, i) => !round || i + 1 === round)
  const microseconds = (key) => {
    const times = selected.flatMap((v) => v[key])
    return (pct(times, 0.5) / 1000).toFixed(2) + ' / ' + (pct(times) / 1000).toFixed(2) + ' µs'
  }
  $('#offscreen').textContent =
    off.gpuName +
    ' · ' +
    off.backend +
    ' 离屏提交。中位数和 P95 分别为内联 ' +
    microseconds('pushNs') +
    '，缓冲区 ' +
    microseconds('uniformNs') +
    '。'
}
selector.onchange = projectionResults
projectionResults()

const timing = data.shape.measurements
const timings = timing[0].freshNs
$('#shapeRounds').innerHTML = ['中位数', ...timings.map((_, i) => String(i + 1))]
  .map((text, key) => '<button data-key="' + key + '">' + text + '</button>')
  .join('')
buttons('#shapeRounds', '0', (key) => {
  const index = Number(key) - 1
  function sample(values) {
    if (index >= 0) return values[index]
    const sorted = values.slice().sort((a, b) => a - b)
    return (sorted[2] + sorted[3]) / 2
  }
  $('#shapeTable').innerHTML = timing
    .map((t) => {
      const first = sample(t.freshNs) / (t.labels * 1000),
        next = sample(t.reuseNs) / (t.labels * 1000)
      return cells([
        t.workload === 'ascii' ? '英文与数字' : '中英混排',
        first.toFixed(2) + ' µs',
        next.toFixed(2) + ' µs',
        ((1 - next / first) * 100).toFixed(1) + '%',
      ])
    })
    .join('')
})
$('#shapeNote').textContent =
  data.shape.cpu +
  ' · release 构建。两条路径各预热 100 条，每轮调换先后顺序。表中为单条均摊耗时，仅包含排版，未包含光栅化和显示。'

function systemStats() {
  const rows = (data[$('#systemSession').value] ?? data).system
  const system = rows[0]
  $('#systemDescription').textContent =
    '在同一个 Android 16 ARM64 模拟器中交替运行 Sinex 和系统 ListView，各 ' +
    system.runs +
    ' 轮。每轮从目标图层的 SurfaceFlinger 记录中读取最后 120 个有效呈现间隔。每组共 ' +
    system.count +
    ' 个样本。'
  $('#systemTable').innerHTML = rows
    .map((r) =>
      cells([
        r.variant,
        time(r.p50),
        time(r.p95),
        time(r.p99),
        time(r.max),
        r.over + ' / ' + r.count,
        (r.pss / 1024).toFixed(1) + ' MiB',
      ]),
    )
    .join('')
  const [sinex, reference] = rows.map((r) => r.areas)
  const mib = (n) => (n / 1024).toFixed(2)
  $('#memoryTable').innerHTML = table(
    ['内存分项', 'Sinex', 'ListView', '差额'],
    Object.keys(sinex).map((key) => {
      const delta = sinex[key] - reference[key]
      return [key, mib(sinex[key]), mib(reference[key]), (delta > 0 ? '+' : '') + mib(delta)]
    }),
  )
}
$('#systemSession').onchange = systemStats
systemStats()
$('#pair').replaceChildren(preview('Sinex', 'Sinex'), preview('ListView', 'Android ListView'))
const pairs = {
  dom: ['ios', 'android', 'chromium', 'webkit'],
  canvas: ['ios', 'android', 'chromium-canvas', 'webkit-canvas'],
  web: ['chromium', 'chromium-canvas', 'webkit', 'webkit-canvas'],
}
let renderer = 'dom',
  shot = '-zh'
function showCaptures() {
  $('#screens').replaceChildren(...pairs[renderer].map((os) => preview(os + shot, names[os])))
}
buttons('#states', shot, (key) => {
  shot = key
  showCaptures()
})
buttons('#renderers', renderer, (key) => {
  renderer = key
  showCaptures()
})
const stride = data.stride
buttons('#strideStates', 'home', (state) => {
  $('#strideScreens').replaceChildren(
    ...pairs.dom.map((os) => preview('stride/' + os + '-' + state, names[os])),
  )
})
$('#strideParity').textContent =
  '12 张截图中抽查了卡片、按钮、柱状图和文字。边缘最大偏差 ' +
  stride.edge +
  ' 逻辑像素，文字边界最大偏差 ' +
  stride.ink +
  ' 逻辑像素，填充色最大通道差 ' +
  stride.channel +
  '/255。'
const strideRound = $('#strideRound')
strideRound.innerHTML = ['各轮中位数', ...stride.rounds.map((_, i) => '第 ' + (i + 1) + ' 轮')]
  .map((v, i) => '<option value="' + i + '">' + v + '</option>')
  .join('')
function strideResults() {
  const index = Number(strideRound.value) - 1
  const rows = ['row', 'label'].map((variant, i) => {
    const sample = stride.parity[variant]
    const values = ['p50_us', 'p95_us', 'p99_us'].map((k) => {
      const samples = stride.rounds.map((r) => r[variant][k])
      if (index >= 0) return time(samples[index])
      samples.sort((a, b) => a - b)
      return time((samples[2] + samples[3]) / 2)
    })
    return [i ? '只更新距离标签' : '重新渲染整行', ...values, sample.measured, sample.changed]
  })
  $('#strideTable').innerHTML = table(
    ['单位变更时', '中位数', 'P95', 'P99', '重新测量节点', '变更绘制节点'],
    rows,
  )
}
strideRound.onchange = strideResults
strideResults()
$('#strideMethod').textContent =
  stride.cpu +
  ' · macOS 生产构建。两种写法均使用 Sinex。每轮各切换 200 次，记录按压到 QuickJS 完成更新并由 Rust 应用场景的时间，不含屏幕绘制。六轮交替执行，默认显示各轮分位数的中位数。节点计数来自首个切换。另在 ' +
  stride.parity.states +
  ' 种界面状态对比 ' +
  number(stride.parity.nodes) +
  ' 个绘制节点，未发现差异。'
const a = data.alignment
$('#parityNote').textContent =
  '六种渲染环境的 24 张截图中，抽样控件的边缘最大偏差为 ' +
  a.edge +
  ' 逻辑像素，填色通道最大偏差为 ' +
  a.fill +
  '/255。文字与图标的可见边界最大偏差为 ' +
  a.ink +
  ' 逻辑像素，三行段落最大偏差为 ' +
  a.wrap +
  ' 逻辑像素。另在 Metal 上比较缓存平移与逐帧重绘，' +
  number(data.gpu.pixels) +
  ' 个像素中有 ' +
  number(data.gpu.different) +
  ' 个不同，最大单通道偏差为 ' +
  data.gpu.delta +
  '/255。同一缓存策略下，' +
  data.gpu.pairs +
  ' 组内联与缓冲区投影画面逐字节一致。'
const fields = {
  firstBytes: '首次挂载',
  incrementBytes: '计数加一',
  listOpenBytes: '打开列表',
  blockMeanBytes: '换块均值',
  endJumpBytes: '跳到末尾',
}
$('#miniTable').innerHTML = Object.entries(fields)
  .map(([key, name]) => cells([name, number(data.before[key]) + ' B', number(data.mini[key]) + ' B']))
  .join('')
const p = data.projection
$('#miniNote').textContent =
  'Studio 在 Chromium 和 WebKit 对比了 ' +
  p.cases +
  ' 组页面，共 ' +
  number(p.nodes) +
  ' 个节点，发现 ' +
  p.different +
  ' 处布局或样式差异。' +
  number(p.pixels) +
  ' 个像素的最大通道差异为 ' +
  p.delta +
  '/255。训练日志的 ' +
  stride.projection.cases +
  ' 组对照中，' +
  number(stride.projection.nodes) +
  ' 个节点的布局和样式一致，' +
  number(stride.projection.pixels) +
  ' 个像素的最大通道差异为 ' +
  stride.projection.delta +
  '/255。'
$('#miniPageNote').textContent =
  '色谱示例的两个页面共用 ' +
  number(data.pages.sharedBytes) +
  ' 字节脚本和一份字体样式表。每页的注册脚本仅 ' +
  data.pages.pages[0].entryBytes +
  ' 字节。按文案裁剪中文字库后，微信目录从 ' +
  number(data.font.before) +
  ' 缩小到 ' +
  number(data.font.after) +
  ' 字节。两个浏览器共 ' +
  data.pages.fontParity.length +
  ' 组画面对照，裁剪前后像素一致。'
$('#palette').replaceChildren(
  preview('mini-colors', '色谱 · 列表'),
  preview('mini-color-detail', '色谱 · 详情'),
)
buttons('#burst', '8', (key) => {
  const batches = data.transport.filter((entry) => entry.burst === Number(key))
  const rows = batches.flatMap((entry) =>
    ['direct', 'coalesce'].map((mode) => {
      const record = entry[mode]
      return [
        entry.scenario === 'scroll' ? '列表换块 64 次' : '计数加一 128 次',
        mode === 'direct' ? '逐次发送' : '合并待发画面',
        record.patches,
        record.maxOutstanding,
        number(record.maxBytes) + ' B',
        number(record.totalBytes) + ' B',
      ]
    }),
  )
  $('#transportTable').innerHTML = table(
    ['工作负载', '策略', '发送次数', '待确认峰值', '最大单次', '总传输量'],
    rows,
  )
  $('#transportNote').textContent =
    '两种策略逐项对比了 ' +
    batches.reduce((s, r) => s + r.compared, 0) +
    ' 组确认后的场景，最终显示结果相同。合并策略可减少积压，也可能增加单次发送量。测试未测量平台回调时延。'
})
for (const engine of ['chromium', 'webkit']) {
  for (const layout of [false, true]) {
    const group = data.web.reports.filter((r) => r.engine === engine && r.layout === layout)
    const react = group.find((r) => r.variant === 'react-dom'),
      sinex = group.find((r) => r.variant === 'sinex/web')
    $('#webTable').insertAdjacentHTML(
      'beforeend',
      cells([
        names[engine].split(' · ')[0] + ' ' + react.version.split('.')[0],
        layout ? '更新并读取布局' : '更新计数',
        sinex.p50us,
        react.p50us,
        sinex.p95us,
        react.p95us,
      ]),
    )
  }
}

// Host console input is data. Never put untrusted strings into HTML.
const probeBox = $('#probeTable')
const probeStatus = $('#probeStatus')
const probeInput = $('#probeInput')
let imports = []
const stats = ['p50', 'p95', 'p99', 'max']
function parseProbe(line) {
  const obj = JSON.parse(line.trim().replace(/^SINEX_PROBE\s+/, ''))
  const requireValid = (ok) => {
    if (!ok) throw Error('Invalid measurement')
  }
  requireValid(
    obj.version === 1 &&
      typeof obj.platform === 'string' &&
      /^[a-z][a-z0-9-]{0,39}$/.test(obj.platform),
  )
  requireValid(
    ['plain', 'indexed', 'rows'].includes(obj.format) &&
      ['Date.now', 'performance.now'].includes(obj.clock),
  )
  requireValid(
    [obj.size.width, obj.size.height, obj.size.scale].every(
      (n) => Number.isFinite(n) && n > 0 && n < 1000000,
    ),
  )
  requireValid(obj.warmup === 12 && Array.isArray(obj.results) && obj.results.length === 2)
  obj.results.forEach((r, i) => {
    requireValid(r.samples === 100 && r.cells === (i === 0 ? 1 : 24))
    for (const field of ['renderMs', 'setDataMs', 'totalMs', 'jsonBytes']) {
      let last = 0
      for (const key of stats) {
        const n = r[field][key]
        requireValid(Number.isFinite(n) && n >= last)
        requireValid(field === 'jsonBytes' ? Number.isSafeInteger(n) && n > 0 : n <= 3000)
        last = n
      }
    }
    for (const key of stats) requireValid(r.totalMs[key] >= Math.max(r.renderMs[key], r.setDataMs[key]))
  })
  return obj
}
function showProbes() {
  probeBox.replaceChildren()
  probeBox.hidden = imports.length === 0
  if (!imports.length) return
  const key = $('#probeMetric').value
  const report = document.createElement('table')
  const add = (part, tag, values) => {
    const tr = part.insertRow()
    for (const value of values) {
      const node = document.createElement(tag)
      node.textContent = String(value)
      tr.append(node)
    }
  }
  const stat = key === 'max' ? '最大值' : key.toUpperCase()
  add(report.createTHead(), 'th', [
    '本地记录',
    '视口',
    '格式',
    '更新数',
    'React (ms)',
    'setData (ms)',
    '总耗时 (ms)',
    '补丁 (B)',
    '时钟',
  ])
  const rows = report.createTBody()
  imports.forEach((item, i) => {
    const s = item.size
    for (const r of item.results) {
      add(rows, 'td', [
        i + 1 + ' · ' + item.platform,
        s.width + ' × ' + s.height + ' @' + s.scale,
        item.format,
        r.cells,
        r.renderMs[key].toFixed(3),
        r.setDataMs[key].toFixed(3),
        r.totalMs[key].toFixed(3),
        number(r.jsonBytes[key]),
        item.clock,
      ])
    }
  })
  probeBox.append(report)
  probeStatus.textContent = imports.length + ' 条本地记录 · 每组 100 次采样 · 各列显示' + stat
}
function resetProbe() {
  imports = []
  probeStatus.textContent = ''
  probeStatus.removeAttribute('data-error')
  showProbes()
}
$('#readProbe').onclick = () => {
  resetProbe()
  const lines = probeInput.value
    .trim()
    .split(/\r?\n/)
    .filter((s) => s.trim())
  try {
    if (!lines.length || lines.length > 32 || probeInput.value.length > 131072) throw Error()
    for (const line of lines) imports.push(parseProbe(line))
    showProbes()
  } catch {
    const row = imports.length + 1
    resetProbe()
    probeStatus.dataset.error = ''
    probeStatus.textContent =
      !lines.length || lines.length > 32
        ? '请粘贴 1 到 32 条完整记录。'
        : '第 ' + row + ' 行无法读取，请检查版本、字段和采样数。'
  }
}
$('#probeMetric').onchange = showProbes
probeInput.oninput = resetProbe
$('#clearProbe').onclick = () => {
  probeInput.value = ''
  resetProbe()
  probeInput.focus()
}
