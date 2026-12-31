import { memo } from 'react'
import { Row, Text, View } from 'sinex'

export const value = (index: number, tick: number) => String(index * 200 + tick).padStart(4, '0')

const Cell = memo(function Cell({ index, text }: { index: number; text: string }) {
  return (
    <Text
      label={'Cell ' + index}
      style={{
        height: 44,
        flex: 1,
        radius: 9,
        background: '#e0f3ec',
        textAlign: 'center',
        fontSize: 15,
        color: '#124538',
        weight: 'bold',
      }}
    >
      {text}
    </Text>
  )
})

export function Grid({ cells, tick }: { cells: number; tick: number }) {
  return (
    <View style={{ padding: 16, gap: 6 }}>
      {Array.from({ length: 6 }, (_, row) => (
        <Row key={row} style={{ gap: 6, height: 44 }}>
          {Array.from({ length: 4 }, (_, col) => {
            const i = row * 4 + col
            return <Cell key={i} index={i} text={value(i, i < cells ? tick : 0)} />
          })}
        </Row>
      ))}
    </View>
  )
}
