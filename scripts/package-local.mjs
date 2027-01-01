// Local hand-off on a Unix development machine. Nothing is published or signed here.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { miniPrograms } from '@sinex/cli'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'dist')
const temp = mkdtempSync(join(tmpdir(), 'sinex-export-'))
const apps = process.argv.includes('--apps')
const files = []
const excluded = new Set([
  '.git',
  '.sinex',
  '.DS_Store',
  'node_modules',
  'target',
  'dist',
  'test-results',
  'playwright-report',
  '.npmrc',
  'local.properties',
  'project.private.config.json',
])
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })
const node = (...args) => run(process.execPath, args)

function source(relative) {
  const path = join(root, relative)
  const stat = lstatSync(path)
  assert.ok(!stat.isSymbolicLink(), 'Unexpected source link: ' + relative)
  if (stat.isDirectory()) {
    for (const name of readdirSync(path).sort()) {
      if (excluded.has(name) || name.startsWith('.env') || /\.(log|tsbuildinfo|tgz)$/.test(name))
        continue
      assert.ok(
        !/\.(pem|p12|mobileprovision|jks|keystore|key)$/.test(name),
        'Review ' + relative + '/' + name,
      )
      source(join(relative, name))
    }
  } else if (stat.isFile()) {
    const to = join(temp, 'sinex', relative)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(path, to)
  }
}
function pack(name, base, ...entries) {
  const file = 'sinex-' + name + '.zip'
  const path = join(temp, file)
  run(
    'zip',
    ['-q', '-X', '-r', path, ...entries, '-x', '*/.DS_Store', '*/project.private.config.json'],
    base,
  )
  run('unzip', ['-tqq', path])
  const members = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')
  assert.ok(
    members.length &&
      !members.some(
        (m) =>
          m.startsWith('/') ||
          /(^|\/)(\.\.|node_modules|\.git|\.sinex|target|\.env[^/]*)(\/|$)/.test(m),
      ),
  )
  files.push(file)
  console.log(file, members.length, 'entries')
}

try {
  if (apps) node('scripts/check-artifacts.mjs')
  node('scripts/report/build.mjs')
  for (const path of [
    '.github',
    '.gitignore',
    '.prettierrc.json',
    '.prettierignore',
    'README.md',
    'LICENSE',
    'docs',
    'examples',
    'packages',
    'scripts',
    'tests',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'rust-toolchain.toml',
    'tsconfig.base.json',
    'playwright.config.ts',
  ])
    source(path)
  pack('source', temp, 'sinex')
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const workspace = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
  const sdk = 'sinex-sdk-' + workspace.version + '-' + revision.slice(0, 12)
  const kit = join(temp, sdk)
  mkdirSync(kit)
  for (const project of ['starter', 'restyle']) {
    const name = 'sinex-' + project
    const starter = join(temp, name)
    const compat = project === 'restyle'
    node('packages/cli/bin.mjs', 'create', starter, '--local', ...(compat ? ['--react-native'] : []))
    if (compat) {
      const example = join(root, 'examples/restyle')
      const pkgFile = join(starter, 'package.json')
      const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
      pkg.dependencies['@shopify/restyle'] = JSON.parse(
        readFileSync(join(example, 'package.json'), 'utf8'),
      ).dependencies['@shopify/restyle']
      writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
      for (const file of ['App.tsx', 'main.tsx', 'env.d.ts', 'README.zh.md'])
        rmSync(join(starter, file))
      mkdirSync(join(starter, 'src'))
      for (const file of [
        'src/App.tsx',
        'src/main.tsx',
        'src/env.d.ts',
        'src/training.ts',
        'README.md',
        'index.html',
        'sinex.config.ts',
      ])
        copyFileSync(join(example, file), join(starter, file))
      const tsconfig = join(starter, 'tsconfig.json')
      const ts = JSON.parse(readFileSync(tsconfig, 'utf8'))
      ts.include = ['src', 'sinex.config.ts']
      writeFileSync(tsconfig, JSON.stringify(ts, null, 2) + '\n')
    }
    const npm = process.env.npm_execpath
    assert.ok(npm, 'Run npm run package:local')
    run(
      process.execPath,
      [
        npm,
        'install',
        '--package-lock-only',
        '--ignore-scripts',
        '--no-fund',
        '--no-audit',
        '--prefer-offline',
      ],
      starter,
    )
    const lock = JSON.parse(readFileSync(join(starter, 'package-lock.json'), 'utf8'))
    for (const name of ['sinex', '@sinex/cli']) {
      const pkg = lock.packages['node_modules/' + name]
      assert.match(pkg.resolved, /^file:vendor\/[a-z\d.-]+\.tgz$/)
      assert.ok(pkg.integrity)
      if (!compat) {
        const file = pkg.resolved.slice('file:vendor/'.length)
        copyFileSync(join(starter, 'vendor', file), join(kit, file))
      }
    }
    if (!compat) {
      const packages = ['sinex', '@sinex/cli'].map((name) => {
        const { version, resolved, integrity } = lock.packages['node_modules/' + name]
        return { name, version, file: resolved.slice('file:vendor/'.length), integrity }
      })
      const dependencies = Object.entries(workspace.packages)
        .filter(([path]) => path.startsWith('node_modules/'))
        .map(([path, { version, license, integrity }]) => ({ path, version, license, integrity }))
      const manifest = { revision, packages, dependencies }
      writeFileSync(join(kit, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
      copyFileSync(join(root, 'LICENSE'), join(kit, 'LICENSE'))
      copyFileSync(join(root, 'rust-toolchain.toml'), join(kit, 'rust-toolchain.toml'))
      copyFileSync(join(root, 'packages/cli/native/Cargo.lock'), join(kit, 'Cargo.lock'))
      pack(sdk.slice(6), temp, sdk)
    }
    const peer = lock.packages['node_modules/react-native']
    if (compat) {
      assert.equal(peer.resolved, 'vendor/react-native')
      assert.equal(peer.link, true)
      assert.ok(lock.packages['node_modules/@shopify/restyle'].integrity)
    } else assert.equal(peer, undefined)
    pack(project, temp, name)
  }
  if (apps) {
    const example = join(root, 'examples')
    const dist = join(example, 'studio/dist')
    pack(
      'mini-programs',
      example,
      ...['studio', 'mini-pages', 'restyle'].flatMap((app) =>
        miniPrograms.map((p) => app + '/dist/' + p.name),
      ),
      ...miniPrograms.map((p) => 'studio/dist/_probe/' + p.name),
    )
    pack(
      'stride',
      example,
      'restyle/dist/macos/Stride.app',
      'restyle/dist/ios/App.app',
      'restyle/dist/android/Sinex-debug.apk',
      'restyle/dist/web',
    )
    pack('studio-macos', join(dist, 'macos'), 'Sinex Studio.app')
    pack('studio-ios-simulator', join(dist, 'ios'), 'App.app')
    for (const target of ['web', 'linux', 'windows']) pack('studio-' + target, dist, target)
    const debug = 'sinex-studio-android-arm64.apk'
    copyFileSync(join(dist, 'android/Sinex-debug.apk'), join(temp, debug))
    files.push(debug)
  }
  for (const file of files) copyFileSync(join(temp, file), join(out, file))
  files.push('sinex-report.html', 'sinex-screens.html', 'sinex-peers.html')
  if (process.argv.includes('--bench')) {
    const kit = 'sinex-bench-arm64.zip'
    run('unzip', ['-tqq', join(out, kit)])
    files.push(kit)
  }
  const checksums = files.sort().map((file) => {
    const digest = createHash('sha256')
      .update(readFileSync(resolve(out, file)))
      .digest('hex')
    return digest + '  ' + file + '\n'
  })
  writeFileSync(join(out, 'SHA256SUMS'), checksums.join(''))
  console.log('Verified', files.length, 'local files in', out)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
