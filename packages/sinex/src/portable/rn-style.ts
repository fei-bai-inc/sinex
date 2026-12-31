import type { Align, Color, Style } from './protocol.js'

// Some design systems index a complete set of property names (TextStyle[Key],
// FlexStyle[Key]). Keep the unavailable ones addressable but unassignable.
type Unsupported<K extends string> = { [P in K]?: never }
type Main = 'flex-start' | 'center' | 'flex-end'
export interface FlexStyle extends Unsupported<
  | 'minWidth'
  | 'maxHeight'
  | 'overflow'
  | 'aspectRatio'
  | 'alignContent'
  | 'alignSelf'
  | 'flexBasis'
  | 'flexShrink'
  | 'flexWrap'
  | 'position'
  | 'top'
  | 'left'
  | 'right'
  | 'bottom'
  | 'start'
  | 'end'
> {
  width?: number
  height?: number
  minHeight?: number
  maxWidth?: number
  padding?: number
  paddingHorizontal?: number
  paddingVertical?: number
  gap?: number
  rowGap?: number
  columnGap?: number
  flexDirection?: 'row' | 'column'
  alignItems?: Main
  justifyContent?: Main | 'space-between'
  flex?: number
  flexGrow?: number
}
export interface ViewStyle
  extends
    FlexStyle,
    Unsupported<
      | 'borderTopWidth'
      | 'borderBottomWidth'
      | 'borderRightWidth'
      | 'borderLeftWidth'
      | 'borderStartWidth'
      | 'borderEndWidth'
      | 'shadowOffset'
      | 'shadowRadius'
      | 'shadowOpacity'
      | 'elevation'
      | 'opacity'
      | 'shadowColor'
    > {
  display?: 'flex' | 'none'
  borderStyle?: 'solid'
  borderWidth?: number
  borderRadius?: number
  backgroundColor?: string
  borderColor?: string
}
export interface TextStyle
  extends
    ViewStyle,
    Unsupported<
      | 'fontFamily'
      | 'fontStyle'
      | 'includeFontPadding'
      | 'fontVariant'
      | 'letterSpacing'
      | 'textAlignVertical'
      | 'textDecorationLine'
      | 'textDecorationStyle'
      | 'textTransform'
      | 'verticalAlign'
      | 'writingDirection'
      | 'textShadowOffset'
      | 'textShadowRadius'
    > {
  color?: string
  fontSize?: number
  fontWeight?: 'normal' | 'bold' | '400' | '700' | 400 | 700
  lineHeight?: number
  textAlign?: 'left' | 'right' | 'center' | 'auto'
}
export type ImageStyle = ViewStyle
export type StyleProp<T> = T | null | undefined | false | '' | readonly StyleProp<T>[]

function flatten<T extends object>(value: StyleProp<T>): T | undefined {
  if (!value) return
  if (!Array.isArray(value)) {
    if (typeof value !== 'object') throw new TypeError('Sinex expects a static style object')
    return value as T
  }
  const style = {} as T
  for (const part of value) {
    const next = flatten<T>(part)
    if (next) Object.assign(style, next)
  }
  return style
}

export const StyleSheet = {
  create<const T extends Record<string, ViewStyle | TextStyle | ImageStyle>>(styles: T): T {
    for (const style of Object.values(styles)) Object.freeze(style)
    return styles
  },
  flatten,
  compose<T extends object>(first: StyleProp<T>, second: StyleProp<T>): StyleProp<T> {
    return !first ? second : !second ? first : [first, second]
  },
}

const named = new Map<string, Color>([
  ['transparent', '#00000000'],
  ['black', '#000000'],
  ['white', '#ffffff'],
  ['red', '#ff0000'],
  ['blue', '#0000ff'],
  ['green', '#008000'],
])
export function color(input: string): Color {
  const value = input.trim().toLowerCase()
  const hex = named.get(value)
  if (hex) return hex
  if (/^#[0-9a-f]{3,4}$/.test(value)) return ('#' + value.slice(1).replace(/./g, '$&$&')) as Color
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value)) return value as Color
  throw new TypeError('Unsupported React Native color: ' + input + '. Use a hex value.')
}

const dimensions = {
  width: 'width',
  height: 'height',
  minHeight: 'minHeight',
  maxWidth: 'maxWidth',
  padding: 'padding',
  paddingHorizontal: 'paddingX',
  paddingVertical: 'paddingY',
  gap: 'gap',
  borderWidth: 'borderWidth',
  borderRadius: 'radius',
  fontSize: 'fontSize',
  flex: 'flex',
  flexGrow: 'flex',
} as const

function number(key: string, value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new TypeError('Expected a non-negative logical size for ' + key)
  return value
}
function align(input: unknown): Align {
  if (input === 'center') return 'center'
  if (input === 'flex-start') return 'start'
  if (input === 'flex-end') return 'end'
  throw new TypeError('Unsupported React Native alignment: ' + String(input))
}
const cached = new WeakMap<TextStyle, Style>()
export function convert(input: TextStyle): Style {
  const saved = cached.get(input)
  if (saved) return saved
  const result: Style = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue
    if (Object.prototype.hasOwnProperty.call(dimensions, key)) {
      result[dimensions[key as keyof typeof dimensions]] = number(key, value)
      continue
    }
    switch (key) {
      case 'rowGap':
      case 'columnGap':
      case 'lineHeight':
        number(key, value)
        continue
      case 'backgroundColor':
        result.background = color(value)
        continue
      case 'color':
        result.color = color(value)
        continue
      case 'borderColor':
        result.borderColor = color(value)
        continue
      case 'flexDirection':
        if (value !== 'row' && value !== 'column') break
        result.direction = value
        continue
      case 'justifyContent':
        result.justify = value === 'space-between' ? 'between' : align(value)
        continue
      case 'alignItems':
        result.align = align(value)
        continue
      case 'textAlign':
        if (value !== 'left' && value !== 'center' && value !== 'right' && value !== 'auto') break
        result.textAlign = value === 'center' ? 'center' : value === 'right' ? 'end' : 'start'
        continue
      case 'fontWeight':
        if (value === 'bold' || value === '700' || value === 700) result.weight = 'bold'
        else if (value === 'normal' || value === '400' || value === 400) result.weight = 'regular'
        else break
        continue
      case 'borderStyle':
        if (value === 'solid') continue
        break
      case 'display':
        if (value === 'none' || value === 'flex') continue
        break
    }
    throw new TypeError('Unsupported React Native style ' + key + ': ' + String(value))
  }
  const gap = input.flexDirection === 'row' ? input.columnGap : input.rowGap
  if (gap != null) result.gap = gap
  if (input.flexGrow !== undefined) result.flex = input.flexGrow
  if (Object.isFrozen(input)) cached.set(input, result)
  return result
}
