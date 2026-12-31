import assert from 'node:assert/strict'

export const activities = {
  sinex: 'dev.sinex.MainActivity',
  flutter: 'io.flutter.embedding.android.FlutterActivity',
  nativeview: 'dev.sinex.ListActivity',
  reactnative: 'dev.sinex.ReactListActivity',
}
export const names = Object.keys(activities)
export const labels = {
  sinex: 'Sinex',
  flutter: 'Flutter',
  nativeview: 'Android ListView',
  reactnative: 'React Native',
}

// Balanced Williams schedule. Every peer occurs in each position exactly once
// and follows every other peer once within each four-round block.
export function order(round) {
  return [0, 1, 3, 2].map((i) => names[(round + i) % 4])
}
export function quantile(values, p) {
  assert.ok(values.length && p > 0 && p <= 1 && values.every(Number.isFinite))
  return values.toSorted((a, b) => a - b)[Math.ceil(p * values.length) - 1]
}
export function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  assert.ok(sorted.length && sorted.every(Number.isFinite))
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2
}

export function contentLayer(text, name, grid = false) {
  const component =
    'dev.sinex.peer.' +
    name +
    (grid ? '.touch' : '') +
    '/' +
    (grid ? activities[name].replace('ListActivity', 'GridActivity') : activities[name])
  const matches = text
    .split('\n')
    .map((s) =>
      s
        .replace(/^RequestedLayerState\{/, '')
        .split(/ (?:parentId|z|relativeParentId)=|}/)[0]
        .trim(),
    )
    .filter((s) => {
      const bare = s.replace(/#\d+$/, '')
      return name === 'flutter'
        ? bare.replace(/^[a-f0-9]+ /, '') === 'SurfaceView[' + component + '](BLAST)'
        : bare === component
    })
  assert.ok(matches.length <= 1, 'Multiple live layers for ' + name)
  return matches[0]
}

// AOSP FrameTracker: desired-present, actual-present, frame-ready (nanoseconds).
// Keep timestamps as decimal strings so long-uptime devices retain nanosecond precision.
export function readRing(text) {
  const [period, ...lines] = text.trim().split(/\r?\n/)
  const refreshNs = Number(period)
  assert.ok(Number.isSafeInteger(refreshNs) && refreshNs > 0, 'Invalid refresh period')
  const stamps = []
  for (const line of lines) {
    const stamp = line.trim().split(/\s+/)[1]
    if (!stamp || ['0', '-1', '9223372036854775807'].includes(stamp)) continue
    assert.match(stamp, /^\d+$/)
    if (stamps.length) assert.ok(BigInt(stamp) >= BigInt(stamps.at(-1)), 'Unsorted frame ring')
    if (stamp !== stamps.at(-1)) stamps.push(stamp)
  }
  return { refreshNs, stamps }
}

export function mergeRings(rings) {
  const refreshNs = rings[0].refreshNs
  const actualNs = []
  const overlaps = []
  for (const { refreshNs: period, stamps } of rings) {
    assert.equal(period, refreshNs)
    assert.ok(stamps.length > 0, 'Missing presentation timestamps')
    const overlap = actualNs.length ? stamps.indexOf(actualNs.at(-1)) + 1 : 0
    if (actualNs.length) {
      assert.ok(overlap > 0, 'Sampling lost part of the frame ring')
      assert.deepEqual(actualNs.slice(-overlap), stamps.slice(0, overlap))
      overlaps.push(overlap)
    } else {
      assert.ok(stamps.length < 125, 'First poll too late')
    }
    actualNs.push(...stamps.slice(overlap))
  }
  return { refreshNs, actualNs, overlaps }
}

export function presentationStats({ refreshNs, actualNs }) {
  const base = BigInt(actualNs[0])
  const times = actualNs.map((n) => Number(BigInt(n) - base) / 1e6)
  assert.ok(times.slice(1).every((n, i) => n > times[i]))
  assert.ok(times.at(-1) >= 5250, 'Scroll shorter than measurement window')
  // Equal time windows, no trimming of slow frames. Attribute an interval
  // by its midpoint so a stall across a window boundary is still observable.
  const intervals = []
  for (let i = 1; i < times.length; i++) {
    const mid = (times[i] + times[i - 1]) / 2
    if (mid >= 750 && mid < 5250)
      intervals.push(Number(BigInt(actualNs[i]) - BigInt(actualNs[i - 1])) / 1e6)
  }
  assert.ok(intervals.length)
  return {
    intervals,
    fps: (1000 * intervals.length) / intervals.reduce((a, b) => a + b, 0),
    slow: intervals.filter((n) => n > (1.5 * refreshNs) / 1e6).length,
    p95: quantile(intervals, 0.95),
    p99: quantile(intervals, 0.99),
    max: Math.max(...intervals),
    spanMs: times.at(-1),
  }
}

// The last CPU sample covers process startup, all 330 steps and a short idle
// tail. This is guest process time, not GPU, compositor or whole-system energy.
export function runStats(r, clockTicks) {
  const p = presentationStats(r)
  const cpu = r.samples.at(-1)
  // Approximate steady-state utilization from the 0.9s and 4.9s polls.
  // Use actual host poll times. This is a rate, not a CPU or energy trace.
  const [start, end] = [r.samples[0], r.samples[5]]
  assert.ok(end && end.atMs > start.atMs)
  const ticks = end.user + end.system - start.user - start.system
  const activeCpu = (100000 * ticks) / (clockTicks * (end.atMs - start.atMs))
  const lag = Math.max(0, ...r.samples.map((s, i) => s.atMs - (900 + 800 * i)))
  const span = p.spanMs
  const full = r.actualNs.slice(1).map((t, i) => Number(BigInt(t) - BigInt(r.actualNs[i])) / 1e6)
  return {
    fps: p.fps,
    p95: p.p95,
    p99: p.p99,
    max: p.max,
    slow: p.slow,
    frames: p.intervals.length,
    span,
    fullMax: Math.max(...full),
    fullSlow: full.filter((ms) => ms > (r.refreshNs * 1.5) / 1e6).length,
    fullCount: full.length,
    cpuMs: ((cpu.user + cpu.system) * 1000) / clockTicks,
    activeCpu,
    userMs: (cpu.user * 1000) / clockTicks,
    systemMs: (cpu.system * 1000) / clockTicks,
    pss: r.pssKiB / 1024,
    rss: r.rssKiB / 1024,
    swap: r.swapPssKiB / 1024,
    launch: r.launchMs,
    lag,
  }
}
export function androidStats(report, name) {
  const records = report.runs.filter((r) => r.name === name)
  const rows = records.map((r) => runStats(r, report.clockTicks))
  const values = (key) => rows.map((row) => row[key])
  const med = (key) => median(values(key))
  const sum = (key) => values(key).reduce((a, b) => a + b, 0)
  const intervals = records.flatMap((r) => presentationStats(r).intervals)
  return {
    name,
    rows,
    summary: {
      rounds: rows.length,
      n: intervals.length,
      apk: report.apks[name].bytes / 1048576,
      fps: med('fps'),
      fpsMin: Math.min(...values('fps')),
      fpsMax: Math.max(...values('fps')),
      p95: med('p95'),
      p99: med('p99'),
      p95Worst: Math.max(...values('p95')),
      pooledP50: quantile(intervals, 0.5),
      pooledP95: quantile(intervals, 0.95),
      pooledP99: quantile(intervals, 0.99),
      worst: Math.max(...values('max')),
      slow: sum('slow'),
      slowMedian: med('slow'),
      slowPct: (sum('slow') * 100) / intervals.length,
      span: med('span'),
      fullSlow: sum('fullSlow'),
      fullCount: sum('fullCount'),
      fullWorst: Math.max(...values('fullMax')),
      cpuMs: med('cpuMs'),
      activeCpu: med('activeCpu'),
      userMs: med('userMs'),
      systemMs: med('systemMs'),
      pss: med('pss'),
      rss: med('rss'),
      launch: med('launch'),
      lag: Math.max(...values('lag')),
    },
  }
}

// Remove the same whole round from all peers in turn. Keep the original
// statistics untouched and re-pool actual intervals, never round percentiles.
export function scrollSensitivity(report) {
  const groups = new Map()
  for (const run of report.runs) {
    assert.ok(Number.isInteger(run.round) && run.round > 0 && names.includes(run.name))
    const group = groups.get(run.round) ?? new Map()
    assert.ok(!group.has(run.name), 'Repeated peer within a round')
    group.set(run.name, presentationStats(run))
    groups.set(run.round, group)
  }
  const rounds = [...groups.keys()].sort((a, b) => a - b)
  for (const [i, round] of rounds.entries()) {
    assert.equal(round, i + 1)
    assert.equal(groups.get(round).size, names.length, 'Incomplete round')
  }
  if (rounds.length < 2) return []
  return rounds.map((omitted) => ({
    omitted,
    stats: Object.fromEntries(
      names.map((name) => {
        const remaining = rounds.filter((r) => r !== omitted).map((r) => groups.get(r).get(name))
        const intervals = remaining.flatMap((s) => s.intervals)
        return [
          name,
          {
            omittedSlow: groups.get(omitted).get(name).slow,
            n: intervals.length,
            p95Ms: median(remaining.map((s) => s.p95)),
            pooledP99Ms: quantile(intervals, 0.99),
          },
        ]
      }),
    ),
  }))
}

// Separate two-build pilot. Keep the original install order and each independent
// runner's timing data. Never splice these records into the four-way trial.
export function paceStats({ proof, records }) {
  assert.equal(records.length, 16)
  const { fifo, paced } = proof
  assert.deepEqual(Object.keys(fifo.files).sort(), Object.keys(paced.files).sort())
  const differences = Object.keys(fifo.files).filter((k) => fifo.files[k] !== paced.files[k])
  assert.deepEqual(differences, ['lib/arm64-v8a/libsinex.so'])
  assert.deepEqual(proof.differences, differences)
  const sets = { fifo: [], paced: [] }
  const first = records[0].sample
  for (const [i, { name, pair, sample }] of records.entries()) {
    assert.equal(name, ['fifo', 'paced', 'paced', 'fifo'][i % 4])
    assert.equal(pair, Math.floor(i / 2) + 1)
    assert.ok(sample.virtual && sample.completed && sample.runs.length === 1)
    if (i) assert.ok(Date.parse(sample.started) >= Date.parse(records[i - 1].sample.completed))
    for (const k of ['model', 'sdk', 'display', 'density', 'clockTicks'])
      assert.equal(sample[k], first[k])
    assert.equal(sample.apks.sinex.sha256, proof[name].sha256)
    const r = sample.runs[0]
    assert.equal(r.name, 'sinex')
    assert.equal(r.refreshNs, first.runs[0].refreshNs)
    assert.equal(r.check.frames, 300)
    assert.equal(r.check.missing_cells, 0)
    assert.equal(r.check.no_visible_text, 0)
    assert.equal(r.screen.cards.length, 15)
    sets[name].push(r)
  }
  return Object.entries(sets).map(([name, runs]) => ({
    name,
    ...androidStats({ ...first, apks: records.find((r) => r.name === name).sample.apks, runs }, 'sinex')
      .summary,
    busy: median(runs.map((r) => r.host.busyPct)),
  }))
}

export function validateAndroid(report) {
  assert.ok(report.completed && Date.parse(report.completed) > Date.parse(report.started))
  assert.ok(report.clockTicks > 0 && report.density > 0)
  const rounds = report.runs.length / 4
  assert.ok(rounds > 0 && (rounds === 1 || rounds % 4 === 0))
  assert.deepEqual(
    report.warmups.map((r) => r.name),
    order(3),
  )
  assert.equal(new Set(names.map((n) => report.apks[n].sha256)).size, 4)
  for (const name of names) {
    assert.match(report.apks[name].sha256, /^[a-f0-9]{64}$/)
    assert.ok(report.apks[name].bytes > 0)
  }
  const first = report.warmups[0]
  const assessed = [...report.warmups, ...report.runs]
  for (let i = 0; i < assessed.length; i++) {
    const r = assessed[i]
    assert.equal(r.round, Math.floor(i / 4))
    assert.equal(r.name, order((r.round || 4) - 1)[i % 4])
    assert.equal(contentLayer(r.layer, r.name), r.layer)
    assert.equal(r.refreshNs, first.refreshNs)
    assert.ok(r.launchMs > 0 && r.pssKiB > 0 && r.rssKiB >= r.pssKiB)
    assert.equal(r.samples.length, r.overlaps.length + 1)
    assert.ok(r.samples[0].count < 125 && r.samples[0].count > 0)
    let count = r.samples[0].count
    r.overlaps.forEach((overlap, j) => {
      const a = r.samples[j],
        b = r.samples[j + 1]
      assert.ok(Number.isInteger(overlap) && overlap > 0 && overlap <= Math.min(count, b.count))
      assert.ok(b.atMs >= a.atMs && b.user >= a.user && b.system >= a.system && b.count <= 128)
      count += b.count - overlap
    })
    assert.equal(count, r.actualNs.length)
    assert.ok(r.samples.at(-1).atMs >= r.seenAt + 649)
    assert.ok(r.actualNs.every((s) => /^\d+$/.test(s)))
    assert.ok(presentationStats(r).intervals.length > 0)
    assert.match(r.pngSha256, /^[a-f0-9]{64}$/)
    assert.equal(r.screen.width, first.screen.width)
    assert.equal(r.screen.height, first.screen.height)
    assert.equal(r.screen.cards.length, first.screen.cards.length)
    assert.ok(r.screen.cards.length > 0)
    let max = 0
    r.screen.cards.forEach((card, j) => {
      const base = first.screen.cards[j]
      max = Math.max(max, Math.abs(base.top - card.top), Math.abs(base.bottom - card.bottom))
      assert.ok(card.ink.length === 2 && card.ink.every((v) => v > 40 * report.density ** 2))
    })
    assert.equal(max, r.edgeErrorPx)
    assert.ok(max <= 2)
    if (r.name === 'sinex') {
      assert.equal(r.check.frames, 300)
      assert.equal(r.check.step_px, 32)
      assert.equal(r.check.missing_cells, 0)
      assert.equal(r.check.no_visible_text, 0)
      assert.ok(r.check.checked_cells > 0)
    } else {
      assert.equal(r.check.steps, 330)
      if (r.name === 'nativeview') {
        assert.equal(r.check.checked, 1)
        assert.ok(Math.abs(r.check.scroll_px / report.density - 10528) < 1)
      } else {
        assert.equal(r.check.offset, 10528)
        if (r.name === 'flutter') assert.ok(r.check.builds >= 200)
      }
    }
  }
}
