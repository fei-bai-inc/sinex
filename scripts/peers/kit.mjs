// Prepare an offline kit for a dedicated test device. Nothing is installed or sent.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { names } from './stats.mjs'
import { compareApks } from './apk-pair.mjs'
import { buildComparison } from './report.mjs'
import { miniPrograms } from '../../packages/cli/dist/index.js'
import { buildPeer } from './mini-build.mjs'
import { replay } from './mini-test.mjs'
import { isList } from './mini-stats.mjs'
import { buildSizePair } from './size-pair.mjs'

const measured = process.argv.includes('--measured')
const work = resolve('test-results/peers')
const temp = mkdtempSync(join(tmpdir(), 'sinex-kit-'))
const name = 'sinex-bench-arm64'
const kit = join(temp, name)
const sha = (data) => createHash('sha256').update(data).digest('hex')
const json = (f) => JSON.parse(readFileSync('docs/results/peers/' + f + '.json'))
function copy(file, path) {
  const target = join(kit, path)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(file, target)
}
function apk(file, path, record) {
  const bytes = readFileSync(file)
  if (measured)
    assert.deepEqual({ bytes: bytes.length, sha256: sha(bytes) }, record, 'Unexpected APK ' + path)
  copy(file, 'apks/' + path)
}
try {
  const touch = json('touch')
  const list = json('android')
  for (const folder of ['scroll', 'touch']) {
    const targets = folder === 'scroll' ? list : touch
    for (const n of names) {
      const base = n + '-release.apk'
      const relative = folder + '/' + base
      const file = measured
        ? join(work, 'verified-apks', relative)
        : join(work, folder === 'scroll' ? 'apk' : 'apk-touch', n, 'build/outputs/apk/release', base)
      apk(file, relative, targets.apks[n])
    }
  }
  const before = 'touch/sinex-immediate.apk'
  apk(
    measured ? join(work, 'verified-apks', before) : join(work, 'immediate.apk'),
    before,
    touch.control?.apks.sinex,
  )
  const proof = compareApks(join(kit, 'apks', before), join(kit, 'apks/touch/sinex-release.apk'))
  if (measured) assert.deepEqual(proof, json('apk-pair'))
  writeFileSync(join(kit, 'apk-pair.json'), JSON.stringify(proof, null, 2) + '\n')
  buildComparison(undefined, kit)
  for (const n of [
    'android',
    'touch',
    'touch-first',
    'confirm/touch',
    'confirm/android',
    'probes/transport',
    ...['wechat', 'douyin'].flatMap((platform) =>
      ['list', 'template'].flatMap((test) =>
        [1, 2].map((batch) => 'probes/' + platform + '-' + test + '-' + batch),
      ),
    ),
    'wechat',
    'douyin',
    ...['pace', 'wx-7', 'wx-8', 'dy-1', 'dy-2'].map((name) => 'probes/' + name),
  ]) {
    const file = 'docs/results/peers/' + n + '.json'
    copy(file, file)
  }
  const pairs = []
  for (const d of miniPrograms) {
    for (const experiment of [undefined, 'rows', 'list', 'template']) {
      const root = join(kit, experiment ?? 'mini')
      const path = await buildPeer(d, { root, experiment })
      const result = replay(path, d)
      assert.equal(result.experiment, experiment)
      assert.equal(result.rounds, 6)
      assert.equal(result.count, isList(experiment) ? 50 : 100)
      assert.equal(result.warmup, isList(experiment) ? 8 : 12)
    }
    pairs.push(await buildSizePair(d, join(kit, 'grid')))
    console.log('Replayed grid, rows, list and row template projects for', d.name)
  }
  if (measured) assert.deepEqual(pairs, json('sizes'))
  writeFileSync(join(kit, 'grid/sizes.json'), JSON.stringify(pairs, null, 2) + '\n')
  for (const file of ['react', 'scheduler', 'react-reconciler', 'pngjs'])
    copy('node_modules/' + file + '/LICENSE', 'licenses/' + file + '.txt')
  copy('node_modules/@expo-google-fonts/manrope/LICENSE_FONT', 'licenses/Manrope-OFL.txt')
  copy(join(work, 'rn/node_modules/react-native/LICENSE'), 'licenses/react-native.txt')
  const flutter =
    process.env.FLUTTER_ROOT ??
    dirname(dirname(execFileSync('which', ['flutter'], { encoding: 'utf8' }).trim()))
  copy(join(flutter, 'LICENSE'), 'licenses/Flutter.txt')
  copy('tests/peers/README.md', 'README.md')
  copy('scripts/peers/verify-kit.mjs', 'verify.mjs')
  if (measured)
    writeFileSync(
      join(kit, 'apk-sources.json'),
      JSON.stringify(
        {
          scroll: list.apks,
          touch: touch.apks,
          immediate: touch.control.apks.sinex,
        },
        null,
        2,
      ) + '\n',
    )
  await build({
    entryPoints: ['android', 'touch', 'summary', 'capture-motion', 'motion'].map(
      (n) => 'scripts/peers/' + n + '.mjs',
    ),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outdir: kit,
    outExtension: { '.js': '.mjs' },
    banner: {
      js: "import {createRequire} from 'node:module'; const require = createRequire(import.meta.url);",
    },
  })
  const files = readdirSync(kit, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(kit.length + 1))
    .sort()
  const entries = files.map((file) => [file, sha(readFileSync(join(kit, file)))])
  writeFileSync(join(kit, 'manifest.json'), JSON.stringify(Object.fromEntries(entries), null, 2) + '\n')
  execFileSync(process.execPath, ['verify.mjs'], { cwd: kit, stdio: 'inherit' })
  execFileSync(process.execPath, ['summary.mjs', '--json'], { cwd: kit })
  const file = name + '.zip'
  execFileSync('zip', ['-X', '-q', '-r', '-1', file, name], { cwd: temp })
  execFileSync('unzip', ['-tqq', file], { cwd: temp })
  mkdirSync('dist', { recursive: true })
  const dest = resolve('dist', file)
  copyFileSync(join(temp, file), dest)
  console.log(dest, sha(readFileSync(dest)))
} finally {
  rmSync(temp, { recursive: true, force: true })
}
