// Compare two component structures on the same embedded QuickJS production host.
// Both use the same Restyle package and the same Sinex React Native adapter.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { cpus, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { root, sources, compareStride } from '../tests/support/stride.mjs'
import { portable } from '../packages/cli/dist/portable.js'
import { readConfig } from '../packages/cli/dist/config.js'
import { metrics } from './bench-metrics.mjs'

const platform = { darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform
const name =
  platform === 'macos'
    ? 'Sinex Studio.app/Contents/MacOS/Sinex'
    : platform === 'windows'
      ? 'sinex-host.exe'
      : 'sinex-host'
const studio = resolve('examples/studio')
const host = join(studio, 'dist', platform, name)
if (!process.argv.includes('--no-build')) {
  execFileSync(process.execPath, [resolve('packages/cli/bin.mjs'), 'build', platform], {
    cwd: studio,
    stdio: 'inherit',
  })
}
const config = await readConfig(root)
const parity = await compareStride()
const dir = mkdtempSync(join(tmpdir(), 'sinex-restyle-'))
const rounds = []
try {
  for (const [variant, entry] of Object.entries(sources)) {
    await portable(root, { ...config, entry }, platform, false, true, {
      out: join(dir, variant),
      watch() {},
    })
  }
  for (let n = 0; n < 6; n++) {
    const order = n % 2 ? ['label', 'row'] : ['row', 'label']
    const pair = { order }
    for (const variant of order) {
      const output = execFileSync(
        host,
        ['--probe', join(dir, variant, 'app.js'), 'Change units', '200'],
        { encoding: 'utf8', timeout: 60000 },
      )
      const stats = metrics(output)
      assert.equal(stats.presses, 200)
      assert.equal(stats.changed, parity[variant].changed * stats.presses)
      assert.equal(stats.peak_nodes, parity[variant].retained)
      pair[variant] = stats
    }
    rounds.push(pair)
    console.log('Pair', n + 1, 'P95 µs · row', pair.row.p95_us, '· label', pair.label.p95_us)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
mkdirSync('test-results', { recursive: true })
writeFileSync(
  'test-results/restyle.json',
  JSON.stringify(
    { date: new Date().toISOString(), platform, cpu: cpus()[0]?.model, parity, rounds },
    null,
    2,
  ) + '\n',
)
