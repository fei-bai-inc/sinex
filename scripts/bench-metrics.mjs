import { strict as assert } from 'node:assert'
export function metrics(text) {
  return Object.fromEntries(
    [...text.matchAll(/\b([a-z0-9_]+)=(\d+)\b/g)].map(([, name, n]) => [name, Number(n)]),
  )
}
export function parseScroll(result, repaint = false, jumps = false) {
  const gpu = result.match(/^renderer=(.*)$/m)?.[1]
  const scroll = metrics(result)
  const firstSubmitMs = scroll.first_submit_us / 1000
  const intervalsUs = JSON.parse(result.match(/intervals_us=(\[[^\n]*\])/)?.[1] ?? '[]')
  assert.ok(gpu && firstSubmitMs > 0, 'Missing device and startup timing')
  assert.equal(intervalsUs.length, 300)
  assert.equal(scroll.frames, 300)
  assert.equal(scroll.jumps ?? 0, jumps ? 25 : 0, 'Wrong benchmark variant')
  assert.ok(scroll.mesh_bytes > 0)
  if (repaint) assert.equal(scroll.reused_frames, 0, 'Control run must repaint every frame')
  else
    assert.ok(
      scroll.reused_frames >= 240,
      'At least 80% of the measured frames should reuse the retained mesh',
    )
  assert.equal(scroll.no_visible_text, 0)
  assert.ok(scroll.checked_cells > 0)
  assert.equal(scroll.missing_cells, 0)
  assert.ok(
    scroll.scroll_notifications > 0 && scroll.scroll_notifications <= (jumps ? 55 : 30),
    'scrolls should wake JS only near a block crossing',
  )
  assert.ok(scroll.peak_nodes < 200 && scroll.commits > 0 && scroll.commits < (jumps ? 55 : 30))
  if (jumps) {
    assert.ok(scroll.commits >= scroll.jumps)
    const times = JSON.parse(result.match(/jump_times_us=(\[[^\n]*\])/)?.[1] ?? '[]')
    assert.equal(times.length, scroll.jumps)
    const jumpTimings = times.map(([workerUs, deliveryUs], i) => ({
      workerUs,
      deliveryUs,
      intervalUs: intervalsUs[i * 12],
    }))
    for (const item of jumpTimings) {
      assert.ok(item.workerUs > 0 && item.deliveryUs >= 0)
      assert.ok(item.intervalUs + 2 >= item.workerUs + item.deliveryUs)
    }
    return { gpu, firstSubmitMs, scroll, intervalsUs, jumpTimings }
  }
  return { gpu, firstSubmitMs, scroll, intervalsUs }
}
