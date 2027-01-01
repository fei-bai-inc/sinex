import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { median, quantile } from '../peers/stats.mjs'

export const scenarios = {
  N1: '多实例栈与拒绝',
  N2: '冷暖深链与授权',
  S1: '工单往返与重建',
  S2: '双层弹窗与返回',
  S3: '异步隔离与回收',
  V1: '窗口化与命中',
  V2: '常驻混合树',
  F1: '增量与背压',
  L1: '首批与故障恢复',
  L2: '路由分包与回退',
  X1: '标签与动态行高',
}
export const p0 = Object.keys(scenarios).filter((id) => !['L2', 'X1'].includes(id))
export const pass = '通过'
export const fail = '失败'
export const unknown = '未验证'
export function all(states) {
  if (states.includes(fail)) return fail
  return states.length && states.every((s) => s === pass) ? pass : unknown
}

// Project acceptance budgets, not vendor limits. All times in ms, memory in MiB.
export const tiers = {
  low: { ready: 3500, input: 150, peak: 192, peers: ['nativeview', 'reactnative', 'flutter'] },
  mid: { ready: 2500, input: 100, peak: 256, peers: ['nativeview', 'reactnative', 'flutter'] },
  wechat: { ready: 3500, input: 150, peak: 192, peers: ['native'] },
}
export const frameLimit = 1024 ** 2
export const miniLimit = 2 * 1024 ** 2
const positive = (n) => Number.isFinite(n) && n > 0
const digest = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const count = (xs, min, valid) => Array.isArray(xs) && xs.length >= min && xs.every(valid)
const q95 = (xs) => quantile(xs, 0.95)

// Independent runs are the sampling unit. Pool intervals only for the explicit tail metrics.
function stats(runs, period) {
  const frames = runs.flatMap((r) => r.frames)
  const cold = runs.flatMap((r) => r.cold)
  const perRun = runs.map((r) => ({
    p50: median(r.frames),
    p95: q95(r.frames),
    input: q95(r.input),
    ready: median(r.cold),
    peak: r.peak,
    cpu: r.cpu,
    bytes: r.bytes,
  }))
  const medians = Object.fromEntries(
    Object.keys(perRun[0]).map((k) => [k, median(perRun.map((r) => r[k]))]),
  )
  return {
    perRun,
    medians,
    rounds: runs.length,
    intervals: frames.length,
    cold: cold.length,
    p99: quantile(frames, 0.99),
    worstP95: Math.max(...perRun.map((r) => r.p95)),
    worstFrame: frames.reduce((worst, n) => Math.max(worst, n)),
    slow: frames.filter((v) => v > 1.5 * period).length / frames.length,
    maxReady: Math.max(...cold),
    maxPeak: Math.max(...runs.map((r) => r.peak)),
    maxBytes: Math.max(...runs.map((r) => r.bytes)),
  }
}

function validRun(r) {
  return (
    r &&
    [r.peak, r.cpu, r.bytes].every(positive) &&
    count(r.cold, 3, positive) &&
    count(r.frames, 100, positive) &&
    count(r.input, 20, positive) &&
    digest(r.trace)
  )
}

// Each row is one matched block. AA measures noise, B is the candidate. Preserve every slow run.
export function race(tier, sample, competitors = false) {
  const limits = tiers[tier]
  const names = ['a', 'aa', 'b', ...(competitors ? limits.peers : [])]
  const incomplete = { status: unknown, reason: '缺少同档配对、原始轨迹或独立复测' }
  if (!positive(sample?.period) || Math.abs(sample.period - 1000 / 60) > 1 || !digest(sample?.workload))
    return incomplete
  const campaigns = []
  // A missing reference cannot excuse a measured violation of a hard candidate limit.
  for (const blocks of [sample.first, sample.repeat]) {
    if (!Array.isArray(blocks)) continue
    for (const [round, pair] of blocks.entries()) {
      const trial = pair?.b
      if (!digest(trial?.trace)) continue
      const over = [
        ['cold', Array.isArray(trial.cold) && trial.cold.some((v) => positive(v) && v > limits.ready)],
        ['peak', positive(trial.peak) && trial.peak > limits.peak],
        ['bytes', positive(trial.bytes) && trial.bytes > frameLimit],
      ]
        .filter(([, failed]) => failed)
        .map(([key]) => key)
      if (over.length) return { status: fail, round, trace: trial.trace, over }
    }
  }
  const traces = new Set()
  let complete = true
  for (const phase of ['first', 'repeat']) {
    const blocks = sample[phase]
    if (phase === 'repeat' && blocks === undefined) break
    if (!count(blocks, 10, (pair) => validRun(pair?.b))) {
      complete = false
      continue
    }
    const b = stats(
      blocks.map((pair) => pair.b),
      sample.period,
    )
    const absolute = {
      ready: b.maxReady <= limits.ready,
      input: b.medians.input <= limits.input,
      peak: b.maxPeak <= limits.peak,
      bytes: b.maxBytes <= frameLimit,
      slow: b.slow <= 0.05,
      p99: b.p99 <= 3 * sample.period,
    }
    if (Object.values(absolute).includes(false)) return { status: fail, phase, absolute, b }
    const controls = names.filter((name) => name !== 'b')
    if (!blocks.every((pair) => controls.every((name) => validRun(pair[name])))) {
      complete = false
      continue
    }
    for (const pair of blocks) {
      for (const n of names) {
        if (traces.has(pair[n].trace)) complete = false
        traces.add(pair[n].trace)
      }
    }
    const table = { b }
    for (const name of controls)
      table[name] = stats(
        blocks.map((pair) => pair[name]),
        sample.period,
      )
    const { a, aa } = table
    const misses = []
    const noise = {}
    for (const k of Object.keys(a.medians)) {
      const variation = a.perRun.map((r, i) => Math.abs(r[k] - aa.perRun[i][k]) / r[k])
      noise[k] = q95(variation)
      const reference = competitors
        ? Math.min(...limits.peers.map((n) => table[n].medians[k]))
        : a.medians[k]
      const tolerance = competitors ? 0.1 : Math.max(0.1, noise[k])
      if (b.medians[k] / reference - 1 > tolerance + Number.EPSILON) misses.push(k)
    }
    if (competitors && b.p99 > 1.1 * Math.min(...limits.peers.map((n) => table[n].p99)))
      misses.push('p99')
    campaigns.push({ table, absolute, misses, noise })
  }
  if (!complete || !campaigns.length) return incomplete
  const [first, repeat] = campaigns
  if (repeat && first.misses.some((k) => repeat.misses.includes(k))) return { status: fail, campaigns }
  if (
    campaigns.some((c) => c.misses.length) ||
    (competitors && (!repeat || campaigns.some((c) => Object.values(c.noise).some((n) => n > 0.1))))
  ) {
    return { ...incomplete, campaigns }
  }
  return { status: pass, campaigns }
}

// Every attempt needs the named host checkpoints. Counts alone cannot establish coverage.
const checkpoints = {
  N1: 'A B1 B2 replace refuse double system-back root',
  N2: 'cold login repeat invalid warm return',
  S1: 'filter draft anchor detail edit return restored',
  S2: 'edit ime modal confirm rotate cancel-gesture dismiss-ime back focus reader',
  S3: 'two-roots suspend resume unload late kill restart reconcile',
  V1: 'fixed10k mixed10k fixed100k mixed100k reverse shrink hit',
  V2: 'wide100 wide1000 wide5000 wide10000 deep100 deep1000 deep5000 deep10000 unload',
  F1: 'direct coalesce delay duplicate loss oversize version reject recover edit',
  L1: 'cold first20 input complete10000 timeout retry oversize empty broken cancel warm offline',
  L2: 'routes2 routes20 routes100 cold prefetch-cancel missing mismatch upgrade rollback',
  X1: 'tabs columns image font evict restore',
}

// Check recordings and packages incrementally. Only the small JSON records need decoding.
async function artifact(dir, sha, json = false) {
  if (!dir || !digest(sha)) return
  try {
    const path = join(dir, sha)
    const hash = createHash('sha256')
    if (json) {
      const bytes = await readFile(path)
      if (hash.update(bytes).digest('hex') === sha) return JSON.parse(bytes)
      return
    }
    const stream = createReadStream(path)
    for await (const chunk of stream) hash.update(chunk)
    if (hash.digest('hex') === sha) return stream.bytesRead
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
  }
}

async function trials(dir, sample, tier, id, device) {
  if (!digest(sample?.workload) || !(await artifact(dir, sample.workload))) return
  const builds = { b: device.build }
  if (await artifact(dir, sample.reference)) builds.a = builds.aa = sample.reference
  for (const name of tiers[tier].peers) {
    const sha = sample.peers?.[name]
    if (!Object.values(builds).includes(sha) && (await artifact(dir, sha))) builds[name] = sha
  }
  const measurements = { period: sample.period, workload: sample.workload }
  for (const phase of ['first', 'repeat']) {
    if (!Array.isArray(sample[phase])) continue
    const blocks = (measurements[phase] = [])
    for (const [round, row] of sample[phase].entries()) {
      const block = {}
      for (const [name, expected] of Object.entries(builds)) {
        const trace = row?.[name]
        const raw = await artifact(dir, trace, true)
        if (
          raw &&
          raw.tier === tier &&
          raw.deviceId === device.deviceId &&
          raw.id === id &&
          raw.phase === phase &&
          raw.round === round &&
          raw.name === name &&
          raw.workload === sample.workload &&
          raw.build === expected
        ) {
          block[name] = { ...raw, trace }
        }
      }
      blocks.push(block)
    }
  }
  return measurements
}

export async function field(tier, id, device, revision, dir) {
  const missing = { status: unknown, reason: '缺少同提交的实机发布包、录像、事件或完整轮次' }
  if (
    !device ||
    device.physical !== true ||
    device.tier !== tier ||
    device.revision !== revision ||
    !digest(device.deviceId) ||
    !positive(device.ramGiB) ||
    (tier === 'low' ? device.ramGiB > 4 : device.ramGiB < 6) ||
    ![device.model, device.os, device.host, device.network, device.cache].every(
      (v) => typeof v === 'string' && v.trim(),
    ) ||
    !Number.isFinite(device.temperature)
  )
    return missing
  const { video, events } = device.scenarios?.[id] ?? {}
  const log = await artifact(dir, events, true)
  if (
    !log ||
    log.tier !== tier ||
    log.deviceId !== device.deviceId ||
    log.id !== id ||
    log.revision !== revision ||
    log.build !== device.build ||
    log.video !== video ||
    !Array.isArray(log.attempts)
  )
    return missing
  const packageBytes = await artifact(dir, device.build)
  if (!packageBytes) return missing
  const counts = ['wrongPage', 'wrongWrite', 'duplicate', 'late', 'missing', 'leaks', 'mismatch']
  const failed = log.attempts.findIndex((run) => counts.some((k) => run?.[k] > 0))
  if (
    failed !== -1 ||
    packageBytes >
      (tier === 'wechat' ? Math.min(miniLimit, device.vendorLimit ?? Infinity) : 32 * miniLimit)
  ) {
    return { status: fail, failed, counters: log.attempts[failed], events, packageBytes }
  }
  if ((tier === 'wechat' && !positive(device.vendorLimit)) || !(await artifact(dir, video)))
    return missing
  const steps = checkpoints[id].split(' ')
  const valid = (run) =>
    counts.every((k) => run?.[k] === 0) &&
    Array.isArray(run.steps) &&
    steps.every((step) => run.steps.some((event) => event?.name === step)) &&
    run.steps.every(
      (event, i, xs) => Number.isFinite(event?.ms) && event.ms >= 0 && (!i || event.ms >= xs[i - 1].ms),
    )
  if (
    !count(log.attempts, id === 'S1' ? 200 : 10, valid) ||
    new Set(log.attempts.map((run) => run.start)).size !== log.attempts.length ||
    !log.attempts.every((run) => positive(run.start))
  )
    return missing
  if (id === 'S1') {
    for (const mode of ['retained', 'rebuilt']) {
      const runs = log.attempts.filter((run) => run.mode === mode)
      for (const operation of ['save', 'cancel'])
        for (const change of ['prepend', 'delete']) {
          if (runs.filter((r) => r.operation === operation && r.change === change).length < 25)
            return missing
        }
    }
  }
  const raw = await trials(dir, log.measurements, tier, id, device)
  return { status: pass, runs: log.attempts.length, events, video, packageBytes, raw }
}

// Fixed panel, not an estimate of npm market share. Missing slots stay in the denominator.
export const panel = {
  state: [
    'zustand',
    'jotai',
    'react-redux',
    'mobx-react-lite',
    'valtio',
    '@xstate/react',
    'react-tracked',
    'effector-react',
    'easy-peasy',
    '@preact/signals-react',
  ],
  data: [
    '@tanstack/react-query',
    'swr',
    '@apollo/client',
    'urql',
    'react-relay',
    'react-use',
    'ahooks',
    'usehooks-ts',
    'react-error-boundary',
    'use-immer',
  ],
  forms: [
    'react-hook-form',
    'formik',
    'react-final-form',
    '@tanstack/react-form',
    'react-i18next',
    'react-intl',
    'next-intl',
    '@lingui/react',
    'react-aria',
    'react-select',
  ],
  routing: [
    'react-router',
    'react-router-dom',
    '@tanstack/react-router',
    'wouter',
    '@react-navigation/native',
    'expo-router',
    '@react-navigation/stack',
    '@react-navigation/bottom-tabs',
    'react-location',
    'hookrouter',
  ],
  widgets: [
    '@shopify/restyle',
    'lucide-react',
    '@mui/material',
    'antd',
    '@radix-ui/react-dialog',
    '@headlessui/react',
    'react-native-paper',
    '@shopify/flash-list',
    'react-window',
    'react-virtualized',
  ],
}
export function majority(entries = {}) {
  const groups = Object.entries(panel).map(([group, names]) => {
    const states = names.map((name) => entries[name] ?? unknown)
    const yes = states.filter((v) => v === pass).length
    const no = states.filter((v) => v === fail).length
    return {
      group,
      yes,
      no,
      missing: names.length - yes - no,
      status: no >= names.length / 2 ? fail : yes > names.length / 2 ? pass : unknown,
    }
  })
  return { groups, status: all(groups.map((g) => g.status)) }
}
