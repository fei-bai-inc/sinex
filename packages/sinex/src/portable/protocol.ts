/** Logical units. All adapters consume identical, already resolved boxes. */
export type Color = `#${string}`
export type Align = 'start' | 'center' | 'end'
export interface Style {
  width?: number
  height?: number
  minHeight?: number
  maxWidth?: number
  flex?: number
  direction?: 'row' | 'column'
  gap?: number
  padding?: number
  paddingX?: number
  paddingY?: number
  align?: Align
  justify?: Align | 'between'
  background?: Color
  borderColor?: Color
  borderWidth?: number
  radius?: number
  color?: Color
  fontSize?: number
  weight?: 'regular' | 'bold'
  textAlign?: Align
  /** Linear host-side color and corner-radius transition, in milliseconds. */
  transitionMs?: number
  /** Also tween the absolute box. Use on individual painted layers. */
  animateLayout?: boolean
}

export interface Viewport {
  width: number
  /** Usable height. A reported bottom inset has already been subtracted. */
  height: number
  scale: number
  /** Extra host-owned area inside the physical scrolling window, in logical pixels. */
  bottomInset?: number
}
export type ImageFit = 'contain' | 'cover' | 'stretch'
export interface Paint {
  source?: string
  fit?: ImageFit
  id: number
  x: number
  y: number
  w: number
  h: number
  fill: Color
  border: Color
  borderWidth: number
  radius: number
  ink: Color
  size: number
  bold: boolean
  align: Align
  text: string
  label: string
  role: 'view' | 'text' | 'button' | 'checkbox' | 'image' | 'input'
  /** Only present on single-line editors. text always contains the actual value. */
  placeholder?: string
  autoCorrect?: boolean
  inset?: number
  editSequence?: number
  disabled: boolean
  checked: boolean
  transitionMs: number
  animateLayout: boolean
}

/** The host can scroll locally in [start,end). null means no upper bound. */
export interface ScrollRange {
  readonly start: number
  readonly end: number | null
}

export interface Frame {
  readonly version: 1
  readonly revision: number
  readonly width: number
  readonly height: number
  readonly bottomInset?: number
  readonly contentHeight: number
  /** Intersection for all active WindowLists. Omitted when there are none. */
  readonly scrollRange?: ScrollRange
  /** Offsets whose entire viewport has mounted rows, including the prefetch margin.
   * Asynchronous hosts may present those offsets while waiting for a new range. */
  readonly scrollCoverage?: ScrollRange
  /** Only sent when the stacking order changes, including the initial mount. */
  readonly order?: readonly number[]
  readonly removed: readonly number[]
  readonly changed: readonly Paint[]
}

export interface CommitMetrics {
  revision: number
  measured: number
  painted: number
  changed: number
  retained: number
  reordered: boolean
}

export interface PageLocation {
  readonly path: string
  readonly query: Readonly<Record<string, string>>
}

/** Host-owned scrolling within one contiguous run of display-list entries. */
export interface ScrollColumn {
  id: number
  start: number
  end: number
  x: number
  y: number
  w: number
  h: number
  contentHeight: number
  offset: number
  scroll(y: number): void
}

export interface Adapter {
  readonly platform: string
  /** Immutable entry location for this surface. */
  readonly page?: PageLocation
  /** Per-surface capabilities. Custom hosts can implement their own typed transport. */
  readonly runtime?: import('../runtime.js').Runtime
  /** Preserve node identity boundaries when the host reuses a mount point. */
  readonly nodeIds?: { last: number }
  /** Optional independent scroll containers, published immediately before a layout commit. */
  columns?(columns: readonly ScrollColumn[]): void
  commit(frame: Frame): void
  trace?(metrics: CommitMetrics): void
  dispose?(): void
}
export interface Surface {
  render(element: import('react').ReactNode): void
  resize(viewport: Viewport): void
  press(id: number): boolean
  /** Synchronous controlled edit. Returns the value accepted by React, or undefined for stale input. */
  edit(id: number, value: string, sequence?: number): string | undefined
  submit(id: number): boolean
  scroll(offset: number): void
  unmount(): void
}
