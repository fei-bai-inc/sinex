const $ = (selector) => document.querySelector(selector)
const data = JSON.parse($('#samples').textContent)
function buttons(selector, initial, select) {
  const controls = [...$(selector).querySelectorAll('button')]
  function activate(button) {
    controls.forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
    select(button.dataset.key)
  }
  controls.forEach((b) => b.addEventListener('click', () => activate(b)))
  activate(controls.find((b) => b.dataset.key === initial))
}

function preview(key, label) {
  const figure = document.createElement('figure')
  const caption = document.createElement('figcaption')
  caption.textContent = label
  const open = document.createElement('button')
  open.setAttribute('aria-label', '查看' + label + '大图')
  const image = new Image()
  image.src = data.screens[key]
  image.alt = label
  open.append(image)
  open.onclick = () => {
    $('#full').src = image.src
    $('#full').alt = label
    const shot = data.gallery.frames[key] ?? data.gallery.desktop[key] ?? data.gallery.widths[key]
    $('#zoomTitle').textContent = label + (shot ? ' · ' + shot.width + ' × ' + shot.height : '')
    $('#saveShot').href = image.src
    const jpeg = image.src.startsWith('data:image/jpeg;')
    $('#saveShot').download = 'sinex-' + key.replaceAll('/', '-') + (jpeg ? '.jpg' : '.png')
    $('#saveShot').textContent = jpeg ? '保存 JPEG' : '保存 PNG'
    zoomScale(false)
    $('#zoom').showModal()
  }
  figure.append(caption, open)
  return figure
}
$('#close').onclick = () => $('#zoom').close()
function zoomScale(fit) {
  $('#zoomScale').setAttribute('aria-pressed', String(fit))
  $('#zoomScale').textContent = fit ? '适应窗口' : '原尺寸'
  $('.zoomPane').classList.toggle('actual', fit)
  $('.zoomPane').scrollTo(0, 0)
}
$('#zoomScale').onclick = () => zoomScale(!$('.zoomPane').classList.contains('actual'))
$('#full').onclick = $('#zoomScale').onclick
$('#zoom').onclick = (e) => {
  if (e.target === $('#zoom')) $('#zoom').close()
}

function initGallery() {
  const { states, frames, devices, measurements, summary } = data.gallery
  let current = 'studio-zh'
  let aligned = true
  const group = { studio: 'Sinex Studio', stride: 'Stride', palette: '色谱' }
  const selected = { studio: current, stride: 'stride-home', palette: 'palette-home' }
  const left = $('#wipeLeft'),
    right = $('#wipeRight'),
    cut = $('#cut')
  const selectedPair = { left: 'wechat', right: 'chromium' }
  function updateCut() {
    $('#wipe').style.setProperty('--cut', cut.value + '%')
    cut.setAttribute(
      'aria-valuetext',
      '左图 ' + cut.value + '%，右图 ' + (100 - Number(cut.value)) + '%',
    )
  }
  cut.oninput = updateCut
  function compare() {
    if (!$('#hostWipe').open) return
    const keys = [left.value, right.value].map((os) =>
      states[current].keys.find((k) => frames[k].os === os),
    )
    const width = Math.max(...keys.map((k) => frames[k].width / frames[k].scale))
    $('#wipe').style.aspectRatio = width + ' / 700'
    $('#wipe').style.maxWidth = width + 'px'
    keys.forEach((key, i) => {
      const frame = frames[key]
      const image = i ? $('#wipeB') : $('#wipeA')
      image.src = data.screens[key]
      image.alt =
        (i ? '右图' : '左图') + ' · ' + devices[frame.os].title + ' · ' + states[current].title
      image.style.width = (100 * frame.width) / frame.scale / width + '%'
      image.style.top = (-100 * frame.top) / frame.scale / 700 + '%'
    })
    $('#wipeInfo').textContent = keys
      .map((key, i) => {
        const device = devices[frames[key].os]
        return (i ? '右图 ' : '左图 ') + device.title + ' ' + Number(device.width.toFixed(1)) + ' px'
      })
      .join('　')
    updateCut()
  }
  $('#hostWipe').ontoggle = compare
  for (const input of [left, right]) {
    input.onchange = () => {
      const other = input === left ? right : left
      // Swapping an already selected side keeps two distinct platforms.
      if (input.value === other.value) other.value = input.dataset.prior
      selectedPair.left = left.dataset.prior = left.value
      selectedPair.right = right.dataset.prior = right.value
      compare()
    }
  }
  function updateChoices(keys) {
    const list = keys.map((key) => frames[key].os)
    const preferred = list.includes(selectedPair.left) ? selectedPair.left : list[0]
    for (const input of [left, right]) {
      input.replaceChildren(...list.map((os) => new Option(devices[os].title, os)))
      input.dataset.prior = input.value =
        input === left
          ? preferred
          : list.includes(selectedPair.right) && selectedPair.right !== preferred
            ? selectedPair.right
            : list.find((os) => os !== preferred)
    }
    compare()
  }
  function crop(figure, frame, top, height) {
    const button = figure.querySelector('button')
    button.style.aspectRatio = frame.width + ' / ' + height
    const img = button.querySelector('img')
    img.style.marginTop = (-100 * top) / frame.width + '%'
    button.classList.add('cropped')
  }
  let widthMode = 'aligned'
  function renderWidths() {
    if (!$('#sameWidth').open) return
    const { widths, widthStats } = data.gallery
    const panels = Object.entries(widths).map(([key, frame]) => {
      const section = document.createElement('article')
      const title = document.createElement('h5')
      const shots = document.createElement('div')
      const note = document.createElement('p')
      title.textContent = frame.logicalWidth + ' × ' + frame.logicalHeight
      const peer = frames[frame.peer]
      const items = [
        [key, frame, '微信 · ' + frame.model],
        [frame.peer, peer, peer.os === 'ios' ? 'iOS · iPhone 17' : '抖音 · 开发者工具'],
      ]
      for (const [id, img, label] of items) {
        const fig = preview(id, label)
        if (widthMode === 'aligned') crop(fig, img, img.top, 700 * img.scale)
        shots.append(fig)
      }
      const { edge, ink } = widthStats[key]
      note.textContent = '边缘最大差 ' + edge + '　·　文字与图标最大差 ' + ink
      section.append(title, shots, note)
      return section
    })
    $('#widthShots').replaceChildren(...panels)
  }
  $('#sameWidth').ontoggle = renderWidths
  buttons('#widthMode', widthMode, (mode) => {
    widthMode = mode
    renderWidths()
  })
  let pixelSource = 'wechat'
  function renderPixels() {
    const key = pixelSource + '/' + current
    const result = data.gallery.comparisons[key]
    $('#hostPixels').hidden = !result
    if (!result || !$('#hostPixels').open) return
    const { width, height, webWidth, viewport, pixels, over16, meanChannel } = result
    const name = 'matched/' + key.replace('/', '-')
    const frame = frames[key]
    const a = preview(key, devices[frame.os].title)
    crop(a, frame, frame.top, height)
    const b = preview(name, '同尺寸 Web · Chromium')
    crop(b, { width }, 0, height)
    b.querySelector('img').style.width = (100 * webWidth) / width + '%'
    $('#pixelShots').replaceChildren(a, b, preview(name + '-delta', '像素差异分布'))
    $('#pixelTitle').textContent =
      group[current.split('-')[0]] +
      ' · ' +
      states[current].title +
      '　/　' +
      viewport.join(' × ') +
      ' 逻辑像素'
    $('#pixelCounts').textContent =
      width +
      ' × ' +
      height +
      ' 个像素中，' +
      over16.toLocaleString('zh-CN') +
      ' 个像素的最大通道差超过 16 级，占 ' +
      ((100 * over16) / pixels).toFixed(2) +
      '%。全部通道的平均绝对误差为 ' +
      meanChannel.toFixed(2) +
      ' / 255。'
  }
  $('#hostPixels').ontoggle = renderPixels
  buttons('#pixelSource', pixelSource, (source) => {
    pixelSource = source
    renderPixels()
  })
  let desktopState = 'zh'
  function renderDesktop() {
    if (!$('#desktopCheck').open) return
    const resize = desktopState === 'resize'
    const id = 'studio-' + desktopState
    const section = $('#desktopShots')
    section.classList.toggle('resize', resize)
    const keys = resize
      ? ['desktop/studio-zh', 'desktop/studio-675', 'desktop/studio-960']
      : ['wechat/' + id, 'douyin/' + id, 'desktop/' + id]
    section.replaceChildren(
      ...keys.map((key) => {
        const frame = data.gallery.desktop[key] ?? frames[key]
        const title = devices[frame.os]?.title ?? 'macOS'
        const label =
          title + ' · ' + Math.round(frame.width / frame.scale) + (frame.os === 'macos' ? ' pt' : ' px')
        const figure = preview(key, label)
        const button = figure.querySelector('button')
        if (!resize) button.style.width = (100 * frame.width) / frame.scale / 393 + '%'
        crop(figure, frame, frame.top, resize ? frame.height - frame.top : 700 * frame.scale)
        return figure
      }),
    )
    if (resize) {
      $('#desktopTitle').textContent = '原生窗口 · 中文首页'
      $('#desktopNote').textContent =
        '同一示例在 390 和 675 点宽时使用单栏。达到 720 点后，计数器和任务区并排显示。'
    } else {
      const stats = data.gallery.desktopStats['desktop/' + id]
      $('#desktopTitle').textContent = 'Sinex Studio · ' + states[id].title
      $('#desktopNote').textContent =
        '按应用顶边对齐。微信与 macOS 同为 390 逻辑单位宽，6 个矩形的边缘最大相差 ' +
        stats.wxEdge +
        '，7 处文字和图标的可见边界最大相差 ' +
        stats.wxInk +
        ' 个逻辑像素。抖音多出 3 个逻辑像素，单独按布局规格测量。'
    }
  }
  $('#desktopCheck').ontoggle = renderDesktop
  buttons('#desktopStates', desktopState, (state) => {
    desktopState = state
    renderDesktop()
  })
  function renderGallery() {
    const { title, note, keys } = states[current]
    const display = group[current.split('-')[0]] + ' · ' + title
    updateChoices(keys)
    renderPixels()
    $('#hostNote').textContent = note
    $('#hostShots').classList.toggle('two', keys.length === 2)
    $('#hostShots').replaceChildren(
      ...keys.map((key) => {
        const frame = frames[key]
        const device = devices[frame.os]
        const figure = preview(key, device.title + ' · ' + display)
        const caption = figure.querySelector('figcaption')
        caption.textContent = device.title
        const small = document.createElement('small')
        small.textContent = device.source + ' · ' + Number(device.width.toFixed(1)) + ' px'
        caption.append(small)
        if (aligned) {
          // A logical pixel has the same displayed size across all columns.
          const width = frame.width / frame.scale
          figure.querySelector('button').style.width = (100 * width) / 412 + '%'
          crop(figure, frame, frame.top, 700 * frame.scale)
        }
        return figure
      }),
    )
    $('#plateCaption').textContent =
      display +
      '　/　' +
      (aligned
        ? '按应用顶边对齐，等比例展示前 700 个逻辑像素。'
        : '完整画面，保留系统区域。不同设备的图片按等宽展示。')
    const rows = keys.map((key) => {
      const { os, width, height } = frames[key]
      const { rectangles, ink, observations: o } = measurements[key]
      const peak = (obj, field) =>
        Object.keys(obj).length ? Math.max(...Object.values(obj).map((x) => x[field])) : '—'
      const extra = []
      if (o.pitch) extra.push('行距 ' + Math.min(...o.pitch) + '–' + Math.max(...o.pitch) + ' px')
      if (o.bottomGap !== undefined) extra.push('底部异色条 ' + o.bottomGap + ' px')
      if (o.footerClearance !== undefined) extra.push('页脚距底 ' + o.footerClearance + ' px')
      if (o.lastButtonClearance !== undefined) extra.push('按钮距底 ' + o.lastButtonClearance + ' px')
      if (o.status) extra.push(o.navigation ? '系统栏底色与时钟通过' : '顶栏通过，键盘占用底部')
      if (current === 'studio-wrap') extra.push('三行')
      if (current === 'studio-edit') extra.push('Entry')
      return [
        devices[os].title,
        width + ' × ' + height,
        peak(rectangles, 'edge'),
        peak(ink, 'offset'),
        peak(rectangles, 'channel'),
        extra.join('，') || '—',
      ]
    })
    const headers = [
      '平台',
      '截图尺寸',
      '边缘偏差 / px',
      '文字及图标偏差 / px',
      '色差 / 255',
      '另测项目',
    ]
    $('#hostMetrics').innerHTML =
      '<table><thead><tr>' +
      headers.map((s) => '<th>' + s + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((row) => '<tr>' + row.map((s) => '<td>' + s + '</td>').join('') + '</tr>').join('') +
      '</tbody></table>'
  }
  buttons('#hostApps', 'studio', (app) => {
    const items = Object.keys(states).filter((id) => id.startsWith(app + '-'))
    $('#hostStates').replaceChildren(
      ...items.map((id) => {
        const button = document.createElement('button')
        button.dataset.key = id
        button.textContent = states[id].title
        return button
      }),
    )
    buttons('#hostStates', selected[app], (id) => {
      selected[app] = id
      current = id
      renderGallery()
    })
  })
  buttons('#hostMode', 'aligned', (mode) => {
    aligned = mode === 'aligned'
    renderGallery()
  })
  const facts = (key) => measurements[key].observations
  const footer = (key) => facts('wechat/' + key).footerClearance.toFixed(1)
  const fixes = [
    [
      '微信 · 长任务页尾',
      'wechat/before-wrap',
      'wechat/studio-bottom',
      '滚至页尾后，文字距屏幕底边从 ' +
        footer('before-wrap') +
        ' 增至 ' +
        footer('studio-bottom') +
        ' 个逻辑像素，避开系统手势条。',
    ],
    [
      '抖音 · 深色背景',
      'douyin/before-dark',
      'douyin/studio-dark',
      '窗口高度与实际可见区域有差异。背景延伸至视口底部后，手势区上方的浅色条消失。',
    ],
    [
      '抖音 · 复制入口',
      'douyin/before-detail',
      'douyin/palette-detail',
      '详情页补齐与微信相同的复制入口。截图验证按钮可见，系统剪贴板写入只在模拟接口测试中验证。',
    ],
  ]
  for (const [title, before, after, description] of fixes) {
    const article = document.createElement('article')
    const heading = document.createElement('h4')
    heading.textContent = title
    article.append(heading)
    for (const [index, key] of [before, after].entries()) {
      const frame = frames[key]
      const label = index ? '修复后' : '修复前'
      const figure = preview(key, title + ' · ' + label)
      figure.querySelector('figcaption').textContent = label
      const detail = after.endsWith('detail')
      const h = 105 * frame.scale
      // Align both detail crops to the Blue hour line. The taller copy
      // control and the bottom inset move that line in the latter shot.
      crop(figure, frame, detail ? frame.top + (index ? 302 : 319) * frame.scale : frame.height - h, h)
      article.append(figure)
    }
    const p = document.createElement('p')
    p.textContent = description
    article.append(p)
    $('#fixCards').append(article)
  }
  for (const os of ['ios', 'android']) {
    for (const old of [true, false]) {
      const key = old ? 'before/' + os + '-dark' : os + '-dark'
      const frame = frames[key]
      const article = document.createElement('article')
      const title = devices[os].title + ' · ' + (old ? '修复前' : '修复后')
      const label = document.createElement('h4')
      label.textContent = title
      article.append(label)
      for (const top of [true, false]) {
        const fig = preview(key, title + (top ? ' · 状态栏' : ' · 底部'))
        const height = (top ? 116 : 108) * frame.scale
        crop(fig, frame, top ? 0 : frame.height - height, height)
        fig.querySelector('figcaption').remove()
        article.append(fig)
      }
      $('#barShots').append(article)
    }
  }
  const { all, mini } = summary
  const { replay } = data.gallery
  $('#hostReplay').textContent =
    '另用新构建的微信、抖音、支付宝、百度、快手小程序脚本，在相同视口和模拟 API 下回放 ' +
    replay.cases +
    ' 个状态。与抖音截图配套的页面数据比较，' +
    replay.nodes.toLocaleString('zh-CN') +
    ' 个有序节点一致。另用 ' +
    replay.viewports +
    ' 种模拟窗口执行 ' +
    replay.changes +
    ' 次尺寸变化，检查安全区、控件边界和响应式切换。以上模拟回放不计入宿主截图数。'
  $('#hostSummary').textContent =
    '主对照共 ' +
    all.count +
    ' 张最终画面，其中两款小程序各 ' +
    mini.count / 2 +
    ' 张。小程序的 ' +
    mini.rectangles +
    ' 个矩形与 ' +
    mini.ink +
    ' 处文字、图标样本中，边缘最大偏差 ' +
    mini.maxEdge +
    ' 个逻辑像素，文字和图标最大偏差 ' +
    mini.maxInk +
    ' 个逻辑像素，填色最大通道误差 ' +
    mini.maxChannel +
    '/255。结果只适用于所列样本。'
}
initGallery()
