import type { RowLayout } from './row-layout.js'

export interface RowMetric {
  offset: number
  length: number
}

/**
 * Virtualize a sequence that already has a random-access index. The caller owns
 * the immutable, contiguous offsets, including any separator in each length.
 * Validate visited rows, never pre-scan the dataset or copy it into a new array.
 */
export function createIndexedRowLayout(count: number, read: (index: number) => RowMetric): RowLayout {
  if (!Number.isSafeInteger(count) || count < 0 || typeof read !== 'function')
    throw new RangeError('Invalid row layout')
  function metric(index: number) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= count)
      throw new RangeError('Row index out of bounds')
    const { offset, length } = read(index)
    const start = Math.round(offset * 64)
    const end = Math.round((offset + length) * 64)
    if (
      !Number.isFinite(offset) ||
      !Number.isFinite(length) ||
      offset < 0 ||
      (index === 0 && offset !== 0) ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      end <= start
    )
      throw new RangeError('Invalid metric at row ' + index)
    return { start: start / 64, end: end / 64 }
  }
  if (count > 1) metric(0)
  const height = count ? metric(count - 1).end : 0
  const offsetAt = (index: number) => (index === count ? height : metric(index).start)
  return Object.freeze({
    count,
    height,
    offsetAt,
    heightAt(index: number) {
      const { start, end } = metric(index)
      if (end !== offsetAt(index + 1)) throw new RangeError('Non-contiguous rows at ' + index)
      return end - start
    },
    indexAt(offset: number) {
      if (!Number.isFinite(offset)) throw new RangeError('Invalid row offset')
      if (!count) return -1
      if (offset <= 0) return 0
      if (offset >= height) return count - 1
      let low = 0,
        high = count
      while (low + 1 < high) {
        const mid = low + Math.floor((high - low) / 2)
        if (offsetAt(mid) <= offset) low = mid
        else high = mid
      }
      return low
    },
  })
}
