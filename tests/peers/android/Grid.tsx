import { memo, useState } from 'react'
import { Button, Row, Text, View } from 'sinex'

const Cell = memo(function Cell({ index, n }: { index: number; n: number }) {
  return (
    <Text
      style={{
        flex: 1,
        height: 44,
        radius: 9,
        background: n % 2 ? '#b7d6fa' : '#e0f3ec',
        color: '#124538',
        textAlign: 'center',
        fontSize: 15,
        weight: 'bold',
      }}
    >
      {String(index * 200 + n).padStart(4, '0')}
    </Text>
  )
})

export default function TouchGrid() {
  const [single, setSingle] = useState(0)
  const [all, setAll] = useState(0)
  const button = { flex: 1, height: 44, radius: 9, background: '#123e34' } as const
  return (
    <View style={{ padding: 16, gap: 6, background: '#ffffff' }}>
      {Array.from({ length: 6 }, (_, row) => (
        <Row key={row} style={{ height: 44, gap: 6 }}>
          {Array.from({ length: 4 }, (_, col) => {
            const i = 4 * row + col
            return <Cell key={i} index={i} n={all + (i === 0 ? single : 0)} />
          })}
        </Row>
      ))}
      <Row style={{ height: 44, gap: 6 }}>
        <Button style={button} onPress={() => setSingle((s) => s + 1)}>
          Update 1
        </Button>
        <Button style={button} onPress={() => setAll((s) => s + 1)}>
          Update 24
        </Button>
      </Row>
    </View>
  )
}
