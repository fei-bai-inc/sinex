import {
  TextInput,
  View,
  WindowList,
  Text,
  createRuntime,
  createRowLayout,
  type Runtime,
  type Transport,
} from 'sinex'
import { defineConfig, type MiniProgram } from '@sinex/cli'
import { createFrameQueue, DisplayList, type Adapter } from 'sinex/renderer'
import type { MiniExtension, MiniAPI } from 'sinex/mini'

declare module 'sinex/runtime' {
  interface Operations {
    'example.echo': [{ text: string }, { echo: string }]
  }
}

const consumer = new DisplayList()
export const deferredHost: Adapter = {
  platform: 'panel',
  ...createFrameQueue((frame, ack, sourceRevision) => {
    const original: number = sourceRevision
    if (original < frame.revision) throw Error('Invalid delivery order')
    consumer.apply(frame)
    ack()
  }),
}

export async function extension(transport: Transport) {
  const runtime: Runtime = createRuntime(transport)
  const response = await runtime.invoke('example.echo', { text: 'app-specific' })
  await runtime.invoke('page.push', { path: '/pages/detail/index', query: { key: 'one' } })
  // @ts-expect-error query values must be strings
  await runtime.invoke('page.replace', { path: '/pages/home', query: { id: 1 } })
  const result: string = response.echo
  // @ts-expect-error the extension method requires a string
  await runtime.invoke('example.echo', { text: 12 })
  // @ts-expect-error unknown device methods must be declared
  await runtime.invoke('device.typo', {})
  // @ts-expect-error a storage read may return null
  const certain: string = await runtime.invoke('storage.get', { key: 'none' })
  return { result, certain }
}

export const pageMethods: MiniExtension<MiniAPI & { echo(s: string): string }> = ({ api, query }) => ({
  methods: {
    'example.echo': ({ text }, { signal, platform }) => {
      if (signal.aborted) throw signal.reason
      return { echo: api.echo((query.prefix ?? platform) + text) }
    },
    // @ts-expect-error the response must be a string or null
    'storage.get': () => 13,
  },
})

export const form = (
  <View style={{ padding: 12 }}>
    <TextInput label="Name" value="" onChangeText={(value) => value.trim()} />
    <WindowList count={10} rowHeight={40} renderRow={(index) => <Text>{index + 1}</Text>} />
    <WindowList layout={createRowLayout(10, (i) => i + 42)} renderRow={(i) => <Text>{i}</Text>} />
  </View>
)
// @ts-expect-error the editor needs a label for accessibility
export const unlabelled = <TextInput value="" onChangeText={() => {}} />
// @ts-expect-error portable components require logical units
export const invalidWidth = <View style={{ width: '100vw' }} />
export const invalidList = (
  // @ts-expect-error a measured list supplies its own count
  <WindowList count={2} layout={createRowLayout([48, 46])} renderRow={() => null} />
)
// @ts-expect-error adapters need a commit handler
export const invalidAdapter: Adapter = {}
// @ts-expect-error dialects must declare their markup file extension
export const dialect: MiniProgram = {
  name: 'test',
  api: 'test',
  directive: 'test',
  stylesheet: 'css',
  tap: 'bindtap',
}
export const example = defineConfig({
  id: 'dev.app',
  name: 'Example',
  miniPages: [{ path: 'pages/detail/index', entry: 'src/detail.tsx' }],
  mini: {
    sample: {
      setDataMode: 'coalesce',
      extension: 'src/extend.ts',
      pages: [{ path: 'pages/share/index' }],
    },
  },
  plugins: [
    {
      name: 'edge',
      async build({ bundle }) {
        await bundle('start(App)')
      },
    },
  ],
  miniPrograms: [
    {
      name: 'sample',
      api: 'sx',
      directive: 'x',
      markup: 'xml',
      stylesheet: 'css',
      tap: 'tap',
      loop: 'in',
    },
  ],
})
