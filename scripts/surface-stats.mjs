// AOSP FrameTracker::dumpStats emits desired present, actual present, and
// frame-ready timestamps (ns). The ring holds the most recent samples only.
export function presentation(text) {
  const [period, ...lines] = text.trim().split(/\r?\n/)
  const refreshNs = Number(period)
  if (!Number.isSafeInteger(refreshNs) || refreshNs <= 0)
    throw Error('Invalid SurfaceFlinger refresh period')
  const times = []
  for (const line of lines) {
    const [, stamp] = line.trim().split(/\s+/)
    if (!stamp || stamp === '0' || stamp === '9223372036854775807' || stamp === '-1') continue
    if (!/^\d+$/.test(stamp)) throw Error('Invalid presentation timestamp')
    const value = BigInt(stamp)
    if (times.length && value < times.at(-1)) throw Error('Unordered presentation timestamps')
    if (value !== times.at(-1)) times.push(value)
  }
  const points = times.slice(-121)
  if (points.length < 121) throw Error('Need 121 distinct present timestamps, got ' + points.length)
  const elapsed = points.slice(1).map((v, i) => Number(v - points[i]))
  const sorted = elapsed.slice().sort((a, b) => a - b)
  const pct = (p) => Number((sorted[Math.ceil(p * sorted.length) - 1] / 1000).toFixed(3))
  const median = sorted[59]
  if (median < refreshNs * 0.45 || median > refreshNs * 5) throw Error('Invalid timestamp scale')
  return {
    refreshNs,
    intervals: elapsed.length,
    elapsedMs: Number(points.at(-1) - points[0]) / 1e6,
    p50us: pct(0.5),
    p95us: pct(0.95),
    p99us: pct(0.99),
    maxUs: pct(1),
    over1_5Periods: elapsed.filter((v) => v > 1.5 * refreshNs).length,
    actualNs: points.map(String),
    intervalUs: elapsed.map((v) => v / 1000),
  }
}
