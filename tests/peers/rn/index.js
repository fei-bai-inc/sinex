import React, { memo, useCallback, useEffect, useState } from 'react'
import { AppRegistry, FlatList, Text, View, useWindowDimensions, StyleSheet } from 'react-native'

// Only indices are resident. Labels are created lazily by mounted rows.
const data = Array.from({ length: 100000 }, (_, i) => i)
const keyExtractor = (index) => String(index)
const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: '#f5f7fb' },
  slot: { height: 52 },
  card: {
    height: 50,
    paddingHorizontal: 14,
    backgroundColor: '#ffffff',
    borderRadius: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: { fontSize: 15, includeFontPadding: false, color: '#141b2a', fontFamily: 'ManropeBold' },
  detail: { fontSize: 15, includeFontPadding: false, color: '#606d83', fontFamily: 'Manrope' },
})
const RecordCard = memo(function RecordCard({ index }) {
  return (
    <View style={styles.slot}>
      <View style={styles.card}>
        <Text allowFontScaling={false} style={styles.title}>
          {'Record ' + (index + 1)}
        </Text>
        <Text allowFontScaling={false} style={styles.detail}>
          {'ID ' + String(index + 1).padStart(6, '0')}
        </Text>
      </View>
    </View>
  )
})
// The native content view can be tall enough to scroll before JS receives
// its layout events. Do not start until FlatList has mounted a cell *beyond*
// the initial 19, demonstrating that JS virtualization has started.
function FirstPrefetch({ mounted }) {
  useEffect(() => {
    mounted(true)
  }, [mounted])
  return <RecordCard index={19} />
}
function Catalog() {
  const pad = useWindowDimensions().width < 380 ? 14 : 22
  const [ready, setReady] = useState(false)
  const renderItem = useCallback(
    ({ item }) => (item === 19 ? <FirstPrefetch mounted={setReady} /> : <RecordCard index={item} />),
    [],
  )
  return (
    <FlatList
      testID={ready ? 'prefetched' : 'initial'}
      style={styles.list}
      contentContainerStyle={{ paddingHorizontal: pad }}
      ListHeaderComponent={<View style={{ height: pad + 126 }} />}
      data={data}
      getItemLayout={(_, index) => ({ index, length: 52, offset: pad + 126 + 52 * index })}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      initialNumToRender={19}
      windowSize={5}
      maxToRenderPerBatch={12}
      updateCellsBatchingPeriod={16}
      removeClippedSubviews
      showsVerticalScrollIndicator={false}
    />
  )
}
AppRegistry.registerComponent('Catalog', () => Catalog)
