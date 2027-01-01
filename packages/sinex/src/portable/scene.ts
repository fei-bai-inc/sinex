import type { HostProps } from './components.js'
import type {
  Adapter,
  Align,
  Color,
  Paint,
  ScrollColumn,
  ScrollRange,
  Style,
  Viewport,
} from './protocol.js'

const clear: Color = '#00000000'
const emptyStyle: Style = {}
// Inline styles are often recreated for every sibling, even on a one-row update.
// Fixed property reads avoid two key scans and their callbacks per host node.
function layoutChanged(a: Style, b: Style) {
  return (
    a.width !== b.width ||
    a.height !== b.height ||
    a.minHeight !== b.minHeight ||
    a.maxWidth !== b.maxWidth ||
    a.direction !== b.direction ||
    a.padding !== b.padding ||
    a.paddingX !== b.paddingX ||
    a.paddingY !== b.paddingY ||
    a.gap !== b.gap ||
    a.justify !== b.justify ||
    a.align !== b.align ||
    a.flex !== b.flex ||
    a.fontSize !== b.fontSize
  )
}
function paintChanged(a: Style, b: Style) {
  return (
    a.background !== b.background ||
    a.color !== b.color ||
    a.borderColor !== b.borderColor ||
    a.borderWidth !== b.borderWidth ||
    a.radius !== b.radius ||
    a.textAlign !== b.textAlign ||
    a.weight !== b.weight ||
    a.fontSize !== b.fontSize ||
    a.transitionMs !== b.transitionMs ||
    a.animateLayout !== b.animateLayout
  )
}
const finite = (value: number | undefined, fallback = 0) =>
  Number.isFinite(value) ? Math.max(0, value!) : fallback
const adjust = (space: number, align?: Align | 'between') =>
  Math.max(0, space) * (align === 'center' ? 0.5 : align === 'end' ? 1 : 0)
const round = (n: number) => Math.round(n * 64) / 64
export const singleLine = (s: string) => s.replace(/\r\n|[\n\r\t\u2028\u2029]/g, ' ')
function validColor(value: Color | undefined, fallback: Color): Color {
  if (!value) return fallback
  if (!/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(value))
    throw new Error('Use #RRGGBB or #RRGGBBAA: ' + value)
  return value
}

export class Item {
  first?: Item
  last?: Item
  next?: Item
  previous?: Item
  // React can issue one placement per sibling on a reversal. Keep each
  // mutation constant time, including removals from the middle of a wide row.
  detach() {
    const parent = this.parent
    if (!parent) return
    if (this.previous) this.previous.next = this.next
    else parent.first = this.next
    if (this.next) this.next.previous = this.previous
    else parent.last = this.previous
    this.parent = this.next = this.previous = undefined
    parent.invalidate()
  }
  insert(child: Item, before?: Item) {
    if (child === before) return
    if (child.parent) child.detach()
    child.parent = this
    child.next = before
    child.previous = before ? before.previous : this.last
    if (child.previous) child.previous.next = child
    else this.first = child
    if (before) before.previous = child
    else this.last = child
    if (!this.needsMeasure) this.invalidate()
  }
  hidden = false
  editSequence = 0
  // Local positions survive movement of an ancestor. Paint coordinates are absolute.
  x = 0
  y = 0
  w = 0
  h = 0
  left = 0
  top = 0
  parent?: Item
  private needsMeasure = true
  private previousWidth?: number
  private previousHeight?: number
  invalidate() {
    this.scene.layoutDirty = true
    let node: Item | undefined = this
    while (node && !node.needsMeasure) {
      node.needsMeasure = true
      node = node.parent
    }
  }
  readonly id: number
  constructor(
    readonly scene: Scene,
    readonly type: string,
    public props: HostProps,
  ) {
    this.id = ++scene.lastId
  }
  get style(): Style {
    return this.props.style ?? emptyStyle
  }
  get role(): Paint['role'] {
    if (this.type === 'sx-input') return 'input'
    if (this.type === 'sx-image') return 'image'
    if (this.type === 'sx-checkbox') return 'checkbox'
    if (this.type === 'sx-button' || this.props.onPress) return 'button'
    return this.type === 'sx-text' ? 'text' : 'view'
  }
  get visible() {
    return this.role !== 'view' || !!this.style.background || !!this.style.borderWidth
  }
  paint(): Paint {
    const s = this.style
    return {
      source: this.props.source,
      fit: this.props.fit,
      id: this.id,
      x: round(this.left),
      y: round(this.top),
      w: round(this.w),
      h: round(this.h),
      fill: validColor(s.background, clear),
      border: validColor(s.borderColor, clear),
      borderWidth: finite(s.borderWidth),
      radius: finite(s.radius),
      ink: validColor(s.color, '#151923'),
      size: finite(s.fontSize, 15),
      bold: s.weight === 'bold',
      align: s.textAlign ?? 'start',
      text: singleLine(this.props.text ?? ''),
      label: this.props.label ?? this.props.text ?? '',
      role: this.role,
      ...(this.type === 'sx-input'
        ? {
            placeholder: singleLine(this.props.placeholder ?? ''),
            autoCorrect: this.props.autoCorrect ?? true,
            inset: finite(s.paddingX, finite(s.padding)),
            editSequence: this.editSequence,
          }
        : {}),
      animateLayout: !!s.animateLayout,
      transitionMs: Math.min(65535, Math.round(finite(s.transitionMs))),
      disabled: !!this.props.disabled,
      checked: !!this.props.checked,
    }
  }
  update(next: HostProps) {
    const old = this.props,
      prev = this.style,
      visible = this.visible,
      role = this.role
    this.props = next
    const style = this.style
    const a = old.window,
      b = next.window
    if (
      visible !== this.visible ||
      old.layoutLines !== next.layoutLines ||
      (prev !== style && layoutChanged(prev, style)) ||
      (a !== b &&
        (!a ||
          !b ||
          a.top !== b.top ||
          a.column !== b.column ||
          a.offset !== b.offset ||
          a.rangeStart !== b.rangeStart ||
          a.rangeEnd !== b.rangeEnd ||
          a.earliest !== b.earliest ||
          a.latest !== b.latest))
    )
      this.invalidate()
    if (
      role !== this.role ||
      next.source !== old.source ||
      next.fit !== old.fit ||
      next.text !== old.text ||
      next.label !== old.label ||
      next.checked !== old.checked ||
      next.placeholder !== old.placeholder ||
      next.autoCorrect !== old.autoCorrect ||
      (this.type === 'sx-input' &&
        (prev.paddingX !== style.paddingX || prev.padding !== style.padding)) ||
      next.disabled !== old.disabled ||
      (prev !== style && paintChanged(prev, style))
    )
      this.scene.dirty.add(this)
  }
  // Measure on known widths, then place children relative to their parent.
  measure(width: number, availableHeight?: number) {
    if (!this.needsMeasure && width === this.previousWidth && availableHeight === this.previousHeight)
      return
    this.scene.measured++
    this.needsMeasure = false
    this.previousWidth = width
    this.previousHeight = availableHeight
    const s = this.style
    this.w = Math.min(finite(s.width, width), finite(s.maxWidth, Infinity))
    const px = finite(s.paddingX, finite(s.padding)),
      py = finite(s.paddingY, finite(s.padding))
    const inner = Math.max(0, this.w - 2 * px)
    // Paragraph leaves are owned by layout. They never enter the React tree.
    // Reuse line ids across reflow, so unchanged lines produce no host patch.
    if (this.props.layoutLines) {
      const lines = this.props.layoutLines(inner)
      this.needsMeasure = true
      let old = this.first
      for (const props of lines) {
        if (old) {
          old.props = props
          old.needsMeasure = true
          this.scene.dirty.add(old)
          old = old.next
        } else {
          this.insert(new Item(this.scene, 'sx-text', props))
        }
      }
      while (old) {
        const next = old.next
        old.detach()
        old = next
      }
      // Paragraph children are updated inside this measurement pass.
      this.needsMeasure = false
    }
    const row = s.direction === 'row'
    const intrinsic = this.type === 'sx-text' ? Math.ceil(finite(s.fontSize, 15) * 1.4) : 0
    const fixedHeight = s.height ?? availableHeight
    if (!this.first) {
      this.h = Math.max(finite(s.minHeight), finite(fixedHeight, 2 * py + intrinsic))
      return
    }
    const space = row ? inner : fixedHeight === undefined ? null : Math.max(0, fixedHeight - 2 * py)
    const weight = (child: Item) =>
      row
        ? child.style.width === undefined
          ? finite(child.style.flex, 1)
          : 0
        : space !== null && child.style.height === undefined
          ? finite(child.style.flex)
          : 0
    let allocated = 0
    let count = 0
    let total = 0
    for (let child: Item | undefined = this.first; child; child = child.next) {
      if (child.hidden) continue
      count++
      const flex = weight(child)
      if (flex) {
        total += flex
        continue
      }
      child.measure(row ? 0 : inner)
      allocated += row ? child.w : child.h
    }
    allocated += finite(s.gap) * Math.max(0, count - 1)
    const rest = Math.max(0, (space ?? 0) - allocated)
    let occupied = allocated,
      cross = 0
    for (let child: Item | undefined = this.first; child; child = child.next) {
      if (child.hidden) continue
      const flex = weight(child)
      if (flex) {
        const part = (rest * flex) / total
        child.measure(row ? part : inner, row ? undefined : part)
        occupied += row ? child.w : child.h
      }
      cross = Math.max(cross, row ? child.h : child.w)
    }
    this.h = Math.max(
      finite(s.minHeight),
      finite(fixedHeight, 2 * py + Math.max(intrinsic, row ? cross : occupied)),
    )
    // Justification needs the resolved content box. An intrinsic column
    // can acquire extra space from minHeight after measuring its children.
    const slack = (row ? inner : Math.max(0, this.h - 2 * py)) - occupied
    let pos = adjust(slack, s.justify)
    const gap =
      finite(s.gap) + (s.justify === 'between' && count > 1 ? Math.max(0, slack) / (count - 1) : 0)
    for (let child: Item | undefined = this.first; child; child = child.next) {
      if (child.hidden) continue
      child.x = px + (row ? pos : adjust(inner - child.w, s.align))
      child.y = py + (row ? adjust(this.h - 2 * py - child.h, s.align) : pos)
      pos += (row ? child.w : child.h) + gap
    }
  }
}

export function viewport(value: Viewport) {
  if (![value.width, value.height, value.scale].every((n) => Number.isFinite(n) && n > 0))
    throw new RangeError('Invalid viewport')
  if (value.bottomInset !== undefined && (!Number.isFinite(value.bottomInset) || value.bottomInset < 0))
    throw new RangeError('Invalid bottom inset')
  return { ...value }
}
function equal(a: Paint | undefined, b: Paint) {
  if (!a) return false
  for (const key in b) if (a[key as keyof Paint] !== b[key as keyof Paint]) return false
  return true
}

export class Scene {
  lastId = 0
  measured = 0
  readonly root = new Item(this, 'root', {})
  private revision = 0
  private order: number[] = []
  private painted = new Map<number, Paint>()
  readonly live = new Map<number, Item>()
  readonly dirty = new Set<Item>()
  layoutDirty = true
  scrollRange?: ScrollRange
  private scrollCoverage?: ScrollRange
  private contentHeight = 0
  constructor(
    readonly adapter: Adapter,
    public size: Viewport,
    private readonly onWindowMove?: () => void,
  ) {
    if (adapter.nodeIds) this.lastId = Math.max(this.lastId, adapter.nodeIds.last)
  }
  commit() {
    if (this.adapter.nodeIds) this.adapter.nodeIds.last = this.lastId
    this.measured = 0
    let painted = 0
    const changed: Paint[] = [],
      removed: number[] = []
    const { width, height } = this.size
    let order: number[] | undefined,
      moved = false
    const paint = (node: Item) => {
      painted++
      const next = node.paint()
      if (equal(this.painted.get(node.id), next)) return
      this.painted.set(node.id, next)
      changed.push(next)
    }
    if (this.layoutDirty) {
      this.live.clear()
      this.root.measure(width)
      const next: number[] = []
      let columns: ScrollColumn[] | undefined
      let start = 0,
        end = Infinity,
        earliest = 0,
        latest = Infinity,
        hasWindow = false
      const visit = (node: Item, x: number, y: number) => {
        if (node.hidden) return
        node.left = x + node.x
        node.top = y + node.y
        const list = node.props.window
        const column = list?.column
        const first = next.length
        if (list && !column) {
          hasWindow = true
          if (list.offset === undefined && list.top.current !== node.top) moved = true
          list.top.current = node.top
          const origin = list.offset ?? node.top
          if (list.rangeStart !== null) start = Math.max(start, origin + list.rangeStart)
          if (list.rangeEnd !== null) end = Math.min(end, origin + list.rangeEnd)
          if (list.earliest !== null) earliest = Math.max(earliest, origin + list.earliest)
          if (list.latest !== null) latest = Math.min(latest, origin + list.latest)
        }
        if (node.visible) {
          this.live.set(node.id, node)
          next.push(node.id)
          const old = this.painted.get(node.id)
          if (
            !old ||
            this.dirty.has(node) ||
            old.x !== round(node.left) ||
            old.y !== round(node.top) ||
            old.w !== round(node.w) ||
            old.h !== round(node.h)
          )
            paint(node)
        }
        for (let child = node.first; child; child = child.next) visit(child, node.left, node.top)
        if (column) {
          columns ??= []
          columns.push({
            id: node.id,
            start: first,
            end: next.length,
            x: round(node.left),
            y: round(node.top),
            w: round(node.w),
            h: round(node.h),
            contentHeight: column.contentHeight,
            offset: column.offset,
            scroll: column.scroll,
          })
        }
      }
      visit(this.root, 0, 0)
      this.adapter.columns?.(columns ?? [])
      // A moving header can temporarily leave no shared interval. An empty
      // range requests an immediate offset refresh from the host.
      this.scrollRange = hasWindow
        ? { start, end: end === Infinity ? null : Math.max(start, end) }
        : undefined
      this.scrollCoverage = hasWindow
        ? { start: earliest, end: latest === Infinity ? null : Math.max(earliest, latest) }
        : undefined
      for (const id of this.order)
        if (!this.live.has(id)) {
          removed.push(id)
          this.painted.delete(id)
        }
      if (
        !this.revision ||
        next.length !== this.order.length ||
        next.some((id, i) => id !== this.order[i])
      )
        order = next
      this.order = next
      this.contentHeight = Math.max(height, round(this.root.h))
    } else {
      // A text or paint-only commit touches no siblings and does not run layout.
      for (const node of this.dirty) if (this.live.has(node.id)) paint(node)
      if (!changed.length) {
        this.dirty.clear()
        return
      }
    }
    this.dirty.clear()
    this.layoutDirty = false
    this.adapter.commit({
      version: 1,
      revision: ++this.revision,
      width,
      height,
      bottomInset: this.size.bottomInset,
      contentHeight: this.contentHeight,
      scrollRange: this.scrollRange,
      scrollCoverage: this.scrollCoverage,
      order,
      removed,
      changed,
    })
    this.adapter.trace?.({
      revision: this.revision,
      measured: this.measured,
      painted,
      changed: changed.length,
      retained: this.live.size,
      reordered: !!order,
    })
    // A header or sibling may change height while the host is stationary.
    // Notify even memoized lists once the entire tree has its new origins.
    if (moved) this.onWindowMove?.()
  }
}
