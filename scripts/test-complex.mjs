import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compiler as wxCompiler } from '../tests/support/wx-compiler.mjs'
import { androidStats, names, validateAndroid } from './peers/stats.mjs'
import {
  all,
  field,
  race,
  majority,
  tiers,
  panel,
  scenarios,
  p0,
  pass,
  fail,
  unknown,
} from './complex/gates.mjs'
import { packages } from './complex/packages.mjs'
import { rendering } from './complex/render.mjs'
import { orderScreens, web } from './complex/web.mjs'

const { values } = parseArgs({ options: { pr: { type: 'boolean' }, field: { type: 'string' } } })
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const observations = values.field ? await json(values.field) : {}
const lock = await json('package-lock.json')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const fingerprint = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
const inputs = [
  'package-lock.json',
  'scripts/test-complex.mjs',
  'scripts/test-orders.mjs',
  'tests/support/wx-compiler.mjs',
  ...['gates', 'packages', 'render', 'sessions', 'web'].map((n) => `scripts/complex/${n}.mjs`),
  'tests/complex/browser.jsx',
  'tests/complex/nodes.mjs',
  'tests/complex/gates.test.mjs',
]
const evidence = {
  started: new Date().toISOString(),
  revision,
  command: [
    'npm',
    'run',
    'test:complex',
    ...(process.argv.length > 2 ? ['--', ...process.argv.slice(2)] : []),
  ],
  inputs: Object.fromEntries(
    await Promise.all(inputs.map(async (path) => [path, await fingerprint(path)])),
  ),
  field: values.field ? { sha256: await fingerprint(values.field), observations } : undefined,
  platform: [process.platform, release(), process.arch, cpus()[0].model],
  node: process.version,
  dependencies: Object.fromEntries(
    [
      'react',
      'react-dom',
      'react-reconciler',
      'react-hook-form',
      'react-router',
      '@tanstack/react-query',
      '@shopify/restyle',
      'zustand',
      '@playwright/test',
    ].map((key) => [key, lock.packages['node_modules/' + key].version]),
  ),
  results: [],
}
await mkdir('test-results', { recursive: true })
const out = await mkdtemp(resolve('test-results/complex-'))
const temp = await mkdtemp(resolve('test-results/fixture-'))
const clean = (s) =>
  s
    .replaceAll(temp, '<fixture>')
    .replaceAll(process.cwd(), '.')
    .replaceAll(process.env.HOME || '<home>', '~')
const argv = (args) => args.map((v) => (/[\s|()]/.test(v) ? JSON.stringify(v) : v)).join(' ')

async function run(ids, name, action, layer = 'replay') {
  const row = { ids: ids.split(' '), name, layer, data: {}, status: pass }
  const start = performance.now()
  try {
    if (layer === 'vendor' && !evidence.compilers) {
      evidence.compilers = {
        wcc: await fingerprint(join(wxCompiler, 'wcc')),
        wcsc: await fingerprint(join(wxCompiler, 'wcsc')),
      }
    }
    await action(row.data)
  } catch (error) {
    const unavailable =
      (layer === 'vendor' && error.code === 'ENOENT') ||
      error.code === 'MISSING_TOOL' ||
      /browserType.launch: Executable doesn't exist/.test(error.message)
    row.status = unavailable ? unknown : fail
    row.error = clean(error.stack ?? String(error))
  }
  row.elapsedMs = performance.now() - start
  evidence.results.push(row)
  console.log(row.status, ids, name, row.error?.split('\n')[0] ?? '')
  return row
}

function command(ids, label, args, layer = 'replay') {
  return run(
    ids,
    label,
    (data) => {
      const env = { ...process.env, NO_COLOR: '1' }
      delete env.FORCE_COLOR
      if (args[0] === 'cargo' && spawnSync('cargo', ['--version']).status !== 0) {
        const compiler = spawnSync('rustup', ['which', 'rustc'], { encoding: 'utf8' })
        if (compiler.status !== 0)
          throw Object.assign(Error('cargo / rustup unavailable'), { code: 'MISSING_TOOL' })
        env.PATH = dirname(compiler.stdout.trim()) + delimiter + env.PATH
      }
      data.command = clean(argv(args))
      const result = spawnSync(args[0] === 'node' ? process.execPath : args[0], args.slice(1), {
        encoding: 'utf8',
        env,
        timeout: 600000,
        maxBuffer: 16 * 1024 ** 2,
      })
      data.stdout = clean(result.stdout ?? '')
      data.stderr = clean(result.stderr ?? '')
      if (/browserType.launch: Executable doesn't exist/.test(data.stderr)) {
        throw Object.assign(Error('Playwright browser missing'), { code: 'MISSING_TOOL' })
      }
      data.exit = result.status
      if (result.error) throw result.error
      assert.equal(result.status, 0, `${label} failed, see stdout and stderr`)
      if (args[0] === 'cargo') assert.match(data.stdout, /test result: ok\. [1-9]\d* passed/)
      if (args.includes('--test')) {
        assert.match(data.stdout, /pass [1-9]\d*/)
        assert.match(data.stdout, /skipped 0/)
        assert.match(data.stdout, /todo 0/)
      }
    },
    layer,
  )
}

async function group(ids, name, fn) {
  try {
    await fn()
  } catch (error) {
    await run(
      ids,
      name + '-setup',
      () => {
        throw error
      },
      'harness',
    )
  }
}

try {
  await command('G', 'scoring-edges', ['node', '--test', 'tests/complex/gates.test.mjs'])
  await group('V1 V2 F1 C', 'render', () => rendering(run))
  await group('N1 N2 S1 S2 S3 L1 V1 V2 X1', 'web', () => web(run, temp, out))
  await group('L2', 'routes', () => packages(run, temp))
  await command('F1 C', 'sx-and-ack-schedules', [
    'node',
    '--test',
    'tests/frame-queue.test.mjs',
    'tests/conformance.test.mjs',
  ])
  await command('F1 C', 'sx-encoder', [
    'node',
    '--test',
    '--test-name-pattern=TypeScript encoder|synchronous binary sink|controlled input ignores',
    'tests/renderer.test.mjs',
  ])
  await command('F1 C', 'scene-rust', [
    'cargo',
    'test',
    '--locked',
    '--manifest-path',
    'packages/cli/native/Cargo.toml',
    '--all-features',
    '--lib',
    'scene::',
  ])
  await command('S3', 'external-runtime', [
    'node',
    '--test',
    '--test-name-pattern=mini extensions are isolated',
    'tests/extensions.test.mjs',
  ])
  await command('N1 N2', 'page-dialects', ['node', '--test', 'tests/minipages.test.mjs'])
  await orderScreens(run, out, command)
  await command(
    'R C',
    'router-hook-form-query',
    ['node', 'scripts/test-network.mjs', '--web-only'],
    'web',
  )
  await command('R C', 'restyle', ['node', 'scripts/test-restyle.mjs'], 'web')
  await command('R', 'rn-facade', ['node', '--test', 'tests/react-native.test.mjs'])
  await run(
    'P',
    'recorded-emulator-only',
    async (data) => {
      for (const suffix of ['android.json', 'confirm/android.json']) {
        const path = 'docs/results/peers/' + suffix
        const report = await json(path)
        validateAndroid(report)
        const summary = names.map((name) => androidStats(report, name).summary)
        data[path] = {
          digest: await fingerprint(path),
          virtual: report.virtual,
          model: report.model,
          summary,
        }
      }
    },
    'archive',
  )
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}

const cases = (id, layer) =>
  evidence.results.filter((r) => r.ids.includes(id) && (!layer || r.layer === layer))
const status = (rows) => all(rows.map((r) => r.status))
const verdicts = {}
const devices = {}
const screenshots = {
  N1: ['history'],
  N2: ['guarded-link', 'dispatch-link'],
  S1: ['orders'],
  S2: ['layers-tab', 'layers-return'],
  S3: ['orders'],
  V1: ['window-tail'],
  V2: ['mount-10000'],
  L1: ['batch-many', 'orders'],
  X1: ['independent-column-scroll', 'late-image-font-anchor'],
}
for (const [id, title] of Object.entries(scenarios)) {
  const lab = cases(id).filter((r) => r.layer !== 'vendor')
  const vendor = cases(id, 'vendor')
  const measurements = {}
  for (const tier of Object.keys(tiers)) {
    const machine = observations[tier]
    const { raw, ...proof } = await field(
      tier,
      id,
      machine,
      revision,
      values.field && dirname(values.field),
    )
    measurements[tier] = { proof, budgets: race(tier, raw), peers: race(tier, raw, true) }
  }
  devices[id] = measurements
  const device = all(Object.values(measurements).map((m) => m.proof.status))
  const performance = all(Object.values(measurements).map((m) => m.budgets.status))
  const screenshot = all(
    (screenshots[id] ?? []).flatMap((label) =>
      ['chromium', 'webkit'].map((engine) => {
        const name = label === 'orders' ? `orders-${engine}` : `${engine}-${label}`
        return status(cases(id, 'screenshot').filter((r) => r.name === name + '-png'))
      }),
    ),
  )
  const local = all([status(lab), ...(screenshots[id] ? [screenshot] : [])])
  verdicts[id] = {
    title,
    priority: p0.includes(id) ? 'P0' : 'P1',
    local,
    replay: status(cases(id, 'replay')),
    build: status(cases(id, 'build')),
    web: status(cases(id, 'web')),
    vendor: status(vendor),
    screenshot,
    device,
    performance,
    release: all([local, device, performance, ...(id === 'L2' ? [status(vendor)] : [])]),
  }
}
const named = (name) => status(evidence.results.filter((r) => r.name === name))
const tested = {
  zustand: all([named('restore-100'), named('retained-100')]),
  '@shopify/restyle': named('restyle'),
  ...Object.fromEntries(
    ['react-router', 'react-hook-form', '@tanstack/react-query'].map((n) => [
      n,
      named('router-hook-form-query') === pass ? pass : unknown,
    ]),
  ),
}
const ecosystem = { ...majority(tested), tested, panel }
const claims = {
  ecosystem: ecosystem.status,
  consistency: all([status(cases('C')), ...Object.values(verdicts).map((v) => v.device)]),
  sota: all(Object.values(devices).flatMap((entry) => Object.values(entry).map((m) => m.peers.status))),
}
const pr = all([
  status(cases('G')),
  status(cases('C')),
  status(cases('R')),
  ...p0.map((id) => verdicts[id].local),
])
const releaseGate = all([
  pr,
  ...Object.values(claims),
  ...Object.values(verdicts).map((v) => v.release),
])
const selected = values.pr ? pr : releaseGate
const exit = selected === fail ? 1 : selected === unknown ? 2 : 0
Object.assign(evidence, {
  verdicts,
  devices,
  ecosystem,
  claims,
  pr,
  releaseGate,
  exit,
  finished: new Date().toISOString(),
})
await writeFile(join(out, 'raw.json'), JSON.stringify(evidence, null, 2) + '\n')
const report = [
  '# 复杂场景基线',
  '',
  `执行 \`${argv(evidence.command)}\`，退出码 ${exit}。运行起点 \`${revision}\`，脚本和依赖摘要见 [原始记录](raw.json)。`,
  '',
  `PR 门禁 **${pr}**，全场景放行 **${releaseGate}**。`,
  '',
  `共 ${evidence.results.length} 条独立记录。${[pass, fail, unknown].map((s) => `${s} ${evidence.results.filter((r) => r.status === s).length}`).join('，')}。这些记录包含截图、编译和计分器自检，不能按通过比例放行。`,
  '',
  '| 场景 | 回放 | 产物 | Web | 厂商编译 | 工具截图 | 真机交互 | 设备预算 | 本地 | 放行 |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...Object.entries(verdicts).map(
    ([id, v]) =>
      `|${id} ${v.title}|${v.replay}|${v.build}|${v.web}|${v.vendor}|${v.screenshot}|${v.device}|${v.performance}|${v.local}|${v.release}|`,
  ),
  '',
  `React 样本多数 **${claims.ecosystem}**，跨端一致性 **${claims.consistency}**，性能 SOTA **${claims.sota}**。`,
  '',
  '## 真机证据与预算',
  '',
  '每格依次列交互、设备预算、同档对照。原始索引为 `devices[场景][档位]`。',
  '',
  '|场景|低档 Android|中档 Android|微信|',
  '|---|---|---|---|',
  ...Object.entries(devices).map(
    ([id, entries]) =>
      `|${id}|${Object.values(entries)
        .map(({ proof, budgets, peers }) => [proof.status, budgets.status, peers.status].join(' / '))
        .join('|')}|`,
  ),
  '',
  '## 负载边界',
  '',
  '每档依次执行首挂、编辑、点改、比例更新、全量更新、头插、逆序和卸载。表中为各阶段最大字节，超出 1 MiB 即阻断。节点正确性和传输预算独立判定。',
  '',
  '|树深|绘制节点|SX 字节|JSON 字节|整树|字节|',
  '|---|---|---|---|---|---|',
  ...cases('V2', 'replay')
    .filter((r) => r.data.frames)
    .map(({ name, data, status }) => {
      const [, depth, , n] = name.split('-')
      const max = (k) => (data.frames.length ? Math.max(...data.frames.map((r) => r[k])) : '—')
      return `|${depth}|${n}|${max('bytes')}|${max('patch')}|${status}|${named(name + '-bytes')}|`
    }),
  '',
  '## React 分组',
  '',
  '|组|通过|失败|未验证|判定|',
  '|---|---|---|---|---|',
  ...ecosystem.groups.map((g) => `|${g.group}|${g.yes}|${g.no}|${g.missing}|${g.status}|`),
  '',
  '工具截图仅指本次 Playwright 浏览器 PNG。厂商列仅指本次微信 WCC/WCSC。缺少对应层记录的单元格显示未验证。各门禁必需项、测量边界和重跑方法见[规程](https://github.com/fei-bai-inc/sinex/blob/' +
    revision +
    '/docs/complex-ui-gates.md)。',
  '',
  '## 原始结果索引',
  '',
  '|编号|用例|层|结果|证据|',
  '|---|---|---|---|---|',
  ...evidence.results.map(({ ids, name, layer, status, data, error }, i) => {
    const link =
      data.path && data.sha256
        ? `[PNG](${data.path})`
        : error
          ? error.split('\n')[0].replaceAll('|', '\\|')
          : ''
    return `|${ids.join(' ')}|\`${name}\`|${layer}|${status}|[\`results[${i}]\`](raw.json) ${link}|`
  }),
  '',
].join('\n')
await writeFile(join(out, 'README.md'), report)
console.table(verdicts)
console.log({ claims, pr, releaseGate, exit, evidence: clean(out) })
process.exitCode = exit
