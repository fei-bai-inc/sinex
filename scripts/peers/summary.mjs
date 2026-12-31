// Recompute a new run without the assumptions of the archived HTML report.
// Runs as a plain Node program, including in the local Android benchmark kit.
import { readFileSync } from 'node:fs'
import { validateAndroid, androidStats, labels, names, paceStats, scrollSensitivity } from './stats.mjs'
import { validateTouch, touchStats } from './touch-stats.mjs'
import { validateMini, miniStats, trialModes, trialLoads, miniLabels, isList } from './mini-stats.mjs'

const args = process.argv.slice(2)
const json = args.includes('--json')
const files = args.filter((a) => a !== '--json')
if (!files.length)
  files.push(
    ...['android', 'touch', 'wechat', 'douyin'].map((n) => 'docs/results/peers/' + n + '.json'),
  )

function summarize(r) {
  if (r.proof && r.records) {
    const device = r.records[0].sample
    return {
      task: 'pace',
      model: device.model,
      virtual: device.virtual,
      rounds: r.records.length / 2,
      description: '同一模拟器交替安装两种滚动调度。CPU 单位为毫秒，busy 为主机忙碌百分比。',
      rows: paceStats(r).map(({ name, fps, p95, p99, pooledP99, worst, cpuMs, busy }) => ({
        name,
        fps,
        p95,
        p99,
        pooledP99,
        worst,
        cpuMs,
        busy,
      })),
    }
  }
  if (r.trials) {
    validateMini(r, r.platform)
    const rows = []
    for (const cells of trialLoads(r))
      for (const mode of trialModes(r)) {
        const s = miniStats(r, mode, cells)
        rows.push({
          name: miniLabels[mode],
          ...(isList(r.experiment) ? { newRows: cells } : { cells }),
          n: s.n,
          p50Ms: s.p50,
          p95Ms: s.p95,
          ...(json ? { p95ByRoundMs: s.p95ByRound } : {}),
          p99Ms: s.p99,
          beforeMs: s.before,
          hostMs: s.host,
          jsonBytes: s.bytes,
        })
      }
    return {
      task: 'mini',
      platform: r.platform,
      clock: r.clock,
      size: r.size,
      rounds: r.rounds,
      experiment: r.experiment,
      description: isList(r.experiment)
        ? '虚拟列表换窗到 setData 回调。12 / 28 为进入窗口的新行数，传输字节取中位数。'
        : '开始更新到 setData 回调。提交前与回调等待取平均数。',
      rows,
    }
  }
  const info = {
    model: r.model,
    android: r.android,
    virtual: r.virtual,
    display: r.display,
    started: r.started,
    rounds: r.runs.length / 4,
    refreshHz: 1e9 / r.runs[0].refreshNs,
  }
  if (r.warmups) {
    validateAndroid(r)
    const rows = names.map((n) => {
      const s = androidStats(r, n).summary
      return {
        name: labels[n],
        fps: s.fps,
        p95Ms: s.p95,
        pooledP99Ms: s.pooledP99,
        slowPct: s.slowPct,
        maxMs: s.worst,
        cpuSec: s.cpuMs / 1000,
        pssMiB: s.pss,
        firstWindowMs: s.launch,
        apkMiB: s.apk,
      }
    })
    return {
      ...info,
      task: 'scroll',
      description: '滚动区间。P99、最长间隔和慢帧占比合并所有轮，其他指标取各轮中位数。',
      rows,
      ...(json ? { withoutRound: scrollSensitivity(r) } : {}),
    }
  }
  validateTouch(r)
  const rows = []
  for (const cells of [1, 24]) {
    for (const key of [...names, ...(r.control ? ['immediate'] : [])]) {
      const old = key === 'immediate'
      const s = touchStats(old ? r.control : r, old ? 'sinex' : key, cells)
      const name = old ? 'Sinex 立即重绘' : key === 'nativeview' ? 'Android Views' : labels[key]
      rows.push({
        name,
        cells,
        n: s.n,
        firstP50Ms: s.first50,
        lastP50Ms: s.p50,
        lastP95Ms: s.p95,
        lastP99Ms: s.p99,
        maxMs: s.max,
        multiFrame: s.multiple,
        over50Ms: s.over50,
      })
    }
  }
  return {
    ...info,
    task: 'touch',
    description: '从发送抬起事件到目标图层首帧和末帧。每轮去掉 4 次预热。',
    rows,
  }
}
const list = files.map((file) => ({ file, ...summarize(JSON.parse(readFileSync(file, 'utf8'))) }))
if (json) console.log(JSON.stringify(list, null, 2))
else
  for (const { file, description, rows, ...info } of list) {
    console.log(
      file,
      info.platform || (info.virtual ? 'Android 模拟器' : 'Android 设备') + ' · ' + info.model,
      info.rounds + ' 轮',
    )
    console.log(description)
    console.table(
      rows.map((r) =>
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? Number(v.toFixed(3)) : v]),
        ),
      ),
    )
  }
