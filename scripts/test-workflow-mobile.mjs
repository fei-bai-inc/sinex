import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { validate } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'

const target = process.argv[2]
const serial = process.env.SINEX_ANDROID_EMULATOR
if (target === 'android') assert.match(serial ?? '', /^emulator-\d+$/)
else if (target === 'ios') assert.match(process.env.SINEX_IOS_SIMULATOR ?? '', /^[0-9a-f-]{36}$/i)
else throw Error('Expected android or ios')
const resident = process.argv.includes('--resident')
const app = resident ? 'resident' : 'workflow'
const work = resolve('test-results', app)
await mkdir(work, { recursive: true })
process.env.SINEX_CARGO_TARGET_DIR ??= resolve('packages/cli/native/target')
const config = validate(
  resident
    ? {
        name: 'Resident',
        id: 'dev.sinex.resident',
        entry: resolve('tests/fixtures/ResidentScreen.jsx'),
        assets: { stamp: resolve('examples/studio/assets/mark.png') },
        fontPreset: 'zh-Hans',
      }
    : {
        name: 'Workflow',
        id: 'dev.sinex.workflow',
        nativeScheme: 'sinexwork',
        entry: resolve('tests/fixtures/Workflow.tsx'),
      },
)
const binary = await portable(work, config, target, false, false)
if (target === 'ios') {
  const simulator = process.env.SINEX_IOS_SIMULATOR
  const installed = execFileSync('xcrun', ['simctl', 'listapps', simulator], { encoding: 'utf8' })
  if (installed.includes(`"${config.id}" =`))
    execFileSync('xcrun', ['simctl', 'uninstall', simulator, config.id])
  execFileSync(process.execPath, ['scripts/test-ios.mjs', '--' + app], { stdio: 'inherit' })
} else {
  const adb = (...args) =>
    execFileSync('adb', ['-s', serial, ...args.map(String)], {
      timeout: 30000,
      maxBuffer: 16 * 1024 ** 2,
    })
  const shell = (...args) => adb('shell', ...args).toString()
  const id = config.id
  const path = '/data/local/tmp/sinex-workflow-' + process.pid + '.xml'
  const launch = (url) => {
    const args = url
      ? ['-a', 'android.intent.action.VIEW', '-d', url, '-p', id]
      : ['-n', id + '/dev.sinex.MainActivity']
    assert.match(shell('am', 'start', '-W', ...args), /Status: ok/)
  }
  function controls() {
    shell('uiautomator', 'dump', path)
    const xml = adb('exec-out', 'cat', path).toString()
    return [...xml.matchAll(/<node ([^>]+)>/g)]
      .map((match) =>
        Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((v) => [v[1], v[2]])),
      )
      .filter((n) => n.package === id)
  }
  function scene(label) {
    const deadline = performance.now() + (resident ? 12000 : 0)
    let nodes = controls()
    const find = (name) => nodes.find((n) => n.text === name || n['content-desc'] === name)
    // A large reorder commits asynchronously. Observe its destination without replaying the tap.
    while (!find(label) && performance.now() < deadline) nodes = controls()
    const texts = nodes.map((n) => n.text || n['content-desc']).filter(Boolean)
    assert.ok(find(label), `Expected ${label}, received ${JSON.stringify(texts)}`)
    console.log('Android', texts)
    return {
      find,
      tap(name) {
        const node = find(name)
        assert.ok(node?.enabled === 'true', name)
        const [l, t, r, b] = node.bounds.match(/\d+/g).map(Number)
        shell('input', 'tap', Math.floor((l + r) / 2), Math.floor((t + b) / 2))
      },
    }
  }
  const back = () => shell('input', 'keyevent', 'KEYCODE_BACK')
  async function reverse() {
    launch()
    scene('工单 0').tap('工单 0')
    shell('input', 'keyevent', 'KEYCODE_MOVE_END')
    shell('input', 'text', '88')
    scene('工单 088')
    if (/mInputShown=true/.test(shell('dumpsys', 'input_method'))) back()
    scene('工单 088').tap('Reverse')
    const flipped = scene('工单 9999')
    assert.equal(flipped.find('工单 0'), undefined)
    await writeFile(join(work, 'android-reversed.png'), adb('exec-out', 'screencap', '-p'))
    flipped.tap('Reverse')
    const field = scene('工单 088').find('工单 0')
    assert.equal(field.text, '工单 088')
    await writeFile(join(work, 'android-edited.png'), adb('exec-out', 'screencap', '-p'))
  }
  async function routes() {
    const link = 'sinexwork://app/order/42'
    launch(link)
    scene('Order 42')
    const launchPid = shell('pidof', id).trim()
    launch(link)
    scene('Order 42')
    launch('sinexwork://app/order/43')
    scene('Order 43')
    assert.equal(shell('pidof', id).trim(), launchPid)
    back()
    scene('Order 42')
    back()
    scene('Orders').tap('Open 42')
    scene('Order 42').tap('Edit')
    scene('Edit order').tap('Draft')
    shell('input', 'text', 'Dispatch')
    scene('Dispatch')
    if (/mInputShown=true/.test(shell('dumpsys', 'input_method'))) back()
    scene('Edit order').tap('Review')
    scene('Review draft').tap('Confirm')
    const modal = scene('Confirm submission')
    assert.equal(modal.find('Review draft'), undefined)
    assert.equal(modal.find('Draft'), undefined)
    back()
    scene('Review draft')
    back()
    scene('Dispatch').tap('Keep draft')
    scene('Draft saved')
    const oldPid = shell('pidof', id).trim()
    shell('am', 'force-stop', id)
    launch()
    const restored = scene('Edit order')
    assert.ok(restored.find('Dispatch'))
    assert.notEqual(shell('pidof', id).trim(), oldPid)
    await writeFile(join(work, 'android-restored.png'), adb('exec-out', 'screencap', '-p'))
    back()
    scene('Order 42')
    back()
    scene('Orders')
    back()
    assert.ok(!shell('dumpsys window | grep mCurrentFocus').includes(id + '/'))
  }
  assert.match(adb('install', '-r', binary).toString(), /Success/)
  try {
    // Only the dedicated fixture on an emulator has its state reset.
    assert.match(shell('pm', 'clear', id), /Success/)
    if (resident) await reverse()
    else await routes()
  } finally {
    shell('rm', '-f', path)
  }
}
