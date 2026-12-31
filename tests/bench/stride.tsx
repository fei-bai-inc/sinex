// Control for bench:restyle. A changed unit re-renders the whole row and its wrapping labels.
// This file imports React, Restyle and React Native only. No host branches.
import { useCallback, useMemo, useState } from 'react'
import { ThemeProvider } from '@shopify/restyle'
import { FlatList, Pressable, TextInput, useWindowDimensions } from 'react-native'

import {
  Box,
  Text,
  theme,
  styles,
  hues,
  week,
  days,
  log,
  metric,
  type Run,
} from '../../examples/restyle/src/training'

function TrainingLog() {
  const { height } = useWindowDimensions()
  const [miles, setMiles] = useState(false)
  const [query, setQuery] = useState('')
  const results = useMemo(() => {
    const search = query.trim().toLowerCase()
    return log.filter((r) => (r.place + ' ' + r.kind).toLowerCase().includes(search))
  }, [query])
  const unit = miles ? 'mi' : 'km'
  const distance = useCallback((km: number) => (miles ? km / 1.609344 : km).toFixed(1), [miles])
  const renderItem = useCallback(
    ({ item }: { item: Run }) => (
      <Box
        backgroundColor="surface"
        height={68}
        flexDirection="row"
        alignItems="center"
        gap="md"
        paddingHorizontal="md"
        borderRadius="md"
      >
        <Box width={6} height={34} borderRadius="sm" backgroundColor={hues[item.kind]} />
        <Box flex={1} gap="tiny">
          <Text fontWeight="bold" numberOfLines={1}>
            {item.place}
          </Text>
          <Text fontSize={12} color="muted">
            {item.kind} · {item.minutes} min
          </Text>
        </Box>
        <Text width={78} textAlign="right" fontWeight="bold">
          {distance(item.km)} {unit}
        </Text>
      </Box>
    ),
    [distance, unit],
  )
  return (
    <Box minHeight={height} backgroundColor="paper" alignItems="center">
      <Box maxWidth={720} padding={{ phone: 'md', tablet: 'xl' }} gap="md">
        <Box flexDirection="row" alignItems="center" gap="md" height={48}>
          <Text fontWeight="bold" fontSize={26} flex={1}>
            Training log
          </Text>
          <Pressable
            style={styles.unit}
            accessibilityLabel="Change units"
            onPress={() => setMiles((v) => !v)}
          >
            <Text textAlign="center" fontWeight="bold">
              {miles ? 'MI' : 'KM'}
            </Text>
          </Pressable>
        </Box>
        <Box backgroundColor="ink" padding="lg" borderRadius="lg" gap="xs">
          <Text color="chalk" fontSize={13}>
            This week
          </Text>
          <Text color="lime" fontWeight="bold" fontSize={38} lineHeight={48}>
            {distance(week.reduce((n, v) => n + v, 0))} {unit}
          </Text>
          <Box flexDirection="row" gap="sm">
            {week.map((km, i) => (
              <Box key={i} gap="xs">
                <Box height={72} justifyContent="flex-end" backgroundColor="track" borderRadius="sm">
                  <Box height={Math.round((km * 72) / 12.1)} backgroundColor="lime" borderRadius="sm" />
                </Box>
                <Text textAlign="center" color="chalk" fontSize={11}>
                  {days[i]!}
                </Text>
              </Box>
            ))}
          </Box>
        </Box>
        <Box gap="sm">
          <Text fontSize={17} fontWeight="bold">
            {results.length} {results.length === 1 ? 'activity' : 'activities'}
          </Text>
          <TextInput
            accessibilityLabel="Search runs"
            placeholder="Search by route or effort"
            value={query}
            autoCorrect={false}
            onChangeText={setQuery}
            style={styles.search}
          />
        </Box>
        <FlatList
          data={results}
          getItemLayout={metric}
          renderItem={renderItem}
          ListEmptyComponent={<Text color="muted">No matching runs.</Text>}
        />
      </Box>
    </Box>
  )
}
export default function App() {
  return (
    <ThemeProvider theme={theme}>
      <TrainingLog />
    </ThemeProvider>
  )
}
