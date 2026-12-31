import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Text, View, useRuntime, SinexError } from 'sinex'
import type { Runtime } from 'sinex'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
})
const origin = () => (globalThis as typeof globalThis & { sinexProbeOrigin: string }).sinexProbeOrigin

async function check(runtime: Runtime, signal: AbortSignal) {
  const base = origin()
  const first = await runtime.invoke('http.request', { url: base + '/todos' }, { signal })
  if (
    first.status !== 200 ||
    first.headers['x-sinex'] !== 'query' ||
    JSON.parse(first.body).title !== '任务 🌊'
  )
    throw new Error('GET reply')
  const second = await runtime.invoke(
    'http.request',
    {
      method: 'POST',
      url: base + '/echo',
      body: first.body,
      headers: { 'Content-Type': 'application/json' },
    },
    { signal },
  )
  if (second.status !== 201 || second.body !== first.body) throw new Error('POST reply')
  const missing = await runtime.invoke('http.request', { url: base + '/missing' }, { signal })
  if (missing.status !== 404 || missing.body !== 'missing') throw new Error('status code')
  const control = new AbortController()
  const aborted = runtime.invoke('http.request', { url: base + '/abort' }, { signal: control.signal })
  control.abort()
  try {
    await aborted
    throw Error('did not cancel')
  } catch (e) {
    if (!(e instanceof SinexError) || e.code !== 'ABORTED') throw e
  }
  try {
    await runtime.invoke('http.request', { url: base + '/slow' }, { timeout: 25 })
    throw Error('did not time out')
  } catch (e) {
    if (!(e instanceof SinexError) || e.code !== 'TIMEOUT') throw e
  }
  if (runtime.platform === 'ios' || runtime.platform === 'android') {
    await runtime.invoke('http.request', {
      url: base + '/complete',
      method: 'POST',
      body: runtime.platform,
    })
  }
  return 'Query ready'
}

function Reader() {
  const runtime = useRuntime()
  const { data, error } = useQuery({
    queryKey: ['tasks'],
    queryFn: ({ signal }) => check(runtime, signal),
  })
  return (
    <Text>
      {error ? 'Probe failed ' + error.message + ' ' + String(error.cause) : (data ?? 'Loading')}
    </Text>
  )
}

export default function Query() {
  return (
    <QueryClientProvider client={client}>
      <View>
        <Reader />
        <Reader />
      </View>
    </QueryClientProvider>
  )
}
