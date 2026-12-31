// Integration audit of the default Studio project, after building every target
// on a Mac. The standalone app template need not ship the Studio fonts or assets.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { miniPrograms } from '@sinex/cli'

const dist = resolve('examples/studio/dist')
const file = (target, name) => readFileSync(join(dist, target, name))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const info = (bytes) => ({ bytes: bytes.length, sha256: digest(bytes) })
const expect = (bytes, label) => assert.ok(bytes.length > 0, 'Missing content: ' + label)
const command = (bin, ...args) => execFileSync(bin, args, { maxBuffer: 64 * 1024 * 1024 })
const app = file('macos', 'app.js')
const report = { app: info(app), native: {}, mini: {}, web: {}, snapshots: [] }
const preset = readFileSync('packages/cli/templates/fonts/SinexSC.ttf')
const artwork = readFileSync('examples/studio/assets/mark.png')
const licenses = ['Manrope-OFL.txt', 'fallback-license.txt', 'NotoEmoji-OFL.txt']
const payload = (get, target) => {
  for (const name of licenses) expect(get(name), target + ' ' + name)
  assert.equal(get('sinex.id').toString(), 'dev.sinex.studio', target)
  assert.equal(digest(get('sinex-assets/mark.png')), digest(artwork), target)
  assert.equal(digest(get('app.js')), report.app.sha256, target + ' uses a different bundle')
}
for (const target of ['android', 'ios', 'windows', 'linux', 'macos']) {
  assert.equal(digest(file(target, 'app.js')), report.app.sha256, target + ' staging')
}
const binaries = [
  [
    'macos',
    'Sinex Studio.app/Contents/MacOS/Sinex',
    'Sinex Studio.app/Contents/Resources',
    /Mach-O .*arm64/,
  ],
  ['ios', 'App.app/App', 'App.app', /Mach-O .*arm64/],
  ['ios', 'App-device.app/App', 'App-device.app', /Mach-O .*arm64/],
  ['linux', 'sinex-host', '.', /ELF 64-bit.*x86-64/],
  ['windows', 'sinex-host.exe', '.', /PE32\+.*x86-64/],
]
for (const [target, name, dir, arch] of binaries) {
  const location = join(dist, target, name)
  const binary = readFileSync(location)
  assert.match(command('file', '-b', location).toString(), arch)
  if (target === 'macos' || target === 'ios') {
    assert.doesNotMatch(command('otool', '-L', location).toString(), /WebKit|Electron/)
  }
  if (target === 'macos')
    command('codesign', '--verify', '--deep', '--strict', join(dist, target, 'Sinex Studio.app'))
  payload((path) => file(target, join(dir, path)), target)
  if (target === 'ios') {
    assert.ok(binary.includes(preset), name + ' missing read-only CJK font')
    assert.ok(!existsSync(join(dist, target, dir, 'fallback.ttf')), 'duplicate font')
  } else assert.equal(digest(file(target, join(dir, 'fallback.ttf'))), digest(preset))
  report.native[target + '/' + name] = info(binary)
}
const sdk =
  process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), 'Library/Android/sdk')
const aapt = join(sdk, 'build-tools', '36.0.0', 'aapt')
for (const name of ['Sinex-debug.apk', 'Sinex-release-unsigned.apk']) {
  const apk = join(dist, 'android', name)
  const members = command('unzip', '-Z1', apk).toString().trim().split('\n')
  assert.ok(!members.includes('assets/fallback.ttf'))
  const so = command('unzip', '-p', apk, 'lib/arm64-v8a/libsinex.so')
  assert.ok(so.includes(preset), 'Missing Android read-only CJK font')
  payload((path) => command('unzip', '-p', apk, 'assets/' + path), name)
  const manifest = command(aapt, 'dump', 'badging', apk).toString()
  assert.match(manifest, /package: name='dev\.sinex\.studio'/)
  assert.match(manifest, /native-code: 'arm64-v8a'/)
  assert.doesNotMatch(manifest, /android\.permission\.INTERNET/)
  const archive = info(readFileSync(apk))
  // The Studio fixture ships one .so, a JS bundle, a small icon and a thin
  // platform shell. Detect unreferenced megabytes after incremental repacking.
  assert.ok(
    archive.bytes < so.length + app.length + 512 * 1024,
    name + ' contains excess packaging overhead',
  )
  report.native['android/' + name] = archive
}
for (const { name, markup, stylesheet } of miniPrograms) {
  const app = JSON.parse(file(name, 'app.json').toString())
  assert.deepEqual(app.pages, ['pages/home/index'])
  const base = app.pages[0] + '.'
  for (const path of [
    'app.js',
    base + 'json',
    base + markup,
    base + stylesheet,
    ...licenses.slice(0, 2),
  ])
    expect(file(name, path), name + '/' + path)
  assert.equal(digest(file(name, 'sinex-assets/mark.png')), digest(artwork))
  const dir = join(dist, name)
  const bytes = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .reduce((n, f) => n + readFileSync(join(f.parentPath, f.name)).length, 0)
  report.mini[name] = { script: info(file(name, base + 'js')), uncompressedBytes: bytes }
  const pages = join('..', '..', 'mini-pages', 'dist', name)
  const routes = JSON.parse(file(pages, 'app.json').toString()).pages
  assert.deepEqual(routes, ['pages/home/index', 'pages/color/index'])
  const shared = file(pages, 'sinex-pages.js')
  assert.equal(
    shared.includes('setClipboardData'),
    name !== 'alipay',
    'platform-only module leaked into ' + name,
  )
  assert.equal(
    /\.setClipboard\b/.test(shared.toString()),
    name === 'alipay',
    name + ' clipboard variant',
  )
  assert.match(file(pages, 'app.' + stylesheet).toString(), /@font-face/)
  for (const route of routes) {
    assert.ok(file(pages, route + '.js').length < 150)
    assert.doesNotMatch(file(pages, route + '.' + stylesheet).toString(), /@font-face/)
    expect(file(pages, route + '.' + markup), route)
  }
  report.mini[name].paletteShared = info(shared)
  const probe = join('_probe', name)
  assert.deepEqual(JSON.parse(file(probe, 'app.json').toString()).pages, app.pages)
  for (const ext of [markup, stylesheet, 'json']) expect(file(probe, base + ext), probe)
  const sample = file(probe, base + 'js')
  assert.ok(sample.includes('SINEX_PROBE '))
  assert.ok(!file(name, base + 'js').includes('SINEX_PROBE '))
  report.mini[name].deviceProbe = info(sample)
}
for (const path of [
  'app.html',
  'canvas.html',
  'index.html',
  'sw.js',
  'manifest.webmanifest',
  'sinex-fallback.woff2',
  'sinex-fonts.css',
]) {
  report.web[path] = info(file('web', path))
}
report.panel = info(file('panel', 'panel.js'))
assert.equal(digest(file('panel', 'sinex-assets/mark.png')), digest(artwork))
for (const width of [390, 960]) {
  const json = JSON.parse(file('snapshot', width + '.json').toString())
  assert.equal(json.width, width)
  assert.match(file('snapshot', width + '.svg').toString(), /<svg/)
  report.snapshots.push(width)
}
// A second, independently authored app exercises the opt-in React Native
// facade and the actual Shopify Restyle runtime with no CJK font preset.
const stride = resolve('examples/restyle/dist')
const strideApp = readFileSync(join(stride, 'macos/app.js'), 'utf8')
const bundles = {}
const checkStride = (os, read) => {
  const js = read('app.js')
  assert.equal(digest(js), digest(readFileSync(join(stride, os, 'app.js'))))
  // Restyle loads the complete peer namespace via CommonJS, including the
  // Platform.OS constant. Only that one literal may differ in this fixture.
  const actual = js.toString().replace(JSON.stringify(os), '"macos"')
  assert.equal(digest(actual), digest(strideApp), os + ' has unexpected platform-specific code')
  bundles[os] = info(js)
  assert.equal(read('sinex.id').toString(), 'dev.sinex.stride')
  for (const name of ['Manrope-OFL.txt', 'NotoEmoji-OFL.txt']) expect(read(name), name)
}
const strideMac = join(stride, 'macos/Stride.app')
command('codesign', '--verify', '--deep', '--strict', strideMac)
for (const [base, executable] of [
  ['macos/Stride.app/Contents/Resources', 'macos/Stride.app/Contents/MacOS/Sinex'],
  ['ios/App.app', 'ios/App.app/App'],
]) {
  checkStride(base.split('/')[0], (path) => readFileSync(join(stride, base, path)))
  assert.doesNotMatch(command('otool', '-L', join(stride, executable)).toString(), /WebKit|Electron/)
}
const strideAPK = join(stride, 'android/Sinex-debug.apk')
assert.match(
  command(aapt, 'dump', 'badging', strideAPK).toString(),
  /package: name='dev\.sinex\.stride'/,
)
checkStride('android', (path) => command('unzip', '-p', strideAPK, 'assets/' + path))
report.stride = {
  bundles,
  android: info(readFileSync(strideAPK)),
  web: info(readFileSync(join(stride, 'web/index.html'))),
}
for (const { name, markup, stylesheet } of miniPrograms) {
  const base = join(stride, name, 'pages/home/index.')
  for (const suffix of [markup, stylesheet, 'js', 'json']) expect(readFileSync(base + suffix), name)
  report.mini[name].stride = info(readFileSync(base + 'js'))
}
mkdirSync('test-results', { recursive: true })
writeFileSync('test-results/artifacts.json', JSON.stringify(report, null, 2) + '\n')
console.log(
  'Verified 5 native targets, 15 mini-program packages, 5 probes, web assets and two plugins.',
)
console.log('Shared native Studio bundle', report.app)
