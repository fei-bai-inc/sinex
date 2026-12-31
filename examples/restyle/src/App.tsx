// This file imports React, Restyle and React Native only. No host branches.
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { ThemeProvider } from '@shopify/restyle'
import { FlatList, Pressable, Text as NativeText, TextInput, useWindowDimensions } from 'react-native'

import { Box, Text, theme, styles, hues, week, days, log, metric, type Run } from './training'

const Units = createContext({ miles: false, toggle: () => {} })
function UnitProvider({ children }: { children: ReactNode }) {
  const [miles, setMiles] = useState(false)
  return (
    <Units.Provider value={{ miles, toggle: () => setMiles((v) => !v) }}>{children}</Units.Provider>
  )
}
function UnitButton() {
  const { miles, toggle } = useContext(Units)
  return (
    <Pressable style={styles.unit} accessibilityLabel="Change units" onPress={toggle}>
      <Text textAlign="center" fontWeight="bold" numberOfLines={1} ellipsizeMode="clip" lineHeight={22}>
        {miles ? 'MI' : 'KM'}
      </Text>
    </Pressable>
  )
}
function Total() {
  const { miles } = useContext(Units)
  return (
    <Text
      numberOfLines={1}
      ellipsizeMode="clip"
      color="lime"
      fontWeight="bold"
      fontSize={38}
      lineHeight={48}
    >
      {format(
        week.reduce((n, v) => n + v, 0),
        miles,
      )}
    </Text>
  )
}

function format(km: number, miles: boolean) {
  return (miles ? km / 1.609344 : km).toFixed(1) + (miles ? ' mi' : ' km')
}
function Distance({ km }: { km: number }) {
  const { miles } = useContext(Units)
  return (
    <NativeText numberOfLines={1} ellipsizeMode="clip" style={styles.amount}>
      {format(km, miles)}
    </NativeText>
  )
}
function renderRun({ item }: { item: Run }) {
  return (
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
      <Distance km={item.km} />
    </Box>
  )
}
function TrainingLog() {
  const { height } = useWindowDimensions()
  const [query, setQuery] = useState('')
  const results = useMemo(() => {
    const search = query.trim().toLowerCase()
    return log.filter((r) => (r.place + ' ' + r.kind).toLowerCase().includes(search))
  }, [query])
  return (
    <Box minHeight={height} backgroundColor="paper" alignItems="center">
      <Box maxWidth={720} padding={{ phone: 'md', tablet: 'xl' }} gap="md">
        <Box flexDirection="row" alignItems="center" gap="md" height={48}>
          <Text fontWeight="bold" fontSize={26} flex={1}>
            Training log
          </Text>
          <UnitButton />
        </Box>
        <Box backgroundColor="ink" padding="lg" borderRadius="lg" gap="xs">
          <Text color="chalk" fontSize={13}>
            This week
          </Text>
          <Total />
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
          renderItem={renderRun}
          ListEmptyComponent={Empty}
        />
      </Box>
    </Box>
  )
}
function Empty() {
  return <Text color="muted">No matching runs.</Text>
}
export default function App() {
  return (
    <ThemeProvider theme={theme}>
      <UnitProvider>
        <TrainingLog />
      </UnitProvider>
    </ThemeProvider>
  )
}
