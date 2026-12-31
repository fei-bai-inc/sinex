import { createBox, createText, createTheme } from '@shopify/restyle'
import { StyleSheet } from 'react-native'
export const theme = createTheme({
  colors: {
    paper: '#f4f5f1',
    surface: '#ffffff',
    ink: '#162621',
    muted: '#66746d',
    chalk: '#bccac2',
    track: '#31453d',
    lime: '#c4fa77',
    mint: '#98e2c9',
    clay: '#ffb07d',
    lilac: '#c3bbff',
  },
  spacing: { tiny: 3, xs: 6, sm: 10, md: 14, lg: 20, xl: 28 },
  borderRadii: { sm: 6, md: 12, lg: 20, pill: 32 },
  breakpoints: { phone: 0, tablet: 640 },
  textVariants: { defaults: { color: 'ink', fontSize: 15 } },
})
export const Box = createBox<typeof theme>()
export const Text = createText<typeof theme>()
export const styles = StyleSheet.create({
  amount: {
    width: 78,
    textAlign: 'right',
    fontWeight: 'bold',
    fontSize: 15,
    lineHeight: 22,
    color: theme.colors.ink,
  },
  unit: {
    width: 65,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#e4e9e0',
    justifyContent: 'center',
  },
  search: {
    height: 44,
    borderRadius: 12,
    backgroundColor: 'white',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#dce1d9',
    fontSize: 15,
    color: '#162621',
  },
})

const places = ['River loop', 'Hill repeats', 'Beacon trail', 'Lakeside', 'East park', 'Market square']
const kinds = ['Easy', 'Tempo', 'Long', 'Easy', 'Easy', 'Tempo'] as const
export const hues = { Easy: 'mint', Tempo: 'clay', Long: 'lilac' } as const
export const week = [5.4, 0, 8.6, 4.2, 6.1, 0, 12.1]
export const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const log = Array.from({ length: 84 }, (_, i) => {
  const j = (i + 2) % places.length
  const kind = kinds[j]!
  const km =
    i < 5 ? [12.1, 6.1, 4.2, 8.6, 5.4][i]! : 3 + ((i * 37) % 48) / 10 + (kind === 'Long' ? 7 : 0)
  return {
    id: String(i + 1),
    place: places[j]!,
    kind,
    km,
    minutes: Math.round(km * (kind === 'Tempo' ? 4.8 : 5.5)),
  }
})
export type Run = (typeof log)[number]
export const metric = (_: unknown, index: number) => ({ length: 76, offset: index * 76, index })
