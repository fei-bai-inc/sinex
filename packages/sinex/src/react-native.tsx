/**
 * Explicit, portable subset of the React Native component API. No NativeModules,
 * Yoga, event emitter, imperative view refs or DOM emulation.
 */
import {
  isValidElement,
  memo,
  useMemo,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from 'react'
import {
  View as Box,
  Button as Action,
  TextInput as Field,
  Image as Picture,
  Text as SingleLine,
  WindowList,
  useViewport,
} from './portable/components.js'
import { Paragraph } from './portable/paragraph.js'
import { createIndexedRowLayout, type RowMetric } from './portable/indexed-layout.js'
import {
  StyleSheet,
  color,
  convert,
  type StyleProp,
  type ViewStyle,
  type TextStyle,
  type ImageStyle,
} from './portable/rn-style.js'
export {
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  type TextStyle,
  type ImageStyle,
  type FlexStyle,
} from './portable/rn-style.js'

const target =
  (import.meta as ImportMeta & { env?: { SINEX_TARGET?: string } }).env?.SINEX_TARGET ?? 'unknown'
export const Platform = {
  OS: target,
  select<T>(choices: Readonly<Record<string, T>>): T | undefined {
    if (Object.prototype.hasOwnProperty.call(choices, target)) return choices[target]
    if (['ios', 'android', 'macos', 'windows', 'linux'].includes(target) && 'native' in choices)
      return choices.native
    return choices.default
  },
}
export function useWindowDimensions() {
  const viewport = useViewport()
  return useMemo(() => ({ ...viewport, fontScale: 1 }), [viewport])
}

function unsupported(component: string, extra: Record<string, unknown>) {
  for (const key in extra) {
    if (extra[key] != null)
      throw new TypeError('Unsupported React Native prop ' + component + '.' + key)
  }
}

export interface ViewProps {
  style?: StyleProp<ViewStyle>
  accessibilityLabel?: string
  children?: ReactNode
}
export function View({ style, accessibilityLabel, children, ...extra }: ViewProps) {
  unsupported('View', extra)
  const input = StyleSheet.flatten<ViewStyle>(style) ?? {}
  if (input.display === 'none') return null
  return (
    <Box style={convert(input)} label={accessibilityLabel}>
      {children}
    </Box>
  )
}
export const SafeAreaView = View

type TextChild = string | number | null | undefined | boolean | readonly TextChild[]
function content(child: TextChild): string {
  if (child == null || typeof child === 'boolean') return ''
  if (typeof child === 'string' || typeof child === 'number') return String(child)
  if (Array.isArray(child)) return child.map(content).join('')
  throw new TypeError('Sinex Text supports plain text and numbers, not nested formatted elements')
}
export interface TextProps {
  style?: StyleProp<TextStyle>
  children?: TextChild
  accessibilityLabel?: string
  numberOfLines?: number
  ellipsizeMode?: 'clip' | 'tail'
  onPress?: () => void
  disabled?: boolean
}
export function Text({
  style,
  children,
  numberOfLines,
  ellipsizeMode,
  accessibilityLabel,
  disabled,
  onPress,
  ...extra
}: TextProps) {
  unsupported('Text', extra)
  const input = StyleSheet.flatten<TextStyle>(style) ?? {}
  if (input.display === 'none') return null
  const text = content(children)
  if (ellipsizeMode === 'clip') {
    if (numberOfLines !== 1) throw new TypeError('Clip mode needs numberOfLines={1}')
    // Fixed single-line labels do not affect layout when just their value changes.
    const style = convert(input)
    return (
      <SingleLine
        style={{ ...style, height: style.height ?? input.lineHeight }}
        label={accessibilityLabel}
        onPress={onPress}
        disabled={disabled}
      >
        {text}
      </SingleLine>
    )
  }
  if (ellipsizeMode !== undefined && ellipsizeMode !== 'tail')
    throw new TypeError('Unsupported ellipsizeMode')
  const { fontSize, color, textAlign, weight, ...box } = convert(input)
  const lineHeight = input.lineHeight
  const lines = (
    <Paragraph
      style={{ fontSize, color, textAlign, weight }}
      label={onPress ? '' : accessibilityLabel}
      maxLines={numberOfLines || undefined}
      lineHeight={lineHeight}
    >
      {text}
    </Paragraph>
  )
  if (!onPress && !Object.keys(box).length) return lines
  return (
    <Box style={box} label={accessibilityLabel ?? text} disabled={disabled} onPress={onPress}>
      {lines}
    </Box>
  )
}

export interface PressableProps extends ViewProps {
  onPress: () => void
  disabled?: boolean
  accessibilityRole?: 'button'
}
export function Pressable({
  style,
  onPress,
  disabled,
  accessibilityLabel,
  accessibilityRole,
  children,
  ...extra
}: PressableProps) {
  unsupported('Pressable', extra)
  if (accessibilityRole && accessibilityRole !== 'button') throw new TypeError('Expected a button role')
  const input = StyleSheet.flatten<ViewStyle>(style) ?? {}
  if (input.display === 'none') return null
  const label =
    accessibilityLabel ??
    (isValidElement<TextProps>(children) && children.type === Text
      ? content(children.props.children)
      : undefined)
  if (!label?.trim()) throw new TypeError('Pressable requires accessibilityLabel or a Text child')
  if (typeof children === 'function') throw new TypeError('Sinex requires static Pressable children')
  return (
    <Box style={convert(input)} onPress={onPress} disabled={disabled} label={label}>
      {children}
    </Box>
  )
}
export const TouchableOpacity = Pressable

export interface ButtonProps {
  title: string
  onPress: () => void
  disabled?: boolean
  accessibilityLabel?: string
  color?: string
}
export function Button({
  title,
  onPress,
  disabled,
  accessibilityLabel,
  color: tint,
  ...extra
}: ButtonProps) {
  unsupported('Button', extra)
  return (
    <Action
      style={tint && !disabled ? { background: color(tint) } : undefined}
      label={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
    >
      {title}
    </Action>
  )
}

export interface TextInputProps {
  value: string
  onChangeText: (value: string) => void
  placeholder?: string
  accessibilityLabel?: string
  autoCorrect?: boolean
  editable?: boolean
  onSubmitEditing?: (event: { nativeEvent: { text: string } }) => void
  style?: StyleProp<TextStyle>
}
export function TextInput({
  style,
  accessibilityLabel,
  value,
  placeholder,
  autoCorrect,
  onChangeText,
  editable,
  onSubmitEditing,
  ...extra
}: TextInputProps) {
  unsupported('TextInput', extra)
  const input = StyleSheet.flatten<TextStyle>(style) ?? {}
  if (input.display === 'none') return null
  if (input.lineHeight !== undefined) throw new TypeError('TextInput uses height instead of lineHeight')
  return (
    <Field
      label={accessibilityLabel ?? placeholder ?? ''}
      value={value}
      placeholder={placeholder}
      autoCorrect={autoCorrect}
      disabled={editable === false}
      style={convert(input)}
      onChangeText={onChangeText}
      onSubmitEditing={onSubmitEditing && ((text) => onSubmitEditing({ nativeEvent: { text } }))}
    />
  )
}

export interface ImageProps {
  source: { uri: string }
  resizeMode?: 'cover' | 'contain' | 'stretch'
  accessibilityLabel?: string
  style?: StyleProp<ImageStyle>
}
export function Image({
  source,
  resizeMode = 'cover',
  style,
  accessibilityLabel,
  ...extra
}: ImageProps) {
  unsupported('Image', extra)
  const input = StyleSheet.flatten<ImageStyle>(style) ?? {}
  if (input.display === 'none') return null
  if (!source.uri?.startsWith('asset://')) throw new TypeError('Image needs a bundled asset:// URI')
  if (!['contain', 'stretch', 'cover'].includes(resizeMode))
    throw new TypeError('Unsupported resizeMode')
  return (
    <Picture
      source={source.uri.slice(8)}
      label={accessibilityLabel}
      fit={resizeMode}
      style={convert(input)}
    />
  )
}

type Boundary = ReactElement | ComponentType | null
function boundary(component?: Boundary) {
  if (!component || isValidElement(component)) return component
  const Component = component
  return <Component />
}
export interface FlatListProps<T> {
  data: ArrayLike<T> | null
  renderItem: (props: { item: T; index: number }) => ReactElement | null
  keyExtractor?: (item: T, index: number) => string
  getItemLayout: (data: ArrayLike<T> | null, index: number) => RowMetric & { index: number }
  extraData?: unknown
  ListHeaderComponent?: Boundary
  ListFooterComponent?: Boundary
  ListEmptyComponent?: Boundary
  contentContainerStyle?: StyleProp<ViewStyle>
}
function keyFor<T>(item: T, index: number) {
  const record = item as { key?: string | number; id?: string | number } | null
  return String(record?.key ?? record?.id ?? index)
}
function VirtualList<T>({
  data,
  renderItem,
  keyExtractor = keyFor,
  getItemLayout,
  extraData,
  ListHeaderComponent,
  ListFooterComponent,
  ListEmptyComponent,
  contentContainerStyle,
  ...extra
}: FlatListProps<T>) {
  unsupported('FlatList', extra)
  const count = data?.length ?? 0
  if (typeof getItemLayout !== 'function') throw new TypeError('Sinex FlatList requires getItemLayout')
  const layout = useMemo(
    () =>
      createIndexedRowLayout(count, (i) => {
        const metric = getItemLayout(data, i)
        if (metric.index !== i) throw new RangeError('getItemLayout returned the wrong index')
        return metric
      }),
    [data, count, getItemLayout, extraData],
  )
  const row = useMemo(
    () => (index: number) => renderItem({ item: data![index]!, index }),
    [data, renderItem, extraData],
  )
  const keys = (i: number) => keyExtractor(data![i]!, i)
  return (
    <View style={contentContainerStyle}>
      {boundary(ListHeaderComponent)}
      {count ? (
        <WindowList layout={layout} renderRow={row} itemKey={keys} />
      ) : (
        boundary(ListEmptyComponent)
      )}
      {boundary(ListFooterComponent)}
    </View>
  )
}
export const FlatList = memo(VirtualList) as typeof VirtualList
