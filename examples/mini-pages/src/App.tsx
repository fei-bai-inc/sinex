import { useState, useCallback, useMemo } from 'react'
import { Text, View, Row, WindowList, Button, createRowLayout, useRuntime, useViewport } from 'sinex'
import { colors, detail, ink, notice, paper } from './palette'

export default function App() {
  const runtime = useRuntime()
  const { height } = useViewport()
  const [filter, setFilter] = useState(0)
  const [error, setError] = useState('')
  const items = useMemo(
    () => colors.map((_, i) => i).filter((i) => !filter || colors[i]![3] === (filter === 2)),
    [filter],
  )
  const layout = useMemo(() => createRowLayout(items.length, (i) => (i === 0 ? 154 : 98)), [items])
  const renderRow = useCallback(
    (row: number) => {
      const i = items[row]!
      const [name, en, hex, dark] = colors[i]!
      const color = dark ? paper : ink
      const open = () => {
        setError('')
        runtime
          .invoke('page.push', { path: detail, query: { id: String(i) } })
          .catch((e) => setError(notice(e)))
      }
      return (
        <View
          style={{
            background: hex,
            height: layout.heightAt(row) - 8,
            radius: 16,
            padding: 18,
            justify: 'between',
          }}
          label={'查看' + name}
          onPress={open}
        >
          <Row>
            <Text label="" style={{ fontSize: 20, weight: 'bold', color }}>
              {name}
            </Text>
            <Text label="" style={{ textAlign: 'end', fontSize: 13, color }}>
              {hex}
            </Text>
          </Row>
          <Text label="" style={{ fontSize: 14, color }}>
            {en}
          </Text>
        </View>
      )
    },
    [items, layout, runtime],
  )
  return (
    <View style={{ background: paper, minHeight: height, padding: 20, gap: 16 }}>
      <Row>
        <Text style={{ fontSize: 32, weight: 'bold', color: ink }}>色谱</Text>
        <Text style={{ fontSize: 14, textAlign: 'end', color: ink }}>{items.length + ' 色'}</Text>
      </Row>
      <Row style={{ gap: 8 }}>
        {['全部', '浅色', '深色'].map((name, i) => (
          <Button
            key={name}
            onPress={() => setFilter(i)}
            style={{
              background: filter === i ? ink : '#EBEAE4',
              color: filter === i ? paper : ink,
              radius: 22,
              height: 44,
            }}
          >
            {name}
          </Button>
        ))}
      </Row>
      {error && <Text>{error}</Text>}
      <WindowList layout={layout} renderRow={renderRow} itemKey={(i) => items[i]!} blockSize={3} />
    </View>
  )
}
