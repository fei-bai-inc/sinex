import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, delimiter, resolve } from 'node:path'
import { cpus } from 'node:os'
import { mkdirSync, writeFileSync } from 'node:fs'

const cwd = resolve('packages/cli/native')
const env = { ...process.env }
if (spawnSync('cargo', ['--version']).status !== 0) {
  const compiler = execFileSync('rustup', ['which', 'rustc'], { encoding: 'utf8' }).trim()
  env.PATH = dirname(compiler) + delimiter + env.PATH
}
const gpu = process.argv.includes('--gpu')
if (process.argv.includes('--projection')) {
  const result = execFileSync(
    'cargo',
    [
      'test',
      '--locked',
      '--features',
      'zh-hans',
      '--release',
      '--lib',
      'gpu::pixels::bench_projection',
      '--',
      '--ignored',
      '--nocapture',
    ],
    { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const data = JSON.parse(result.match(/^projection_results=(.+)$/m)?.[1] ?? '')
  const gpuName = result.match(/^GPU: AdapterInfo \{ name: "(.+?)"/m)?.[1]
  const backend = result.match(/^GPU: .*backend: (\w+)/m)?.[1]
  mkdirSync('test-results', { recursive: true })
  writeFileSync(
    'test-results/projection.json',
    JSON.stringify({ date: new Date().toISOString(), gpuName, backend, ...data }, null, 2) + '\n',
  )
  for (const mode of ['pushNs', 'uniformNs']) {
    const all = data.rounds.flatMap((r) => r[mode]).sort((a, b) => a - b)
    const us = (q) => all[Math.ceil(all.length * q) - 1] / 1000
    console.log(
      gpuName,
      backend,
      mode,
      'n',
      all.length,
      'µs p50',
      us(0.5),
      'p95',
      us(0.95),
      'p99',
      us(0.99),
    )
  }
  process.exit(0)
}
if (process.argv.includes('--shape')) {
  const result = execFileSync(
    'cargo',
    [
      'test',
      '--locked',
      '--features',
      'zh-hans',
      '--release',
      '--lib',
      'bench_shape_runs',
      '--',
      '--ignored',
      '--nocapture',
    ],
    { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const measurements = JSON.parse(result.match(/^shape_results=(.+)$/m)?.[1] ?? '')
  mkdirSync('test-results', { recursive: true })
  writeFileSync(
    'test-results/shape.json',
    JSON.stringify({ date: new Date().toISOString(), cpu: cpus()[0]?.model, measurements }, null, 2) +
      '\n',
  )
  for (const sample of measurements) {
    const us = (ns) => ns.map((n) => Number((n / 1000 / sample.labels).toFixed(3)))
    console.log(sample.workload, 'µs/label', { fresh: us(sample.freshNs), reused: us(sample.reuseNs) })
  }
  process.exit(0)
}
for (const args of gpu
  ? [
      [
        'test',
        '--locked',
        '--all-features',
        '--lib',
        'gpu::pixels::compare_retained_and_repaint',
        '--',
        '--ignored',
        '--nocapture',
      ],
    ]
  : [
      ['fmt', '--check'],
      ['test', '--locked', '--all-features'],
      ['clippy', '--locked', '--all-features', '--all-targets', '--', '-D', 'warnings'],
    ]) {
  execFileSync('cargo', args, { cwd, env, stdio: 'inherit' })
}
