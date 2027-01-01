import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('..', import.meta.url))
const temporary = await mkdtemp(join(tmpdir(), 'sinex-test-'))
const app = join(temporary, 'My Project')
const compat = process.argv.includes('--react-native')
function run(cwd, ...args) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Failed: ' + args.join(' '))
}
const npm = (...args) => run(app, process.env.npm_execpath, ...args)
try {
  run(root, join(root, 'node_modules/typescript/bin/tsc'), '-b', 'packages/sinex', 'packages/cli')
  run(root, 'packages/cli/bin.mjs', 'create', app, '--local', ...(compat ? ['--react-native'] : []))
  const pkg = JSON.parse(await readFile(join(app, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'my-project')
  assert.match(pkg.dependencies.sinex, /^file:vendor\//)
  assert.equal(pkg.dependencies['react-native'], compat ? 'file:vendor/react-native' : undefined)
  npm('install', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline')
  const license = await readFile(join(root, 'LICENSE'), 'utf8')
  for (const dir of [app, join(app, 'node_modules/sinex'), join(app, 'node_modules/@sinex/cli')]) {
    assert.equal(await readFile(join(dir, 'LICENSE'), 'utf8'), license, dir)
    assert.equal(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).license, 'MIT', dir)
  }
  run(app, join(app, 'node_modules/typescript/bin/tsc'), '--noEmit', '--skipLibCheck', 'false')
  npm('run', 'build')
  npm('run', 'sinex', '--', 'build', 'wechat')
  npm('run', 'sinex', '--', 'verify', 'wechat')
  npm('run', 'sinex', '--', 'probe', 'wechat')
  npm('run', 'sinex', '--', 'sync', 'android')
  const cli = 'node_modules/@sinex/cli/'
  for (const path of [
    '.gitignore',
    'dist/web/index.html',
    'dist/wechat/pages/home/index.wxml',
    'dist/_probe/wechat/pages/home/index.js',
    'dist/android/app.js',
    ...[
      'Cargo.lock',
      'build.rs',
      'Cargo.toml',
      'src/worker.rs',
      'src/bootstrap.js',
      'src/gpu.rs',
      'src/text/shape.rs',
      'src/text/atlas.rs',
      'src/sx01.hex',
      'src/field.hex',
      'src/editor.rs',
      'src/mobile_fields.rs',
      'src/field_peers.rs',
      'src/http.rs',
      'src/gpu/batch.rs',
      'src/gpu/stream.rs',
      'src/gpu/sinex.wgsl',
    ].map((path) => cli + 'native/' + path),
    cli + 'templates/app/gitignore',
    cli + 'templates/react-native/index.d.ts',
    cli + 'templates/react-native/index.js',
    cli + 'templates/react-native/package.json',
    cli + 'templates/react-native-app.tsx',
    cli + 'dist/variants.js',
    cli + 'dist/verify.js',
    cli + 'templates/verify-mini.ts',
    cli + 'templates/device-probe.tsx',
    cli + 'templates/abort.js',
    cli + 'templates/url.js',
    cli + 'templates/android/src/main/AndroidManifest.xml',
    cli + 'templates/fonts/SinexSC.ttf',
    cli + 'templates/fonts/SinexSC.woff2',
    cli + 'templates/fonts/Manrope-OFL.txt',
    cli + 'templates/fonts/NotoEmoji-OFL.txt',
    cli + 'templates/fonts/NotoSansSC-OFL.txt',
    cli + 'templates/ios-fields.m',
    cli + 'templates/android/src/main/java/dev/sinex/EditorLayer.java',
    'node_modules/sinex/dist/renderer.d.ts',
    'node_modules/sinex/dist/testing.d.ts',
    'node_modules/sinex/dist/mini-testing.d.ts',
    'node_modules/sinex/dist/canvas.d.ts',
    'node_modules/sinex/dist/react-native.d.ts',
    'node_modules/sinex/dist/portable/indexed-layout.js',
    cli + 'native/src/gpu/painter.rs',
    'node_modules/sinex/dist/portable/metrics.js',
    'node_modules/sinex/dist/portable/row-layout.js',
    'node_modules/sinex/Manrope-OFL.txt',
  ]) {
    assert.ok((await stat(join(app, path))).isFile(), path)
  }
  if (process.argv.includes('--native')) {
    const target = { darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform
    process.env.SINEX_CARGO_TARGET_DIR = resolve(root, 'packages/cli/native/target')
    npm('run', 'sinex', '--', 'build', target)
    const dir = join(app, 'dist', target)
    const host = join(
      dir,
      target === 'macos'
        ? 'My App.app/Contents/MacOS/Sinex'
        : target === 'windows'
          ? 'sinex-host.exe'
          : 'sinex-host',
    )
    const probe = spawnSync(host, ['--probe', join(dir, 'app.js'), 'Add one', '100'], {
      cwd: app,
      encoding: 'utf8',
      timeout: 30000,
    })
    if (probe.error) throw probe.error
    assert.equal(probe.status, 0, probe.stderr)
    assert.match(probe.stdout, /presses=100 .*changed=100\b/)
    console.log(probe.stdout.trim())
  }
  console.log('Packed CLI and SDK verified outside the monorepo.')
} finally {
  await rm(temporary, { recursive: true, force: true })
}
