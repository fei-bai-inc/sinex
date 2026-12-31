import {
  useRef,
  useState,
  useEffect,
  type ComponentPropsWithoutRef,
  type Key,
  type ReactNode,
} from 'react'

export type VirtualListProps = Omit<ComponentPropsWithoutRef<'div'>, 'children'> & {
  count: number
  rowHeight: number
  height: number
  overscan?: number
  renderRow: (index: number) => ReactNode
  itemKey?: (index: number) => Key
}

export function windowRange(
  count: number,
  rowHeight: number,
  height: number,
  offset: number,
  overscan = 4,
) {
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    !Number.isSafeInteger(overscan) ||
    overscan < 0 ||
    !Number.isFinite(rowHeight) ||
    rowHeight <= 0 ||
    !Number.isFinite(height) ||
    height <= 0 ||
    !Number.isFinite(offset)
  )
    throw new RangeError('Invalid virtual list geometry')
  const top = Math.max(0, Math.min(offset, count * rowHeight - height))
  return {
    start: Math.max(0, Math.floor(top / rowHeight) - overscan),
    end: Math.min(count, Math.ceil((top + height) / rowHeight) + overscan),
  }
}

/** Fixed-size rows. Work is proportional to the visible window, independent of list length. */
export function VirtualList({
  count,
  rowHeight,
  height,
  overscan = 4,
  renderRow,
  itemKey,
  onScroll,
  onFocusCapture,
  onBlurCapture,
  style,
  className = '',
  ...props
}: VirtualListProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const [focus, setFocus] = useState<number | null>(null)
  const frame = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
      frame.current = undefined
    },
    [],
  )
  useEffect(() => {
    setOffset(ref.current!.scrollTop)
  }, [count, height, rowHeight])
  const { start, end } = windowRange(count, rowHeight, height, offset, overscan)
  function row(index: number) {
    return (
      <div
        key={itemKey?.(index) ?? index}
        role="listitem"
        aria-setsize={count}
        aria-posinset={index + 1}
        data-sx-row={index}
        style={{ position: 'absolute', insetInline: 0, top: index * rowHeight, height: rowHeight }}
      >
        {renderRow(index)}
      </div>
    )
  }
  // Retain one focused row outside the window so keyboard focus isn't discarded on scroll.
  const retained = focus !== null && focus < count && (focus < start || focus >= end)
  const rows = []
  if (retained && focus < start) rows.push(row(focus))
  for (let i = start; i < end; i++) rows.push(row(i))
  if (retained && focus >= end) rows.push(row(focus))
  return (
    <div
      role="list"
      tabIndex={0}
      {...props}
      ref={ref}
      className={'sx-scroll ' + className}
      style={{ ...style, height, overflowY: 'auto', overflowAnchor: 'none' }}
      onFocusCapture={(e) => {
        const value = e.target.closest<HTMLElement>('[data-sx-row]')?.dataset.sxRow
        if (value !== undefined) setFocus(Number(value))
        onFocusCapture?.(e)
      }}
      onBlurCapture={(e) => {
        setFocus(null)
        onBlurCapture?.(e)
      }}
      onScroll={(e) => {
        onScroll?.(e)
        if (frame.current !== undefined) return
        frame.current = requestAnimationFrame(() => {
          frame.current = undefined
          if (ref.current) setOffset(ref.current.scrollTop)
        })
      }}
    >
      <div role="presentation" style={{ height: count * rowHeight, position: 'relative' }}>
        {rows}
      </div>
    </div>
  )
}
