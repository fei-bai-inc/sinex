// One source of truth for the report and the offline screenshot checks.
// Keep host chrome in every file. Only the presentation layer can clip it.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const devices = {
  wechat: {
    title: '微信小程序',
    source: '微信开发者工具',
    width: 390,
    scale: 1.94,
    top: 177,
    pixels: [756, 1638],
  },
  douyin: {
    title: '抖音小程序',
    source: '抖音开发者工具',
    width: 393,
    scale: 2,
    top: 212,
    pixels: [786, 1704],
  },
  chromium: { title: 'Web', source: 'Chromium', width: 390, scale: 1, top: 0, pixels: [390, 844] },
  ios: {
    title: 'iOS',
    source: 'iPhone 17 模拟器',
    width: 402,
    scale: 3,
    top: 186,
    pixels: [1206, 2622],
  },
  android: {
    title: 'Android',
    source: 'Pixel 9a 模拟器',
    width: 1080 / 2.625,
    scale: 2.625,
    top: 142,
    pixels: [1080, 2424],
  },
}
export const cases = {
  'studio-zh': ['中文首页', '共享 React 状态，计数 0，已完成 1 / 3。'],
  'studio-first': ['英文首页', '与中文首页使用相同的初始业务数据。'],
  'studio-dark': ['深色', '加一、勾选第二项、切换主题。计数 1，已完成 2 / 3。'],
  'studio-edit': ['输入', '输入 Entry。键盘、光标与视口平移由宿主管理，按添加按钮定位输入文字。'],
  'studio-wrap': [
    '长文换行',
    '添加相同的英文任务，确认 1 / 4 与三行正文。键盘收起后各平台停留位置可能不同。',
  ],
  'studio-bottom': ['滚至页尾', '两款小程序滚至长任务页尾，检查页脚和系统手势区的间距。'],
  'studio-list': ['十万行列表', '从第 1 行打开列表，检查首屏连续性。'],
  'studio-scroll': ['滚动后', '各宿主分别滚动，停留行号不同。仅检查可见行的间距和连续性。'],
  'stride-home': ['公里', '同一份 Restyle 界面，周总量 36.4 km，共 84 条记录。'],
  'stride-units': ['英里', '切换单位后周总量 22.6 mi，共 84 条记录。'],
  'stride-filter': ['筛选', '搜索 tempo，结果 28 条，首项 Market square 为 5.3 mi。'],
  'palette-home': ['色谱首页', '两款小程序的 12 色列表，首张色卡为晴空。'],
  'palette-detail': [
    '晴空详情',
    '从列表进入晴空，核对 #345DDD、复制入口和底部按钮。未向系统剪贴板写入内容。',
  ],
}
export const before = ['wechat/before-wrap', 'douyin/before-dark', 'douyin/before-detail']
// A full bleed background has no color change at the safe edge. Keep this
// origin independent of the widgets being measured so whole-page drift fails.
export function nativeTop(os, width, height, scale) {
  const env = os.toUpperCase() + '_TOP_PX'
  const top = process.env[env]
  if (top !== undefined) {
    assert.ok(
      /^\d+$/.test(top) && Number(top) < height / 4,
      env + ' must be the status inset in physical pixels',
    )
    return Number(top)
  }
  const device = devices[os]
  assert.deepEqual(
    [width, height, scale],
    [...device.pixels, device.scale],
    'Set ' + env + ' for a different simulator',
  )
  return device.top
}
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export function loadHosts(from, screens = {}) {
  const archive = JSON.parse(readFileSync(join(from, 'mini-captures.json'), 'utf8'))
  const states = {}
  const frames = {}
  const photos = new Set()
  const uses = new Set()
  const add = (os, id, key) => {
    const stride = id.startsWith('stride-')
    const device = devices[os]
    const factor = os === 'chromium' && stride ? 2 : 1
    const [width, height] = device.pixels.map((n) => n * factor)
    const source = archive[key]
    let bytes
    if (os === 'wechat' || os === 'douyin') {
      assert.ok(source?.startsWith('data:image/png;base64,'), 'Missing simulator screenshot ' + key)
      uses.add(key)
      bytes = Buffer.from(source.slice(22), 'base64')
    } else bytes = readFileSync(join(from, 'screens', key + '.png'))
    assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a', key)
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height], key)
    const sha256 = hash(bytes)
    assert.ok(!photos.has(sha256), 'Duplicate screenshot ' + key)
    photos.add(sha256)
    screens[key] = 'data:image/png;base64,' + bytes.toString('base64')
    frames[key] = { os, id, scale: device.scale * factor, top: device.top, width, height, sha256 }
    return key
  }
  for (const [id, [title, note]] of Object.entries(cases)) {
    const [app, state] = id.split('-')
    const all = app !== 'palette' && state !== 'bottom'
    const keys = (all ? Object.keys(devices) : ['wechat', 'douyin']).map((os) => {
      const key =
        os === 'wechat' || os === 'douyin'
          ? os + '/' + id
          : app === 'stride'
            ? 'stride/' + os + '-' + state
            : state === 'first'
              ? os
              : os + '-' + state
      return add(os, id, key)
    })
    states[id] = { title, note, keys }
  }
  for (const key of before) add(...key.split('/'), key)
  for (const os of ['ios', 'android']) add(os, 'before-bars', 'before/' + os + '-dark')
  assert.deepEqual([...uses].sort(), Object.keys(archive).sort())
  return { states, frames, devices, screens }
}

// Validation is also used by the dependency-free report builder. A replaced
// photo must never silently inherit the previous photo's measurements.
export function verifyHostMeasurements(frames, results) {
  assert.deepEqual(Object.keys(results).sort(), Object.keys(frames).sort())
  const mini = []
  const all = []
  for (const [key, frame] of Object.entries(frames)) {
    const { id, os, sha256 } = frame
    const { rectangles, ink, observations: m } = results[key]
    assert.equal(results[key].sha256, sha256, 'Measure again after changing ' + key)
    if (os === 'ios' || os === 'android') {
      assert.ok(
        m.status.fill > 0.8 && m.status.contrast > 30 * frame.scale ** 2,
        key + ' status background or clock',
      )
      if (!['studio-edit', 'stride-filter'].includes(id)) {
        assert.ok(m.navigation.fill > 0.85, key + ' navigation background')
        if (os === 'android')
          assert.ok(m.navigation.contrast > 80 * frame.scale ** 2, key + ' gesture indicator contrast')
      }
    }
    if (id.startsWith('before-')) continue
    const rs = Object.values(rectangles)
    const text = Object.values(ink)
    const counts = {
      'studio-edit': [0, 1],
      'studio-wrap': [0, 3],
      'studio-bottom': [0, 0],
      'studio-list': [1, 1],
      'studio-scroll': [0, 0],
      'palette-home': [5, 3],
      'palette-detail': [1, 2],
    }
    assert.deepEqual(
      [rs.length, text.length],
      counts[id] ?? (id.startsWith('stride-') ? [11, 4] : [6, 7]),
      key,
    )
    for (const [name, r] of Object.entries(rectangles)) {
      assert.equal(r.offsets.length, 4)
      assert.equal(r.edge, Math.max(...r.offsets.map(Math.abs)))
      assert.ok(
        r.edge <= 1.01 && r.channel >= 0 && r.channel <= (os === 'wechat' ? 3 : 2),
        key + ' ' + name + ' geometry or color',
      )
    }
    for (const [name, item] of Object.entries(ink)) {
      assert.ok(
        item.offset >= 0 && item.offset <= 2.01 && item.coverage > 0.6 && item.coverage < 1.4,
        key + ' ' + name + ' ink',
      )
      assert.ok(
        item.area > 10 && item.bounds.length === 4 && item.bounds.every(Number.isFinite),
        key + ' ' + name,
      )
    }
    if (id === 'studio-scroll' || id === 'studio-list') {
      assert.ok(
        m.rows >= 9 && m.pitch.length === m.rows - 1 && m.pitch.every((h) => Math.abs(h - 52) <= 1.01),
        key + ' row spacing',
      )
      if (id === 'studio-list') assert.ok(Math.abs(m.firstTop - 148) <= 1.01, key + ' first row')
    }
    if (os === 'douyin' || os === 'wechat') {
      if (id === 'studio-dark' || id === 'palette-detail')
        assert.equal(m.bottomGap, 0, key + ' unexpected bottom strip')
      if (id === 'studio-bottom')
        assert.ok(m.footerClearance >= 54 && m.footerClearance < 68, key + ' inaccessible footer')
      if (id === 'palette-detail')
        assert.ok(m.lastButtonClearance >= 54 && m.lastButtonClearance < 68, key + ' last button')
      mini.push(results[key])
    }
    all.push(results[key])
  }
  assert.ok(results['wechat/before-wrap'].observations.footerClearance < 15)
  for (const key of ['douyin/before-dark', 'douyin/before-detail'])
    assert.ok(results[key].observations.bottomGap > 0)
  function summarize(entries) {
    const rect = entries.flatMap((v) => Object.values(v.rectangles))
    const text = entries.flatMap((v) => Object.values(v.ink))
    return {
      count: entries.length,
      rectangles: rect.length,
      ink: text.length,
      maxEdge: Math.max(...rect.map((v) => v.edge)),
      maxChannel: Math.max(...rect.map((v) => v.channel)),
      maxInk: Math.max(...text.map((v) => v.offset)),
    }
  }
  return { all: summarize(all), mini: summarize(mini) }
}

// These supplemental samples include the native window title bar. The narrow
// host uses a test-only initial size. Do not add it to the mobile sample counts.
export function loadDesktop(from, screens = {}) {
  const frames = {}
  const photos = new Set()
  for (const [state, w, h] of [
    ['zh', 390, 719],
    ['first', 390, 719],
    ['dark', 390, 719],
    ['675', 675, 760],
    ['960', 960, 760],
  ]) {
    const key = 'desktop/studio-' + state
    const bytes = readFileSync(join(from, 'screens', key + '.jpg'))
    assert.equal(bytes.readUInt16BE(0), 0xffd8, key)
    assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9, key)
    const sha256 = hash(bytes)
    assert.ok(!photos.has(sha256), key)
    photos.add(sha256)
    frames[key] = {
      os: 'macos',
      id: 'studio-' + (w === 390 ? state : 'zh'),
      scale: 2,
      top: 64,
      width: 2 * w,
      height: 2 * h + 64,
      sha256,
    }
    screens[key] = 'data:image/jpeg;base64,' + bytes.toString('base64')
  }
  return { frames, screens }
}

// Compare in layout units, after removing only host chrome. Both members
// must have the same layout width for residual offsets to be comparable.
function compareWidth(key, a, b) {
  const distance = (x, y) => Math.max(...x.map((v, i) => Math.abs(v - y[i])))
  function peak(items, other, prop, count) {
    assert.equal(Object.keys(items).length, count, key)
    assert.deepEqual(Object.keys(items).sort(), Object.keys(other).sort(), key)
    const pairs = Object.entries(items).map(([name, item]) => distance(item[prop], other[name][prop]))
    return Number(Math.max(...pairs).toFixed(3))
  }
  const edge = peak(a.rectangles, b.rectangles, 'offsets', 6)
  const ink = peak(a.ink, b.ink, 'bounds', 7)
  assert.ok(edge <= 1.01 && ink <= 2.01, key + ' same-width comparison ' + [edge, ink])
  return { edge, ink }
}
export function verifyDesktop(frames, results, mobile) {
  assert.deepEqual(Object.keys(results).sort(), Object.keys(frames).sort())
  const stats = {}
  for (const [key, frame] of Object.entries(frames)) {
    const { sha256, rectangles, ink } = results[key]
    const rs = Object.values(rectangles)
    assert.equal(sha256, frame.sha256, key + ' changed since measurement')
    assert.equal(rs.length, 6)
    const narrow = frame.width === 780
    assert.equal(Object.keys(ink).length, frame.width === 1920 ? 0 : 7)
    const edge = Math.max(...rs.map((v) => v.edge))
    const channel = Math.max(...rs.map((v) => v.channel))
    for (const r of rs) {
      assert.equal(r.offsets.length, 4)
      assert.equal(r.edge, Math.max(...r.offsets.map(Math.abs)))
      assert.ok(r.channel >= 0)
    }
    assert.ok(edge <= 1.01 && channel <= 3, key + ' geometry or fill')
    stats[key] = { edge, channel }
    if (!narrow) continue
    const wx = mobile['wechat/' + frame.id]
    const { edge: wxEdge, ink: wxInk } = compareWidth(key, results[key], wx)
    for (const v of Object.values(ink))
      assert.ok(v.offset <= 2.01 && v.coverage > 0.6 && v.coverage < 1.4, key + ' browser comparison')
    Object.assign(stats[key], { wxEdge, wxInk })
  }
  return stats
}

// Additional photos at the same physical-screen preset as the other hosts.
// The IDE window is Retina at 2x. Its simulator zoom is independent of DPR.
export function loadWidths(from, screens) {
  const frames = {}
  for (const [model, logicalWidth, logicalHeight, zoom, width, height, top, peer] of [
    ['iPhone 16', 393, 852, 94, 738, 1602, 185, 'douyin/studio-zh'],
    ['iPhone 17', 402, 874, 91, 732, 1591, 179, 'ios-zh'],
  ]) {
    const key = 'widths/wechat-' + logicalWidth
    const bytes = readFileSync(join(from, 'screens', key + '.png'))
    assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a', key)
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height], key)
    const scale = zoom / 50
    assert.ok(
      Math.abs(width - logicalWidth * scale) < 1 && Math.abs(height - logicalHeight * scale) < 1,
      key,
    )
    screens[key] = 'data:image/png;base64,' + bytes.toString('base64')
    frames[key] = {
      id: 'studio-zh',
      os: 'wechat',
      model,
      logicalWidth,
      logicalHeight,
      zoom,
      width,
      height,
      top,
      scale,
      peer,
      sha256: hash(bytes),
    }
  }
  return frames
}

export function verifyWidths(widths, measurements, frames, mobile) {
  const stats = {}
  assert.deepEqual(Object.keys(widths).sort(), Object.keys(measurements).sort())
  for (const [key, frame] of Object.entries(widths)) {
    const { sha256, rectangles, ink } = measurements[key]
    assert.equal(sha256, frame.sha256, key)
    const peer = frames[frame.peer]
    assert.equal(frame.id, peer.id)
    assert.equal(frame.logicalWidth, peer.width / peer.scale)
    assert.equal(frame.logicalHeight, peer.height / peer.scale)
    assert.equal(mobile[frame.peer].sha256, peer.sha256)
    for (const [name, r] of Object.entries(rectangles)) {
      assert.equal(r.offsets.length, 4, key)
      assert.equal(r.edge, Math.max(...r.offsets.map(Math.abs)))
      assert.ok(
        r.edge <= 1.01 && r.channel >= 0 && r.channel <= 3,
        key + ' ' + name + ' geometry or color',
      )
    }
    for (const [name, item] of Object.entries(ink)) {
      const ratio = item.area / mobile[frame.peer].ink[name].area
      assert.ok(
        item.bounds.length === 4 && item.bounds.every(Number.isFinite) && ratio > 0.6 && ratio < 1.4,
        key + ' ' + name + ' ink',
      )
    }
    stats[key] = compareWidth(key, measurements[key], mobile[frame.peer])
  }
  return stats
}
