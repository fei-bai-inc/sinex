// Independent mini-program used only by 'sinex probe'. No telemetry, app
// components or extension code. Measure one outstanding direct patch at a time.
import { memo } from 'react'
import { Button, Paragraph, Row, Text, View, useViewport, type Style } from 'sinex'
import { miniAdapter, miniViewport, type MiniAPI, type MiniHost, type MiniOptions } from 'sinex/mini'
import { readMiniState, type MiniState } from 'sinex/mini-testing'
import { createSurface, type Viewport as Size } from 'sinex/renderer'

const warmup = 12
const count = 100
const loads = [1, 24]
const deadline = 3000
type PageHost = MiniHost & { data: MiniState }
type Sample = { react: number; callback: number; total: number; bytes: number }
type Summary = ReturnType<typeof summarize>
const ink = '#142c28'
const secondary = '#5b716b'
const small: Style = { fontSize: 13, color: secondary, height: 19 }
const card: Style = { padding: 16, gap: 8, radius: 16, background: '#ffffff' }
const heading: Style = { fontSize: 18, weight: 'bold', color: ink, height: 25 }
const number: Style = {
  fontSize: 13,
  weight: 'bold',
  color: ink,
  height: 22,
  textAlign: 'end',
  flex: 1,
}

function summarize(cells: number, samples: Sample[]) {
  const quantiles = (field: keyof Sample) => {
    const values = samples.map((s) => s[field]).sort((a, b) => a - b)
    const at = (p: number) => Number(values[Math.ceil(p * values.length) - 1]!.toFixed(3))
    return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
  }
  return {
    cells,
    samples: samples.length,
    renderMs: quantiles('react'),
    setDataMs: quantiles('callback'),
    totalMs: quantiles('total'),
    jsonBytes: quantiles('bytes'),
  }
}
function Result({ result: r }: { result: Summary }) {
  return (
    <View style={card}>
      <Text style={heading}>{r.cells === 1 ? 'Single value' : '24 values'}</Text>
      <Row>
        <Text style={{ ...small, width: 72 }}>Time (ms)</Text>
        {['P50', 'P95', 'P99'].map((k) => (
          <Text key={k} style={{ ...number, color: secondary }}>
            {k}
          </Text>
        ))}
      </Row>
      {(
        [
          ['React', r.renderMs],
          ['setData', r.setDataMs],
          ['Total', r.totalMs],
        ] as const
      ).map(([key, q]) => (
        <Row key={key}>
          <Text style={{ ...small, width: 72 }}>{key}</Text>
          {[q.p50, q.p95, q.p99].map((value, i) => (
            <Text key={i} style={number}>
              {value.toFixed(2)}
            </Text>
          ))}
        </Row>
      ))}
      <Text style={small}>{r.jsonBytes.max + ' B peak patch'}</Text>
    </View>
  )
}
const value = (index: number, cells: number, tick: number) =>
  String(index * 200 + (index < cells ? tick : 0)).padStart(4, '0')
const Cell = memo(function Cell({ index, text, live }: { index: number; text: string; live: boolean }) {
  return (
    <Text
      label={'Cell ' + index}
      style={{
        flex: 1,
        textAlign: 'center',
        height: 36,
        radius: 9,
        background: live ? '#b4f5ce' : '#ffffff',
        color: ink,
        weight: 'bold',
        fontSize: 14,
      }}
    >
      {text}
    </Text>
  )
})
function Grid({ cells, tick }: { cells: number; tick: number }) {
  return (
    <View style={{ gap: 6 }}>
      {Array.from({ length: 6 }, (_, row) => (
        <Row key={row} style={{ gap: 6 }}>
          {Array.from({ length: 4 }, (_, col) => {
            const i = row * 4 + col
            return <Cell key={i} live={i < cells} index={i} text={value(i, cells, tick)} />
          })}
        </Row>
      ))}
    </View>
  )
}
interface Props {
  platform: string
  running: boolean
  message: string
  results: Summary[]
  tick: number
  start: () => void
}
function Screen({ platform, running, message, results, tick, start }: Props) {
  const { height } = useViewport()
  const done = results.length === loads.length
  const cells = loads[results.length] ?? 0
  return (
    <View style={{ minHeight: height, padding: 18, align: 'center', background: '#f1f5f1' }}>
      <View style={{ maxWidth: 480, gap: 14 }}>
        <Text style={{ ...small, weight: 'bold' }}>{'SINEX    /    ' + platform.toUpperCase()}</Text>
        <Text style={{ fontSize: 29, height: 38, weight: 'bold', color: ink }}>
          {done ? 'Test complete' : running ? 'Testing updates' : 'Device test'}
        </Text>
        {message ? (
          <View style={card}>
            <Paragraph style={{ fontSize: 15, color: '#9c421c' }}>{message}</Paragraph>
          </View>
        ) : null}
        {running ? (
          <Text style={heading}>{cells === 1 ? '1 / 2     Single value' : '2 / 2     24 values'}</Text>
        ) : done ? (
          results.map((r) => <Result key={r.cells} result={r} />)
        ) : (
          <View style={card}>
            <Text style={heading}>Two update sizes</Text>
            <Paragraph style={{ fontSize: 15, color: ink }}>
              Measure one value, then 24 together. Each test records 100 callbacks after 12 warmups.
            </Paragraph>
          </View>
        )}
        {!done && <Grid cells={cells} tick={tick} />}
        {!running && (
          <Button onPress={start} style={{ background: ink, height: 48, radius: 14 }}>
            {done ? 'Run again' : 'Run test'}
          </Button>
        )}
        <Paragraph style={{ fontSize: 13, color: secondary }}>
          {done
            ? 'Callback times include host work up to acknowledgement. They do not measure screen presentation. JSON is in the local console.'
            : 'Keep this page visible and still. No results are sent over the network.'}
        </Paragraph>
      </View>
    </View>
  )
}

function session(host: PageHost, platform: string, options: MiniOptions, initial: Size) {
  const highResolution = typeof performance !== 'undefined' && typeof performance.now === 'function'
  const now = highResolution ? () => performance.now() : () => Date.now()
  let size = initial
  let timer: ReturnType<typeof setTimeout> | undefined
  let results: Summary[] = []
  let samples: Sample[] = []
  let running = false
  let closed = false
  let pending: { start: number } | undefined
  let tick = 0
  let message = ''
  function render() {
    surface.render(<Screen {...{ platform, running, message, results, tick, start }} />)
  }
  function stop(error: string) {
    clearTimeout(timer)
    pending = undefined
    running = false
    tick = 0
    results = []
    samples = []
    message = error
    if (!closed) render()
  }
  function start() {
    if (running || closed) return
    running = true
    message = ''
    results = []
    samples = []
    tick = 0
    timer = setTimeout(step, 0)
  }
  function step() {
    tick++
    timer = setTimeout(
      () => stop('No setData callback within 3 seconds. Keep direct mode enabled.'),
      deadline,
    )
    pending = { start: now() }
    render()
  }
  function record(patch: Record<string, unknown>, start: number, sent: number, received: number) {
    if (!running || closed) return
    if (![start, sent, received].every(Number.isFinite) || sent < start || received < sent)
      return stop('The clock changed. Run the test again.')
    if (received - start >= deadline) return stop('Slow callback. Keep direct mode enabled.')
    const cells = loads[results.length]!
    // Read the actual page data, not the patch we attempted to send.
    try {
      const nodes = readMiniState(host.data).nodes.filter((n) => n.label.startsWith('Cell '))
      if (
        nodes.length !== 24 ||
        nodes.some((n, i) => n.label !== 'Cell ' + i || n.text !== value(i, cells, tick))
      )
        throw new Error('Unexpected values')
    } catch {
      return stop('Page data did not match the grid. Check data paths and try the plain format.')
    }
    if (tick > warmup) {
      // Only fixed ASCII digits change after warmup. JSON byte size is
      // calculated outside the timed interval and excludes host framing.
      const json = JSON.stringify(patch)
      if (/[^\x00-\x7f]/.test(json)) return stop('Unexpected patch contents.')
      samples.push({
        react: sent - start,
        callback: received - sent,
        total: received - start,
        bytes: json.length,
      })
    }
    if (samples.length === count) {
      results.push(summarize(cells, samples))
      samples = []
      tick = 0
    }
    if (results.length === loads.length) {
      running = false
      console.log(
        'SINEX_PROBE ' +
          JSON.stringify({
            version: 1,
            platform,
            format: options.dataFormat,
            clock: highResolution ? 'performance.now' : 'Date.now',
            size,
            warmup,
            results,
          }),
      )
      render()
    } else step()
  }
  const adapter = miniAdapter(
    {
      setData(patch) {
        if (closed) return
        const job = pending
        if (!job) return host.setData(patch)
        const sent = now()
        try {
          host.setData(patch, () => {
            if (job !== pending) return
            const received = now()
            pending = undefined
            clearTimeout(timer)
            // Even a synchronous callback must never reenter a React commit.
            timer = setTimeout(() => record(patch, job.start, sent, received), 0)
          })
        } catch {
          pending = undefined
          clearTimeout(timer)
          timer = setTimeout(
            () => stop('This host rejected setData with a callback. Keep direct mode enabled.'),
            0,
          )
        }
      },
    },
    platform,
    undefined,
    options,
  )
  const surface = createSurface(adapter, size)
  render()
  return {
    press(id: number) {
      if (!running) surface.press(id)
    },
    hide() {
      if (running) stop('Test paused. Run again in the foreground.')
    },
    resize(next: Size) {
      if (
        next.width === size.width &&
        next.height === size.height &&
        next.scale === size.scale &&
        next.bottomInset === size.bottomInset
      )
        return
      if (running) stop('The viewport changed. Run again at the new size.')
      size = next
      surface.resize(size)
    },
    close() {
      closed = true
      pending = undefined
      clearTimeout(timer)
      surface.unmount()
    },
  }
}

export default function probe(api: MiniAPI, platform: string, options: MiniOptions) {
  const sessions = new WeakMap<PageHost, ReturnType<typeof session>>()
  function size(change?: { windowWidth: number; windowHeight: number }) {
    const device = api.getWindowInfo?.() ?? api.getSystemInfoSync()
    return miniViewport(device, change, options.safeBottom)
  }
  return {
    data: { nodes: [], order: [], styles: [], height: 0, safeBar: 0, safePage: '' },
    onLoad(this: PageHost) {
      sessions.get(this)?.close()
      sessions.set(this, session(this, platform, options, size()))
    },
    tap(this: PageHost, event: { currentTarget: { dataset: { id: number | string } } }) {
      sessions.get(this)?.press(Number(event.currentTarget.dataset.id))
    },
    onResize(this: PageHost, event: { size?: { windowWidth: number; windowHeight: number } }) {
      sessions.get(this)?.resize(size(event.size))
    },
    onHide(this: PageHost) {
      sessions.get(this)?.hide()
    },
    onUnload(this: PageHost) {
      sessions.get(this)?.close()
      sessions.delete(this)
    },
  }
}
