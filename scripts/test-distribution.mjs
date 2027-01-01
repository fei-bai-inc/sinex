// Smoke test only archives produced locally by scripts/package-local.mjs.
// Start without a monorepo resolver, build outputs or linked workspace packages.
import { execFileSync, spawn } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'
const out = resolve('dist')
const temp = mkdtempSync(join(tmpdir(), 'sinex-handoff-'))
const run = (cwd, bin, args) => execFileSync(bin, args, { cwd, stdio: 'inherit' })
const npm = (cwd, ...args) => run(cwd, process.execPath, [process.env.npm_execpath, ...args])
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

async function checkDev(cwd, restyle) {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((done) => socket.close(done))
  const server = spawn(
    process.execPath,
    ['node_modules/@sinex/cli/bin.mjs', 'dev', '--port', String(port)],
    { cwd, stdio: 'inherit' },
  )
  let browser
  try {
    const url = 'http://127.0.0.1:' + port
    for (let i = 0; i < 120; i++) {
      assert.equal(server.exitCode, null, 'Installed CLI failed')
      try {
        if ((await fetch(url)).ok) break
      } catch {}
      await delay(100)
    }
    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', (err) => {
      errors.push(err.message)
      console.error(err.message)
    })
    await page.goto(url)
    await page.getByRole('button', { name: restyle ? 'Change units' : 'Add one' }).click()
    await page.getByText(restyle ? '22.6 mi' : 'Count: 1', { exact: true }).waitFor()
    if (restyle) {
      await page.getByRole('textbox', { name: 'Search runs' }).fill('tempo')
      await page.getByText('28 activities', { exact: true }).waitFor()
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    if (server.exitCode === null) {
      const closed = once(server, 'close')
      server.kill()
      await closed
    }
  }
}

try {
  const files = new Set()
  for (const line of readFileSync(join(out, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
    const matched = line.match(/^([0-9a-f]{64})  (sinex-[a-z0-9.-]+\.(?:zip|html|apk))$/)
    assert.ok(matched, 'Invalid manifest')
    const [, hash, name] = matched
    assert.ok(!files.has(name))
    const path = join(out, name)
    assert.equal(digest(path), hash, name)
    files.add(name)
    if (name.endsWith('.zip')) {
      const entries = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')
      assert.ok(entries.every((e) => !e.startsWith('/') && !e.split('/').includes('..')))
      run(temp, 'unzip', ['-tqq', path])
      run(temp, 'unzip', ['-qn', path])
    }
  }
  for (const name of [
    'sinex-source.zip',
    'sinex-starter.zip',
    'sinex-restyle.zip',
    'sinex-report.html',
    'sinex-screens.html',
    'sinex-peers.html',
  ])
    assert.ok(files.has(name))
  const sdk = [...files].find((file) => file.startsWith('sinex-sdk-') && file.endsWith('.zip'))
  assert.ok(sdk, 'Missing versioned SDK')
  const kit = join(temp, sdk.slice(0, -4))
  const manifest = JSON.parse(readFileSync(join(kit, 'manifest.json'), 'utf8'))
  assert.match(manifest.revision, /^[a-f0-9]{40}$/)
  assert.deepEqual(
    manifest.packages.map((pkg) => pkg.name),
    ['sinex', '@sinex/cli'],
  )
  for (const { file, integrity } of manifest.packages) {
    const archive = join(kit, file)
    const hash = createHash('sha512').update(readFileSync(archive)).digest('base64')
    assert.equal('sha512-' + hash, integrity)
    assert.equal(digest(archive), digest(join(temp, 'sinex-starter/vendor', file)))
  }
  if (files.has('sinex-bench-arm64.zip')) {
    const dir = join(temp, 'sinex-bench-arm64')
    run(dir, process.execPath, ['verify.mjs'])
    assert.equal(digest(join(dir, 'sinex-peers.html')), digest(join(out, 'sinex-peers.html')))
    const samples = Object.keys(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')))
      .filter((file) => file.startsWith('docs/results/peers/') && file.endsWith('.json'))
      .filter((file) => !file.endsWith('/transport.json'))
    for (const host of ['wechat', 'douyin'])
      for (const task of ['list', 'template'])
        for (const n of [1, 2])
          assert.ok(
            samples.includes('docs/results/peers/probes/' + host + '-' + task + '-' + n + '.json'),
          )
    for (const file of samples)
      assert.equal(digest(join(dir, file)), digest(join(temp, 'sinex', file)), file)
    const summarize = (cwd, script) =>
      execFileSync(process.execPath, [script, '--json', ...samples], { cwd, encoding: 'utf8' })
    assert.equal(
      summarize(dir, 'summary.mjs'),
      summarize(join(temp, 'sinex'), 'scripts/peers/summary.mjs'),
    )
    console.log('Offline benchmark kit reproduces all', samples.length, 'timing summaries.')
    const motion = join(temp, 'sinex/docs/results/peers/motion')
    assert.ok(statSync(join(dir, 'capture-motion.mjs')).isFile())
    run(dir, process.execPath, ['motion.mjs', join(motion, 'forward'), join(motion, 'reverse')])
    console.log('Offline kit verified the independent scroll captures against the source archive.')
  }
  // Opt in only when repeating the capture build. User app IDs and minifier
  // updates can legitimately change files for other distributions.
  if (process.argv.includes('--verify-files')) {
    assert.ok(files.has('sinex-mini-programs.zip'), 'Package with --apps to verify the captures')
    const captured = JSON.parse(readFileSync(join(temp, 'sinex/docs/results/mini-builds.json'), 'utf8'))
    let count = 0
    for (const [key, files] of Object.entries(captured)) {
      const [example, platform] = key.split('/')
      assert.match(key, /^(studio|restyle|mini-pages)\/(wechat|douyin)$/)
      const project = join(temp, example, 'dist', platform)
      const actual = readdirSync(project, { recursive: true }).filter((path) =>
        statSync(join(project, path)).isFile(),
      )
      assert.deepEqual(actual.sort(), Object.keys(files).sort(), key)
      for (const path of actual) {
        assert.equal(digest(join(project, path)), files[path], key + '/' + path)
        count++
      }
    }
    assert.equal(Object.keys(captured).length, 6)
    console.log('Captured simulator projects matched the exported ZIP ·', count, 'files')
  }
  if (
    files.has('sinex-studio-macos.zip') &&
    process.platform === 'darwin' &&
    process.arch === 'arm64'
  ) {
    for (const [relative, label] of [
      ['Sinex Studio.app', 'Increment'],
      ['restyle/dist/macos/Stride.app', 'Change units'],
    ]) {
      const app = join(temp, relative)
      run(temp, 'codesign', ['--verify', '--deep', '--strict', app])
      const output = execFileSync(
        join(app, 'Contents/MacOS/Sinex'),
        ['--probe', join(app, 'Contents/Resources/app.js'), label, '100'],
        { timeout: 30000, encoding: 'utf8' },
      )
      assert.match(output, /presses=100 .*changed=\d+/)
      console.log(relative, output.trim().split('\n').at(-1))
    }
  }
  if (process.env.SINEX_PREVIOUS) {
    const base = process.env.SINEX_PREVIOUS
    const app = join(temp, 'upgrade')
    run(base, process.execPath, ['packages/cli/bin.mjs', 'create', app, '--local'])
    const install = ['--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund']
    npm(app, 'install', ...install)
    npm(app, 'run', 'build')
    const lock = digest(join(app, 'package-lock.json'))
    npm(
      app,
      'install',
      ...install,
      '--no-save',
      ...manifest.packages.map(({ file }) => join(kit, file)),
    )
    for (const { name, version } of manifest.packages) {
      const pkg = JSON.parse(readFileSync(join(app, 'node_modules', name, 'package.json'), 'utf8'))
      assert.equal(pkg.version, version)
    }
    npm(app, 'run', 'build')
    npm(app, 'run', 'sinex', '--', 'sync', 'android', '--release')
    assert.ok(statSync(join(app, '.sinex/releases/android')).isDirectory())
    assert.equal(digest(join(app, 'package-lock.json')), lock)
    npm(app, 'ci', ...install)
    npm(app, 'run', 'build')
    await checkDev(app, false)
    console.log('Base SDK → candidate → locked base rollback passed')
  }
  for (const name of ['sinex-starter', 'sinex-restyle', 'sinex']) {
    const dir = join(temp, name)
    console.log('Verifying clean installation of', name)
    npm(dir, 'ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund')
    npm(dir, 'run', 'build')
    if (name === 'sinex') {
      npm(dir, 'test')
      npm(dir, 'run', 'format:check')
      npm(dir, 'run', 'report')
      assert.equal(digest(join(dir, 'dist/sinex-report.html')), digest(join(out, 'sinex-report.html')))
      assert.equal(digest(join(dir, 'dist/sinex-peers.html')), digest(join(out, 'sinex-peers.html')))
      assert.equal(
        digest(join(dir, 'dist/sinex-screens.html')),
        digest(join(out, 'sinex-screens.html')),
      )
    } else await checkDev(dir, name === 'sinex-restyle')
    const app = name === 'sinex' ? join(dir, 'examples/studio') : dir
    for (const args of [
      ['build', 'wechat'],
      ['verify'],
      ['probe', 'wechat'],
      ['sync', 'android'],
      ['sync', 'ios'],
    ])
      npm(app, 'run', 'sinex', '--', ...args)
    for (const path of [
      'android/app.js',
      'ios/app.js',
      'web/index.html',
      'wechat/pages/home/index.wxml',
      '_probe/wechat/pages/home/index.wxml',
    ])
      assert.ok(statSync(join(app, 'dist', path)).size > 0)
  }
  console.log('Checksums, archives, builds and developer sessions passed ·', files.size, 'files')
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
