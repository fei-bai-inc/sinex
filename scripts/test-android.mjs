import { execFile, execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { PNG } from 'pngjs'

const serial = process.env.SINEX_ANDROID_EMULATOR
if (!serial || !/^emulator-\d+$/.test(serial))
  throw new Error('Set SINEX_ANDROID_EMULATOR, e.g. emulator-5554')
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args.map(String)], {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30000,
  })
const shell = (...args) => adb('shell', ...args).toString()
const stride = process.argv.includes('--restyle')
const packageName = stride ? 'dev.sinex.stride' : 'dev.sinex.studio'
const dir = stride ? 'test-results/stride' : 'test-results/native'
mkdirSync(dir, { recursive: true })
function restart() {
  shell('am', 'force-stop', packageName)
  assert.match(shell('am', 'start', '-W', '-n', packageName + '/dev.sinex.MainActivity'), /Status: ok/)
}
function capture(name) {
  writeFileSync(dir + '/' + name + '.png', adb('exec-out', 'screencap', '-p'))
}
let nodes = []
function read() {
  const path = '/data/local/tmp/sinex-' + process.pid + '.xml'
  shell('uiautomator', 'dump', path)
  const contents = adb('exec-out', 'cat', path).toString()
  shell('rm', path)
  nodes = Array.from(contents.matchAll(/<node ([^>]+)>/g), (match) =>
    Object.fromEntries(Array.from(match[1].matchAll(/([\w-]+)="([^"]*)"/g), (m) => [m[1], m[2]])),
  ).filter((n) => n.package === packageName)
  return contents
}
const get = (label) => nodes.find((n) => n.text === label || n['content-desc'] === label)
function tap(label) {
  const node = get(label)
  assert.equal(node?.clickable, 'true', 'Control unavailable: ' + label)
  const [x1, y1, x2, y2] = node.bounds.match(/\d+/g).map(Number)
  shell('input', 'tap', Math.floor((x1 + x2) / 2), Math.floor((y1 + y2) / 2))
}
// Reset at zero has no visible React update. A release must still undo the
// native button overlay even though the worker has no new frame to send.
async function checkIdleRelease() {
  assert.ok(get('0') && get('Reset')?.clickable === 'true')
  const [l, t, r, b] = get('Reset').bounds.match(/\d+/g).map(Number)
  const x = String(Math.floor((l + r) / 2)),
    y = String(Math.floor((t + b) / 2))
  function sample() {
    assert.ok(shell('dumpsys window | grep mCurrentFocus').includes(packageName + '/'))
    const image = PNG.sync.read(adb('exec-out', 'screencap', '-p'))
    const area = new PNG({ width: r - l, height: b - t })
    PNG.bitblt(image, area, l, t, r - l, b - t, 0, 0)
    return area.data
  }
  const idle = sample()
  const [held] = await Promise.all([
    delay(350).then(sample),
    promisify(execFile)('adb', ['-s', serial, 'shell', 'input', 'swipe', x, y, x, y, '1500'], {
      timeout: 10000,
    }),
  ])
  await delay(300)
  const released = sample()
  const difference = (buf) => buf.reduce((n, v, i) => n + (Math.abs(v - idle[i]) > 4 ? 1 : 0), 0)
  assert.ok(difference(held) > idle.length / 5, 'Press feedback was not shown')
  assert.equal(difference(released), 0, 'Button stayed pressed without a React change')
  console.log('Android idle Reset button restored after release.')
}

adb('install', '-r', 'examples/' + (stride ? 'restyle' : 'studio') + '/dist/android/Sinex-debug.apk')
restart()
if (stride) {
  read()
  assert.equal(get('Change units')?.class, 'android.widget.Button')
  assert.ok(get('Training log') && get('36.4 km') && get('84 activities'))
  assert.ok(get('12.1 km'))
  capture('android-home')
  tap('Change units')
  read()
  assert.ok(get('22.6 mi') && get('7.5 mi'))
  capture('android-units')
  assert.equal(get('Search runs')?.class, 'android.widget.EditText')
  tap('Search runs')
  read()
  shell('input', 'text', 'tempo')
  read()
  assert.equal(get('Search runs')?.text, 'tempo')
  assert.ok(get('28 activities') && get('Market square'))
  assert.ok(!get('Beacon trail'))
  capture('android-filter')
  restart()
  read()
  assert.ok(get('84 activities'))
  const bounds = nodes
    .find((n) => n.scrollable === 'true')
    .bounds.match(/\d+/g)
    .map(Number)
  const middle = Math.floor(bounds[2] / 2)
  shell('input', 'swipe', middle, Math.floor(bounds[3] * 0.8), middle, Math.floor(bounds[3] * 0.2), 340)
  read()
  assert.ok(!get('Training log'))
  assert.ok(nodes.some((n) => n.text.endsWith(' km')))
  shell('am', 'force-stop', packageName)
  console.log('Android Restyle controls, FlatList, distance units and filter passed.')
} else {
  let original = read()
  if (get('EN')) {
    tap('EN')
    original = read()
  }
  assert.equal(get('Increment')?.class, 'android.widget.Button')
  assert.equal(get('Share a React component')?.checked, 'true')
  assert.equal(get('Switch the theme')?.checked, 'false')
  writeFileSync(dir + '/android.xml', original)
  capture('android')
  await checkIdleRelease()
  tap('Increment')
  tap('Switch the theme')
  read()
  assert.ok(get('1'))
  assert.equal(get('Switch the theme')?.checked, 'true')
  assert.ok(get('2 / 3'))
  tap('Dark')
  read()
  assert.ok(get('Light'))
  capture('android-dark')
  tap('Light')
  tap('Reset')
  tap('Switch the theme')
  read()
  assert.ok(get('0') && get('1 / 3') && get('Dark'))
  assert.equal(get('Switch the theme')?.checked, 'false')
  assert.equal(get('New task')?.class, 'android.widget.EditText')
  assert.equal(get('Add')?.enabled, 'false')
  tap('New task')
  read()
  assert.equal(get('New task')?.focused, 'true')
  shell('input', 'text', 'Entry')
  read()
  assert.equal(get('New task')?.text, 'Entry')
  assert.equal(get('Add')?.enabled, 'true')
  capture('android-edit')
  const task =
    'Entry for the mobile and desktop layout review with different font sizes and accessible controls'
  // Android's shell input command timestamps a whole key sequence at once.
  // Refresh timestamps in small bursts: InputDispatcher drops stale synthetic
  // events on slow software emulators. Keep checking every character at the end.
  for (const chunk of task.slice(5).match(/.{1,18}/g))
    shell('input', 'text', chunk.replaceAll(' ', '%s'))
  read()
  assert.equal(get('New task')?.text, task)
  shell('input', 'keyevent', 'KEYCODE_ENTER')
  read()
  assert.equal(get(task)?.class, 'android.widget.CheckBox')
  assert.ok(get('1 / 4'))
  assert.equal(get('Add')?.enabled, 'false')
  capture('android-wrap')
  tap('中文')
  read()
  assert.ok(get('今日任务'))
  restart()
  read()
  assert.ok(get('今日任务'))
  assert.ok(get('0'))
  capture('android-zh')
  tap('EN')
  read()
  tap('Explore 100,000 rows')
  read()
  assert.ok(get('Record 1'))
  capture('android-list')
  const win = nodes.find((n) => n.scrollable === 'true')
  assert.ok(win)
  const [, , w, h] = win.bounds.match(/\d+/g).map(Number)
  shell(
    'input',
    'swipe',
    Math.floor(w / 2),
    Math.floor(h * 0.8),
    Math.floor(w / 2),
    Math.floor(h * 0.15),
    320,
  )
  read()
  assert.ok(!get('Record 1'))
  assert.ok(nodes.some((n) => /^Record \d+$/.test(n.text)))
  capture('android-scroll')
  console.log('Android native controls, taps, language persistence and virtual scrolling passed.')
}
