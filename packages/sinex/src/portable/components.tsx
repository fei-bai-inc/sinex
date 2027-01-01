import {
  createContext,
  createElement,
  isValidElement,
  useContext,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type Key,
  memo,
  useRef,
} from 'react'
import type { Style, Viewport, Color, ImageFit, PageLocation, ScrollColumn } from './protocol.js'
import type { RowLayout } from './row-layout.js'

export interface HostContext {
  viewport: Viewport
  platform: string
  columns?: boolean
  page?: PageLocation
  runtime: import('../runtime.js').Runtime
  getScroll: () => number
  subscribeScroll: (fn: () => void) => () => void
}
export const ScreenContext = createContext<HostContext | null>(null)
function useScreen() {
  const value = useContext(ScreenContext)
  if (!value) throw new Error('Sinex components require a portable surface')
  return value
}
export function useViewport() {
  return useScreen().viewport
}
export function useRuntime() {
  return useScreen().runtime
}
export function usePlatform() {
  return useScreen().platform
}
const rootPage = Object.freeze({ path: '/', query: Object.freeze({}) })
/** Entry location supplied by the host. In-app router state stays independent. */
export function usePage(): PageLocation {
  return useScreen().page ?? rootPage
}

export interface Theme {
  background: Color
  foreground: Color
  accent: Color
  onAccent: Color
  surface: Color
  muted: Color
  radius: number
}
export const lightTheme: Theme = {
  background: '#f5f7fb',
  foreground: '#141b2a',
  accent: '#3058f4',
  onAccent: '#ffffff',
  surface: '#ffffff',
  muted: '#606d83',
  radius: 12,
}
export const ThemeContext = createContext(lightTheme)
export function useTheme() {
  return useContext(ThemeContext)
}
export function ThemeProvider({ value, children }: { value: Theme; children?: ReactNode }) {
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export interface ViewProps {
  style?: Style
  children?: ReactNode
  onPress?: () => void
  disabled?: boolean
  label?: string
}
export interface HostProps extends ViewProps {
  source?: string
  fit?: ImageFit
  text?: string
  checked?: boolean
  layoutLines?: (width: number) => HostProps[]
  window?: {
    top: { current: number }
    column?: Pick<ScrollColumn, 'contentHeight' | 'offset' | 'scroll'>
    offset?: number
    rangeStart: number | null
    rangeEnd: number | null
    earliest: number | null
    latest: number | null
  }
  placeholder?: string
  autoCorrect?: boolean
  onChangeText?: (text: string) => void
  onSubmitEditing?: (text: string) => void
}
export function View(props: ViewProps): ReactElement {
  return createElement('sx-view', props)
}
const Independent = createContext(false)
export function Row({
  style,
  children,
  sharedScroll,
  ...props
}: ViewProps & { sharedScroll?: boolean }): ReactElement {
  const screen = useContext(ScreenContext)
  if (
    screen?.columns &&
    !sharedScroll &&
    Array.isArray(children) &&
    children.length > 1 &&
    children.every((child) => isValidElement(child) && child.type === WindowList)
  ) {
    children = <Independent.Provider value={true}>{children}</Independent.Provider>
  }
  return createElement('sx-view', {
    ...props,
    children,
    style: { direction: 'row', align: 'center', ...style },
  })
}

// A parent can recreate every inline style for a one-row edit. Compare the
// flat style by value, but always observe replacement handlers and removed keys.
function sameLeaf<P extends { style?: Style }>(prev: P, next: P) {
  const a = prev.style,
    b = next.style
  if (a !== b) {
    if (!a || !b) return false
    // An explicit undefined overrides a theme default. An absent key does not.
    for (const k in a) {
      const key = k as keyof Style
      if (a[key] !== b[key] || !Object.hasOwn(b, key)) return false
    }
    for (const key in b) if (!Object.hasOwn(a, key)) return false
  }
  for (const key in prev) if (key !== 'style' && prev[key] !== next[key]) return false
  for (const key in next) if (key !== 'style' && prev[key] !== next[key]) return false
  return true
}

export interface ImageProps {
  /** Key in sinex.config.ts assets. */
  source: string
  fit?: ImageFit
  label?: string
  style?: Style
}
export const Image = memo<ImageProps>(function Image({ source, fit = 'contain', label = '', style }) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(source)) throw new TypeError('Expected a bundled asset id')
  return createElement('sx-image', { source, fit, label, style: { height: 96, ...style } })
}, sameLeaf)
type TextProps = Omit<ViewProps, 'children'> & { children: string | number }
export const Text = memo<TextProps>(function Text({ children, style, ...props }) {
  const theme = useTheme()
  return createElement('sx-text', {
    ...props,
    text: String(children),
    style: { color: theme.foreground, ...style },
  })
}, sameLeaf)
export interface TextInputProps {
  label: string
  value: string
  placeholder?: string
  /** Set false to request literal input from iOS, Android and web keyboards. */
  autoCorrect?: boolean
  disabled?: boolean
  style?: Style
  onChangeText: (value: string) => void
  onSubmitEditing?: (value: string) => void
}
/** Single-line controlled field. The input method owns composition and selection. */
export const TextInput = memo<TextInputProps>(function TextInput({
  value,
  style,
  placeholder = '',
  ...props
}) {
  const theme = useTheme()
  if (!props.label?.trim()) throw new TypeError('TextInput requires an accessible label')
  if (typeof value !== 'string') throw new TypeError('TextInput value must be a string')
  return createElement('sx-input', {
    ...props,
    text: value,
    placeholder,
    style: {
      height: 44,
      paddingX: 12,
      radius: theme.radius,
      background: theme.surface,
      borderWidth: 1,
      borderColor: theme.muted,
      color: props.disabled ? theme.muted : theme.foreground,
      fontSize: 16,
      ...style,
    },
  })
}, sameLeaf)
export function Button({
  children,
  style,
  ...props
}: Omit<ViewProps, 'children'> & { children: string }): ReactElement {
  const theme = useTheme()
  return createElement('sx-button', {
    ...props,
    text: children,
    style: {
      height: 46,
      radius: theme.radius,
      background: props.disabled ? theme.muted : theme.accent,
      color: theme.onAccent,
      fontSize: 15,
      weight: 'bold',
      textAlign: 'center',
      ...style,
    },
  })
}
export function Checkbox({
  checked,
  onChange,
  label,
  style,
  disabled,
  children,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  style?: Style
  disabled?: boolean
  children?: ReactNode
}): ReactElement {
  const theme = useTheme()
  return createElement(
    'sx-checkbox',
    { label, checked, disabled, onPress: () => onChange(!checked), style: { ...style } },
    <Row style={{ height: style?.height, minHeight: style?.height ?? 44, gap: 12 }}>
      <View
        style={{
          width: 20,
          height: 20,
          radius: 10,
          background: checked ? theme.accent : theme.surface,
          transitionMs: 140,
          borderWidth: checked ? 0 : 1,
          borderColor: theme.muted,
          align: 'center',
          justify: 'center',
        }}
      >
        {checked && <View style={{ width: 8, height: 8, radius: 4, background: theme.onAccent }} />}
      </View>
      {children ?? (
        <Text label="" style={{ flex: 1, color: checked ? theme.muted : theme.foreground }}>
          {label}
        </Text>
      )}
    </Row>,
  )
}

const Slot = memo(function Slot({
  index,
  rowHeight,
  renderRow,
}: {
  index: number
  rowHeight: number
  renderRow: (index: number) => ReactNode
}) {
  return createElement('sx-view', { style: { height: rowHeight } }, renderRow(index))
})

export type WindowListProps = (
  | { count: number; rowHeight: number; layout?: never }
  | { layout: RowLayout; count?: never; rowHeight?: never }
) & {
  renderRow: (index: number) => ReactNode
  itemKey?: (index: number) => Key
  /** A row-aligned viewport controlled independently of the host document. */
  window?: { first: number; height: number }
  /** Override the automatically measured distance from the document top to the first row. */
  offset?: number
  blockSize?: number
  /** Rows buffered beyond either side of a whole scroll block. */
  overscan?: number
}

/** Root scrolling is handled by the host. React only sees block crossings. */
export function WindowList(props: WindowListProps) {
  const independent = useContext(Independent) && !props.window && props.offset === undefined
  return independent ? <ColumnList {...props} /> : <ListWindow {...props} />
}

type Column = NonNullable<NonNullable<HostProps['window']>['column']> & {
  subscribe: HostContext['subscribeScroll']
  read: () => number
}

function ColumnList(props: WindowListProps) {
  const { height } = useViewport()
  const { layout } = props
  const count = layout ? layout.count : props.count!
  const pitch = props.rowHeight ?? 0
  const contentHeight = layout ? layout.height : count * pitch
  // Store a logical anchor. Replacing the layout after a font or image loads
  // then recomputes the physical offset without disturbing the other column.
  const anchor = useRef({ index: 0, inset: 0, notify: undefined as (() => void) | undefined })
  function read() {
    if (!count) return 0
    const index = Math.min(count - 1, anchor.current.index)
    const top = layout ? layout.offsetAt(index) : index * pitch
    const row = layout ? layout.heightAt(index) : pitch
    return Math.max(
      0,
      Math.min(contentHeight - height, top + Math.min(row - 1 / 64, anchor.current.inset)),
    )
  }
  const column: Column = {
    contentHeight,
    get offset() {
      return read()
    },
    read,
    subscribe(notify) {
      anchor.current.notify = notify
      return () => {
        anchor.current.notify = undefined
      }
    },
    scroll(y) {
      if (!count) return
      const index = layout ? layout.indexAt(y) : Math.min(count - 1, Math.floor(y / pitch))
      anchor.current.index = index
      anchor.current.inset = y - (layout ? layout.offsetAt(index) : index * pitch)
      anchor.current.notify?.()
    },
  }
  return (
    <Independent.Provider value={false}>
      <ListWindow {...props} column={column} />
    </Independent.Provider>
  )
}

function ListWindow(props: WindowListProps & { column?: Column }) {
  const { layout, renderRow, itemKey, offset, blockSize = 12 } = props
  const count = layout ? layout.count : props.count!
  const controlled = props.window
  const rowHeight = layout ? 0 : props.rowHeight!
  const { viewport, getScroll, subscribeScroll } = useScreen()
  const { column } = props
  if (
    (controlled &&
      (!Number.isSafeInteger(controlled.first) ||
        controlled.first < 0 ||
        !Number.isFinite(controlled.height) ||
        controlled.height <= 0)) ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    (layout
      ? props.count !== undefined || props.rowHeight !== undefined
      : !Number.isFinite(rowHeight) || rowHeight <= 0) ||
    !Number.isSafeInteger(blockSize) ||
    blockSize <= 0 ||
    !Number.isSafeInteger(props.overscan ?? 0) ||
    (props.overscan ?? 0) < 0 ||
    !Number.isFinite(offset ?? 0) ||
    !Number.isFinite(count * rowHeight) ||
    !Number.isFinite(blockSize * rowHeight)
  )
    throw new RangeError('Invalid window geometry')
  const top = useRef(0)
  const pitch = rowHeight * blockSize
  const visible = layout ? 0 : Math.ceil(viewport.height / rowHeight)
  // A window must fit the viewport anywhere inside a block. A separate
  // guard on either side absorbs movement while the next commit is in flight.
  // Mixed heights keep a full block since a row count says little about pixels.
  const guard =
    props.overscan ?? (layout ? blockSize : Math.min(blockSize, Math.max(4, Math.ceil(visible / 4))))
  const limit = Math.max(0, count - visible)
  const last = layout ? Math.max(0, Math.floor((count - 1) / blockSize)) : Math.ceil(limit / blockSize)
  const boundary = (n: number) => (layout ? layout.offsetAt(n * blockSize) : n * pitch)
  const block = useSyncExternalStore(
    column?.subscribe ?? subscribeScroll,
    () => {
      if (controlled) return 0
      const y = column ? column.read() : getScroll(),
        origin = column ? 0 : (offset ?? top.current)
      if (last === 0) return 0
      const current = layout
        ? Math.floor(layout.indexAt(y - origin) / blockSize)
        : Math.min(last, Math.floor(Math.max(0, y - origin) / pitch))
      // Match the exported interval even when decimal division rounds just
      // below an integer. The host compares the absolute thresholds.
      if (current < last && y >= origin + boundary(current + 1)) return current + 1
      if (current > 0 && y < origin + boundary(current)) return current - 1
      return current
    },
    () => 0,
  )
  if (controlled) {
    const first = Math.min(count, controlled.first)
    const rows = []
    let y = 0
    for (let i = first; i < count; i++) {
      const height = layout ? layout.heightAt(i) : rowHeight
      if (y + height > controlled.height) break
      rows.push(<Slot key={itemKey?.(i) ?? i} rowHeight={height} index={i} renderRow={renderRow} />)
      y += height
    }
    return <View style={{ height: controlled.height }}>{rows}</View>
  }
  const first = Math.min(limit, block * blockSize)
  // On shrink the host still reports the old offset until it applies this
  // frame. Cover its clamped viewport immediately, even with zero overscan.
  const start = Math.max(
    0,
    (layout && block === last && count
      ? Math.min(first, layout.indexAt(Math.max(0, layout.height - viewport.height)))
      : first) - guard,
  )
  const end = layout
    ? block === last
      ? count
      : Math.min(count, layout.indexAt(boundary(block + 1) + viewport.height) + 1 + guard)
    : Math.min(count, first + visible + blockSize + guard)
  const before = layout ? layout.offsetAt(start) : start * rowHeight
  const after = layout ? layout.offsetAt(end) : end * rowHeight
  const rows = []
  for (let index = start; index < end; index++)
    rows.push(
      <Slot
        key={itemKey?.(index) ?? index}
        rowHeight={layout ? layout.heightAt(index) : rowHeight}
        index={index}
        renderRow={renderRow}
      />,
    )
  // Keep the entire list one layout child: a parent's gap must never change the row pitch.
  return createElement(
    'sx-view',
    {
      window: {
        top,
        column,
        offset,
        rangeStart: block === 0 ? null : boundary(block),
        rangeEnd: block === last ? null : boundary(block + 1),
        // Before the first row and beyond the last row there are no unmounted
        // items. Do not constrain the rest of the document in those directions.
        earliest: start === 0 ? null : before,
        latest: end === count ? null : after - viewport.height,
      },
      style: { height: column ? viewport.height : layout ? layout.height : count * rowHeight },
    },
    <View style={{ height: before }} />,
    <View>{rows}</View>,
  )
}
