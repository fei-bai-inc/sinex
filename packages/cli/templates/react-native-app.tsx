import { useState } from 'react'
import { Button, StyleSheet, Text, View, useWindowDimensions } from 'react-native'

export default function App() {
  const [count, setCount] = useState(0)
  const { height } = useWindowDimensions()
  return (
    <View style={[styles.page, { minHeight: height }]}>
      <View style={styles.card}>
        <Text style={styles.title}>Hello, Sinex</Text>
        <Text>Count: {count}</Text>
        <Button title="Add one" onPress={() => setCount((value) => value + 1)} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: {
    backgroundColor: '#f5f7fb',
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    maxWidth: 420,
    gap: 18,
    padding: 24,
    borderRadius: 20,
    backgroundColor: 'white',
  },
  title: { fontSize: 30, fontWeight: '700' },
})
