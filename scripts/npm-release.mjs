import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const registry = 'https://registry.npmjs.org/'
const publish = process.argv.includes('--publish')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const { version } = json('package.json')
const lock = json('package-lock.json')
const sdk = json('packages/sinex/package.json')
const cli = json('packages/cli/package.json')
const app = json('packages/cli/templates/app/package.json')
const adapter = json('packages/cli/templates/react-native/package.json')
assert.equal(sdk.name, 'sinex')
assert.equal(cli.name, '@sinex/cli')
assert.match(version, /^\d+\.\d+\.\d+$/)
for (const pin of [
  sdk.version,
  cli.version,
  lock.version,
  lock.packages[''].version,
  lock.packages['packages/sinex'].version,
  lock.packages['packages/cli'].version,
  cli.peerDependencies.sinex,
  adapter.peerDependencies.sinex,
  app.dependencies.sinex,
  app.devDependencies['@sinex/cli'],
]) {
  assert.equal(pin, version, `Expected the SDK, CLI, template and lockfile to use ${version}`)
}
const license = existsSync('LICENSE') && readFileSync('LICENSE', 'utf8').trim()
if (!license || !sdk.license || sdk.license === 'UNLICENSED' || sdk.license !== cli.license) {
  const message =
    'Publication blocked until the owner approves LICENSE and matching package license fields'
  if (publish) throw Error(message)
  console.warn(message)
}
const dir = mkdtempSync(join(tmpdir(), 'sinex-npm-'))
const npm = (...args) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'inherit'],
  })
try {
  const artifacts = []
  for (const [workspace, pkg] of [
    ['packages/sinex', sdk],
    ['packages/cli', cli],
  ]) {
    assert.equal(pkg.publishConfig.access, 'public')
    assert.equal(pkg.publishConfig.registry, registry)
    if (license) assert.equal(readFileSync(join(workspace, 'LICENSE'), 'utf8').trim(), license)
    const [pack] = JSON.parse(
      npm('pack', '-w', workspace, '--ignore-scripts', '--json', '--pack-destination', dir),
    )
    const files = new Set(pack.files.map(({ path }) => path))
    for (const entry of Object.values(pkg.exports)) {
      for (const file of typeof entry === 'string' ? [entry] : Object.values(entry)) {
        assert.ok(files.has(file.slice(2)), 'Missing export ' + file)
      }
    }
    if (license) assert.ok(files.has('LICENSE'))
    for (const path of files)
      assert.doesNotMatch(
        path,
        /(?:^|\/)(?:\.env|\.sinex|\.npmrc)|\.(?:map|pem|key|p12|pfx|jks|keystore|mobileprovision)$/i,
      )
    const args = [
      'publish',
      join(dir, pack.filename),
      '--registry',
      registry,
      '--access',
      'public',
      '--ignore-scripts',
    ]
    npm(...args, '--dry-run', '--loglevel', 'error')
    console.log('Public npm dry run', pack.id, pack.integrity)
    artifacts.push({ ...pack, args })
  }
  if (publish) {
    assert.equal(process.env.npm_lifecycle_event, 'release:public')
    console.log('Publishing as', npm('whoami', '--registry', registry).trim())
    // npm has no transaction spanning two names. Resume a partial release only if
    // the previously uploaded tarball is byte-identical to this candidate.
    const pending = []
    for (const artifact of artifacts) {
      const response = await fetch(registry + artifact.name.replace('/', '%2f') + '/' + version)
      if (response.status === 404) pending.push(artifact)
      else {
        assert.ok(response.ok, `Registry lookup failed (${response.status})`)
        assert.equal(
          (await response.json()).dist.integrity,
          artifact.integrity,
          'Version already occupied',
        )
      }
    }
    for (const artifact of pending) console.log(npm(...artifact.args))
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
