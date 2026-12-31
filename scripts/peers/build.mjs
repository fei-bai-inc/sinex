// Build outside the workspace packages so peer toolchains never enter Sinex's
// dependency tree. Run from the repository root on macOS or Linux.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { names } from './stats.mjs'

const work = resolve('test-results/peers')
const input = resolve('tests/peers')
const grid = process.argv.includes('--touch')
const variant = grid ? ['--touch'] : []
const suffix = grid ? '-touch' : ''
const env = { ...process.env, CI: 'true', FLUTTER_SUPPRESS_ANALYTICS: 'true' }
env.SINEX_CARGO_TARGET_DIR ??= join(work, 'cargo')
function run(cwd, file, ...args) {
  execFileSync(file, args, { cwd, env, stdio: 'inherit' })
}
function peerFolder(target, from, files) {
  const dir = join(work, target)
  mkdirSync(dir, { recursive: true })
  for (const file of files) cpSync(join(input, from, file), join(dir, file), { recursive: true })
  return dir
}
mkdirSync(work, { recursive: true })

const version = JSON.parse(
  execFileSync('flutter', ['--version', '--machine'], { encoding: 'utf8', env }),
)
assert.equal(version.frameworkVersion, '3.50.4')
assert.equal(version.engineRevision, '9cd60c2018612c4602571f959abc20236181c996')
const fl = peerFolder('flutter-app', 'flutter', ['lib', 'pubspec.yaml', 'pubspec.lock'])
mkdirSync(join(fl, 'fonts'), { recursive: true })
for (const weight of ['400Regular', '700Bold']) {
  const file = 'Manrope_' + weight + '.ttf'
  cpSync(join('node_modules/@expo-google-fonts/manrope', weight, file), join(fl, 'fonts', file))
}
run(fl, 'flutter', 'precache', '--android')
run(fl, 'flutter', 'pub', 'get', '--enforce-lockfile')
run(
  fl,
  'flutter',
  'assemble',
  '--output=release' + suffix,
  '-dTargetPlatform=android-arm64',
  '-dAndroidArchs=android-arm64',
  '-dBuildMode=release',
  '-dTargetFile=lib/' + (grid ? 'grid' : 'main') + '.dart',
  'android_aot_bundle_release_android-arm64',
)

const rn = peerFolder('rn', 'rn', [
  'package.json',
  'package-lock.json',
  'index.js',
  'grid.js',
  'metro.cjs',
  'babel.config.js',
])
run(rn, 'npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
run(rn, process.execPath, 'metro.cjs', ...variant)
const arch = process.platform === 'darwin' ? 'osx-bin' : 'linux64-bin'
const hermes = join(rn, 'node_modules/hermes-compiler/hermesc', arch, 'hermesc')
const logs = execFileSync(
  hermes,
  ['-O', '-emit-binary', '-out', 'index' + suffix + '.android.bundle', 'release' + suffix + '.js'],
  { cwd: rn, env, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
)
assert.ok(readFileSync(join(rn, 'index' + suffix + '.android.bundle')).length > 100000)
if (logs.length) writeFileSync(join(work, 'hermes.log'), logs)

run(
  process.cwd(),
  process.execPath,
  'scripts/peers/sinex.mjs',
  ...variant,
  ...(grid && process.argv.includes('--immediate') ? ['--immediate'] : []),
)
run(process.cwd(), process.execPath, 'scripts/peers/stage.mjs', ...variant)
const gradle = env.SINEX_GRADLE ?? 'gradle'
run(
  join(work, 'apk' + suffix),
  gradle,
  '--console=plain',
  'assembleRelease',
  ...(grid ? ['-PtouchGrid'] : []),
  ...(env.SINEX_GRADLE_OFFLINE === '1' ? ['--offline'] : []),
)
for (const n of names) {
  const apk = join(work, 'apk' + suffix, n, 'build/outputs/apk/release', n + '-release.apk')
  console.log(apk, readFileSync(apk).length, 'bytes')
  if (n === 'sinex' && grid && process.argv.includes('--immediate')) {
    cpSync(apk, join(work, 'immediate.apk'))
  }
}
