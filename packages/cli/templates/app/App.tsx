import { useState } from 'react'
import { Button, Text, View, useViewport } from 'sinex'

export default function App() {
  const [count, setCount] = useState(0)
  const { height } = useViewport()
  return (
    <View style={{ height, background: '#f5f7fb', padding: 24, align: 'center', justify: 'center' }}>
      <View style={{ maxWidth: 420, gap: 18, padding: 24, radius: 20, background: '#ffffff' }}>
        <Text style={{ fontSize: 30, weight: 'bold' }}>Hello, Sinex</Text>
        <Text>{'Count: ' + count}</Text>
        <Button onPress={() => setCount((value) => value + 1)}>Add one</Button>
      </View>
    </View>
  )
}
