import { cpus, loadavg } from 'node:os'

// Record only aggregate usage on the host. This observes contention, never
// filters measurements or queries the user's other applications.
function snapshot() {
  const list = cpus()
  let idle = 0,
    total = 0
  for (const core of list) {
    idle += core.times.idle
    for (const t of Object.values(core.times)) total += t
  }
  return { idle, total, cores: list.length, load1: loadavg()[0] }
}
export function hostMeter() {
  const a = snapshot()
  return () => {
    const b = snapshot(),
      total = b.total - a.total
    if (!a.cores || a.cores !== b.cores || total <= 0) return null
    return {
      cores: a.cores,
      busyPct: Number((100 * (1 - (b.idle - a.idle) / total)).toFixed(2)),
      load1Start: a.load1,
      load1End: b.load1,
    }
  }
}
