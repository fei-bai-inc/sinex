import { metrics, parseScroll } from './bench-metrics.mjs'
import { spawnSync } from 'node:child_process'
import { writeFileSync, mkdirSync, statSync } from 'node:fs'
import { cpus, arch, release } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strict as assert } from 'node:assert'

const root = fileURLToPath(new URL('..', import.meta.url))
const platform = { darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform
const cwd = resolve(root, 'examples/studio')
const dir = join(cwd, 'dist', platform)
const host = join(
  dir,
  platform === 'macos'
    ? 'Sinex Studio.app/Contents/MacOS/Sinex'
    : platform === 'windows'
      ? 'sinex-host.exe'
      : 'sinex-host',
)
const bundle = join(dir, 'app.js')

function execute(file, args, env = {}, build = false) {
  const r = spawnSync(file, args, {
    cwd,
    encoding: 'utf8',
    timeout: build ? 1200000 : 60000,
    env: { ...process.env, ...env },
    stdio: build ? 'inherit' : 'pipe',
  })
  if (r.stdout) process.stdout.write(r.stdout.replace(/^intervals_us=.*\n/gm, ''))
  if (r.stderr) process.stderr.write(r.stderr)
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error('Benchmark child exited ' + (r.status ?? r.signal))
  return [r.stdout, r.stderr].join('\n')
}
if (!process.argv.includes('--no-build')) {
  execute(
    process.execPath,
    [
      join(root, 'node_modules/typescript/bin/tsc'),
      '-b',
      join(root, 'packages/sinex'),
      join(root, 'packages/cli'),
    ],
    {},
    true,
  )
  execute(process.execPath, [join(root, 'packages/cli/bin.mjs'), 'build', platform], {}, true)
}
const repeat = Number(process.argv.find((flag) => flag.startsWith('--runs='))?.split('=')[1] ?? 1)
assert.ok(Number.isInteger(repeat) && repeat >= 1 && repeat <= 30, '--runs=1..30')
const reports = []
const control = process.argv.includes('--repaint')
const compare = process.argv.includes('--compare')
const jumps = process.argv.includes('--jumps')
assert.ok(!jumps || !process.argv.includes('--headless'), '--jumps requires a window')
assert.ok(
  !compare || (!control && !process.argv.includes('--headless')),
  '--compare requires a window and runs both paths',
)
const controls = []
for (let run = 0; run < repeat; run++) {
  for (const repaint of compare ? (run % 2 ? [true, false] : [false, true]) : [control]) {
    const report = {
      date: new Date().toISOString(),
      platform,
      os: release(),
      cpu: cpus()[0]?.model,
      architecture: arch(),
      bundleBytes: statSync(bundle).size,
      binaryBytes: statSync(host).size,
      window: metrics(execute(host, ['--probe-window', bundle, 'Explore 100,000 rows', '250'])),
      worker: metrics(execute(host, ['--probe', bundle, 'Increment', '2000'])),
    }
    assert.equal(report.window.blocks, 250)
    assert.ok(report.window.peak_nodes < 200)
    assert.equal(report.worker.presses, 2000)
    assert.equal(
      report.worker.changed,
      report.worker.presses,
      'Counter updates must change exactly one node',
    )
    if (!process.argv.includes('--headless')) {
      const result = execute(host, [], {
        SINEX_BENCH_SCROLL: 'Explore 100,000 rows',
        SINEX_BENCH_ROWS: '1',
        SINEX_BENCH_JUMPS: jumps ? '1' : undefined,
        SINEX_BENCH_REPAINT: repaint ? '1' : undefined,
      })
      Object.assign(report, parseScroll(result, repaint, jumps))
    }
    if (repaint && compare) controls.push(report)
    else reports.push(report)
  }
}
const report = reports[0]
mkdirSync(join(root, 'test-results'), { recursive: true })
const save = (name, items) =>
  writeFileSync(
    join(root, 'test-results', name),
    JSON.stringify(repeat === 1 ? items[0] : items, null, 2) + '\n',
  )
const prefix = jumps ? 'benchmark-jumps' : 'benchmark'
save(report.scroll ? prefix + (control ? '-repaint.json' : '.json') : 'worker.json', reports)
if (compare) {
  save(prefix + '-repaint.json', controls)
  const sum = (runs, key) => runs.reduce((s, r) => s + r.scroll[key], 0)
  const compareMetric = (key) => ({ retained: sum(reports, key), repaint: sum(controls, key) })
  const commands = (items) => sum(items, 'reused_commands_us') + sum(items, 'rebuilt_commands_us')
  const result = {
    mesh_bytes: compareMetric('mesh_bytes'),
    command_time_us: { retained: commands(reports), repaint: commands(controls) },
    elapsed_us: compareMetric('elapsed_us'),
    missing_cells: compareMetric('missing_cells'),
  }
  console.table(result)
  assert.ok(
    result.mesh_bytes.retained < result.mesh_bytes.repaint * (jumps ? 0.5 : 0.25),
    'Unexpected mesh upload volume',
  )
}
