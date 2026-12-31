import React, { memo, useState } from 'react'
import { AppRegistry, Text, View, Pressable, StyleSheet } from 'react-native'

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16, gap: 6, backgroundColor: '#ffffff' },
  row: { flexDirection: 'row', height: 44, gap: 6 },
  block: { flex: 1, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  button: { backgroundColor: '#123e34' },
  text: { fontFamily: 'ManropeBold', fontSize: 15, includeFontPadding: false, color: '#124538' },
  label: { color: '#ffffff' },
})

const Cell = memo(function Cell({ index, n }) {
  return (
    <View style={[styles.block, { backgroundColor: n % 2 ? '#b7d6fa' : '#e0f3ec' }]}>
      <Text allowFontScaling={false} style={styles.text}>
        {String(index * 200 + n).padStart(4, '0')}
      </Text>
    </View>
  )
})
function TouchGrid() {
  const [single, setSingle] = useState(0)
  const [all, setAll] = useState(0)
  return (
    <View style={styles.page}>
      {Array.from({ length: 6 }, (_, row) => (
        <View key={row} style={styles.row}>
          {Array.from({ length: 4 }, (_, col) => {
            const i = 4 * row + col
            return <Cell key={i} index={i} n={all + (i === 0 ? single : 0)} />
          })}
        </View>
      ))}
      <View style={styles.row}>
        <Pressable style={[styles.block, styles.button]} onPress={() => setSingle((s) => s + 1)}>
          <Text allowFontScaling={false} style={[styles.text, styles.label]}>
            Update 1
          </Text>
        </Pressable>
        <Pressable style={[styles.block, styles.button]} onPress={() => setAll((s) => s + 1)}>
          <Text allowFontScaling={false} style={[styles.text, styles.label]}>
            Update 24
          </Text>
        </Pressable>
      </View>
    </View>
  )
}
AppRegistry.registerComponent('Catalog', () => TouchGrid)
