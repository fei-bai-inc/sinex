import type { RowLayout } from './row-layout.js'

export interface RowAnchor<Key> {
  key: Key
  index: number
  inset: number
}

/** Mutable, keyed height index. Submit measurements after image/font layout,
 * then render WindowList again with the corrected scroll position. */
export function createMeasuredRows<Key extends string | number>(
  input: readonly Key[],
  estimate: number,
) {
  const keys = input.slice()
  const count = keys.length
  const step = Math.round(estimate * 64)
  if (
    !Number.isSafeInteger(step) ||
    step < 1 ||
    !Number.isSafeInteger(step * count) ||
    count >= 2 ** 31
  )
    throw new RangeError('Invalid row estimate')
  const positions = new Map<Key, number>()
  const changes = new Map<number, number>()
  const heights = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    if (positions.has(keys[i]!)) throw new Error('Duplicate row key')
    positions.set(keys[i]!, i)
  }
  let total = step * count
  function offsetAt(index: number) {
    if (!Number.isSafeInteger(index) || index < 0 || index > count) throw new RangeError('Invalid row')
    let sum = index * step
    for (let i = index; i; i &= i - 1) sum += changes.get(i) ?? 0
    return sum / 64
  }
  const layout: RowLayout = {
    count,
    get height() {
      return total / 64
    },
    offsetAt,
    heightAt(index) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= count)
        throw new RangeError('Invalid row')
      return (heights.get(index) ?? step) / 64
    },
    indexAt(offset) {
      if (!Number.isFinite(offset)) throw new RangeError('Invalid offset')
      if (!count) return -1
      let index = 0
      let sum = 0
      for (let bit = 2 ** Math.floor(Math.log2(count)); bit; bit >>>= 1) {
        const next = index + bit
        if (next >= count) continue
        const end = sum + step * bit + (changes.get(next) ?? 0)
        if (end <= offset * 64) {
          index = next
          sum = end
        }
      }
      return index
    },
  }
  return {
    layout,
    measure(key: Key, height: number) {
      const index = positions.get(key)
      if (index === undefined) return false
      const units = Math.round(height * 64)
      const delta = units - (heights.get(index) ?? step)
      if (!Number.isSafeInteger(units) || units < 1 || !Number.isSafeInteger(total + delta))
        throw new RangeError('Invalid row measurement')
      if (!delta) return false
      total += delta
      if (units === step) heights.delete(index)
      else heights.set(index, units)
      // Sparse Fenwick tree over deviations. No scan of unrelated rows on a late image.
      for (let i = index + 1; i <= count; i += i & -i) {
        const next = (changes.get(i) ?? 0) + delta
        if (next) changes.set(i, next)
        else changes.delete(i)
      }
      return true
    },
    anchor(offset: number): RowAnchor<Key> | undefined {
      const index = layout.indexAt(offset)
      if (index < 0) return
      return { key: keys[index]!, index, inset: Math.max(0, offset - offsetAt(index)) }
    },
    restore(anchor?: RowAnchor<Key>) {
      if (!anchor || !count) return 0
      const index = positions.get(anchor.key) ?? Math.min(anchor.index, count - 1)
      return offsetAt(index) + Math.min(anchor.inset, layout.heightAt(index) - 1 / 64)
    },
  }
}
