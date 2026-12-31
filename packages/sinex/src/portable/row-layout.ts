/** Immutable row boundaries in logical pixels. Build once per data/width change. */
export interface RowLayout {
  readonly count: number
  readonly height: number
  /** The boundary after the final row is available as offsetAt(count). */
  offsetAt(index: number): number
  heightAt(index: number): number
  /** Clamped to the nearest row. An empty list returns -1. */
  indexAt(offset: number): number
}

export function createRowLayout(heights: ArrayLike<number>): RowLayout
export function createRowLayout(count: number, measure: (index: number) => number): RowLayout
export function createRowLayout(
  input: number | ArrayLike<number>,
  measure?: (index: number) => number,
): RowLayout {
  const count = typeof input === 'number' ? input : input.length
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    (typeof input === 'number' && typeof measure !== 'function')
  )
    throw new RangeError('Invalid row layout')
  const offsets = new Float64Array(count + 1)
  let units = 0
  for (let i = 0; i < count; i++) {
    const height = typeof input === 'number' ? measure!(i) : input[i]!
    // Store the same 1/64 px grid used by Scene. Accumulate integral units so
    // recycling a block cannot shift rows relative to the entire list.
    const step = Math.round(height * 64)
    units += step
    if (!Number.isFinite(height) || step < 1 || !Number.isSafeInteger(units))
      throw new RangeError('Invalid height at row ' + i)
    offsets[i + 1] = units / 64
  }
  function check(index: number, limit: number) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= limit)
      throw new RangeError('Row index out of bounds')
  }
  return Object.freeze({
    count,
    height: offsets[count]!,
    offsetAt(index: number) {
      check(index, count + 1)
      return offsets[index]!
    },
    heightAt(index: number) {
      check(index, count)
      return offsets[index + 1]! - offsets[index]!
    },
    indexAt(offset: number) {
      if (!Number.isFinite(offset)) throw new RangeError('Invalid row offset')
      if (!count) return -1
      let low = 0,
        high = count
      while (low + 1 < high) {
        const middle = Math.floor((low + high) / 2)
        if (offsets[middle]! <= offset) low = middle
        else high = middle
      }
      return low
    },
  })
}
