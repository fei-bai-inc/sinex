// Paired host-boundary measurement. No display clock, device rating or FPS estimate.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { median, quantile } from './peers/stats.mjs'

const reference = process.argv[2] ?? 'origin/main'
const sha = execFileSync(
  'git',
  ['rev-parse', '--verify', '--end-of-options', reference + '^{commit}'],
  { encoding: 'utf8' },
).trim()
const out = resolve('test-results')
await mkdir(out, { recursive: true })
const temp = await mkdtemp(join(out, 'resident-'))
const runs = []
try {
  const archive = execFileSync('git', ['archive', sha, 'packages/sinex/src'])
  execFileSync('tar', ['-xf', '-', '-C', temp], { input: archive })
  for (const [version, root] of [
    ['a', temp],
    ['b', process.cwd()],
  ]) {
    const src = join(root, 'packages/sinex/src')
    await build({
      entryPoints: ['tests/bench/resident.jsx'],
      outfile: join(temp, version + '.cjs'),
      bundle: true,
      platform: 'node',
      minify: true,
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      alias: Object.fromEntries(
        ['renderer', 'binary', 'mini', 'mini-testing', 'index'].map((name) => [
          name === 'index' ? 'sinex' : 'sinex/' + name,
          join(src, name + '.ts'),
        ]),
      ),
    })
  }
  for (let block = 0; block < 10; block++) {
    for (let cold = 0; cold < 3; cold++) {
      // Each member runs first once in every block. One full mutation sweep per member per block.
      const order = ['a', 'aa', 'b']
      const offset = (cold + block) % 3
      for (const version of [...order.slice(offset), ...order.slice(0, offset)]) {
        const args = [join(temp, version[0] + '.cjs'), cold === 0 ? 'updates' : 'mount']
        const frames = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }))
        runs.push({ block, cold, version, frames })
      }
    }
  }
  const rows = runs[0].frames.map(({ op }) => {
    const row = { op }
    const timings = {}
    for (const version of ['a', 'aa', 'b']) {
      const frames = runs
        .filter((r) => r.version === version)
        .flatMap((r) => r.frames.filter((f) => f.op === op))
      const ms = (timings[version] = frames.map((f) => f.ms))
      row.samples = ms.length
      row[version + 'Ms'] = median(ms)
      row[version + 'WorstMs'] = Math.max(...ms)
      row[version + 'Patch'] = Math.max(...frames.map((f) => f.patchBytes))
      row[version + 'SX'] = Math.max(...frames.map((f) => f.sxBytes))
      row[version + 'CpuUs'] = median(frames.map((f) => f.cpuUs))
      row[version + 'RssMiB'] = median(frames.map((f) => f.rss)) / 1024 ** 2
    }
    row.noise = quantile(
      timings.a.map((v, i) => Math.abs(v - timings.aa[i]) / v),
      0.95,
    )
    row.relative = row.bMs / row.aMs - 1
    return row
  })
  const data = {
    reference: sha,
    machine: [process.platform, release(), cpus()[0].model, process.version],
    rows,
    runs,
  }
  await writeFile(join(out, 'resident.json'), JSON.stringify(data, null, 2) + '\n')
  console.table(
    rows.map(({ op, samples, aMs, aaMs, bMs, noise, relative, aPatch, bPatch }) => ({
      op,
      samples,
      aMs,
      aaMs,
      bMs,
      noise,
      relative,
      aPatch,
      bPatch,
    })),
  )
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
