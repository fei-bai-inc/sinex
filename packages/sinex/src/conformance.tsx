import { useState } from 'react'
import { Button, Checkbox, Row, Text, TextInput, View, WindowList } from './portable/components.js'
import { createSurface, DisplayList, type Adapter, type Frame, type Paint } from './renderer.js'

export type AdapterNode = Pick<
  Paint,
  'id' | 'role' | 'text' | 'label' | 'x' | 'y' | 'w' | 'h' | 'disabled' | 'checked' | 'placeholder'
>
export interface AdapterState {
  contentHeight: number
  nodes: readonly AdapterNode[]
}

function Form({ next }: { next: () => void }) {
  const [value, update] = useState('')
  const [title, submit] = useState('Sinex')
  const [done, check] = useState(false)
  const [reverse, flip] = useState(false)
  return (
    <View style={{ padding: 12.25, gap: 6 }}>
      <Row style={{ gap: 5 }}>
        {(reverse ? ['B', 'A'] : ['A', 'B']).map((k) => (
          <Text key={k}>{k}</Text>
        ))}
      </Row>
      <Text>{title}</Text>
      <Button onPress={() => flip(!reverse)}>Move</Button>
      <Checkbox checked={done} onChange={check} label="Ready" />
      <TextInput
        label="Name"
        placeholder="Start typing"
        value={value}
        onChangeText={update}
        onSubmitEditing={(s) => {
          submit(s)
          update('')
        }}
      />
      <Button disabled={title === 'Sinex'} onPress={next}>
        Next
      </Button>
    </View>
  )
}

/** The same app can run from a vendor page script or a bare renderer. */
export function AdapterProbe() {
  const [list, open] = useState(false)
  if (!list) return <Form next={() => open(true)} />
  return (
    <WindowList
      count={100000}
      rowHeight={40}
      blockSize={3}
      renderRow={(i) => <Text>{'Row ' + i}</Text>}
    />
  )
}
const actions = [
  { step: 'mount', type: 'mount', size: { width: 390, height: 600, scale: 2 } },
  { step: 'keyed reorder', type: 'press', label: 'Move' },
  { step: 'checkbox', type: 'press', label: 'Ready' },
  { step: 'edit', type: 'edit', label: 'Name', text: '你好 🌍' },
  { step: 'submit', type: 'submit', label: 'Name' },
  { step: 'resize', type: 'resize', size: { width: 620, height: 320, scale: 1.5 } },
  { step: 'list', type: 'press', label: 'Next' },
  { step: 'scroll forward', type: 'scroll', y: 240 },
  { step: 'jump to end', type: 'scroll', y: 4000000 - 320 },
  { step: 'scroll back', type: 'scroll', y: 0 },
  { step: 'unmount', type: 'unmount' },
] as const
export type ProbeAction = (typeof actions)[number]

/** Deterministic transactions produced by the actual reconciler. Useful for
 * replay in hosts implemented in other languages via encodeFrame(). */
export function adapterTrace() {
  const trace: { step: string; action: ProbeAction; frame: Frame; expected: AdapterState }[] = []
  const display = new DisplayList()
  let action: ProbeAction = actions[0]
  const surface = createSurface(
    {
      platform: 'conformance',
      commit(frame) {
        display.apply(frame)
        trace.push({ step: action.step, action, frame, expected: display.snapshot() })
      },
    },
    actions[0].size,
  )
  const find = (label: string) => [...display].find((n) => n.label === label)!.id
  for (const next of actions) {
    action = next
    const before = trace.length
    switch (next.type) {
      case 'mount':
        surface.render(<AdapterProbe />)
        break
      case 'press':
        surface.press(find(next.label))
        break
      case 'edit':
        surface.edit(find(next.label), next.text, 2)
        break
      case 'submit':
        surface.submit(find(next.label))
        break
      case 'resize':
        surface.resize(next.size)
        break
      case 'scroll':
        surface.scroll(next.y)
        break
      case 'unmount':
        surface.unmount()
        break
    }
    if (trace.length !== before + 1) throw new Error('Unexpected probe commits at ' + next.step)
  }
  return trace
}

const keys = [
  'id',
  'role',
  'text',
  'label',
  'x',
  'y',
  'w',
  'h',
  'disabled',
  'checked',
  'placeholder',
] as const
export function assertAdapterState(step: string, expected: AdapterState, actual: AdapterState) {
  function same(key: string, a: unknown, b: unknown) {
    if (a !== b)
      throw new Error(
        'Sinex adapter · ' +
          step +
          ' · ' +
          key +
          ' expected ' +
          JSON.stringify(a) +
          ', received ' +
          JSON.stringify(b),
      )
  }
  same('height', expected.contentHeight, actual.contentHeight)
  same('paint count', expected.nodes.length, actual.nodes.length)
  for (const [i, node] of expected.nodes.entries()) {
    for (const key of keys) same('nodes[' + i + '].' + key, node[key], actual.nodes[i]?.[key])
  }
}

/** Pass a fresh, unmounted adapter and a view of its retained state in logical
 * coordinates. read() may await a vendor setData callback or another host fence. */
export async function verifyAdapter(
  adapter: Adapter,
  read: () => AdapterState | Promise<AdapterState>,
) {
  let steps = 0,
    peakNodes = 0
  try {
    for (const { step, frame, expected } of adapterTrace()) {
      adapter.commit(frame)
      assertAdapterState(step, expected, await read())
      steps++
      peakNodes = Math.max(peakNodes, expected.nodes.length)
    }
    return { steps, peakNodes }
  } finally {
    adapter.dispose?.()
  }
}
