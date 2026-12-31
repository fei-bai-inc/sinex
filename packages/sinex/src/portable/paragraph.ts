import { createElement, useMemo, type ReactElement } from 'react'
import { splitGraphemes } from 'unicode-segmenter/grapheme'
import { useTheme, type HostProps } from './components.js'
import { regular, bold, regularKern, boldKern, repertoire } from './metrics.js'
import type { Style } from './protocol.js'

type Face = Pick<Style, 'fontSize' | 'weight'>
export interface WrapOptions extends Face {
  width: number
  maxLines?: number
}

const EM = 2000
const ascii = /^[\x20-\x7e]*$/
const eastAsian = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff01-\uff60\u{20000}-\u{323af}]/u
const opening = /[（【《「『〈〔“‘(\[{]/
const closing = /[，。；：、？！）》】」』〉〕”’.,;:!?)}\]]/

function clusters(text: string) {
  return ascii.test(text) ? text : splitGraphemes(text)
}

function font(face: Face) {
  const size = face.fontSize ?? 15
  if (!Number.isFinite(size) || size <= 0) throw new RangeError('Expected a positive fontSize')
  const advances = face.weight === 'bold' ? bold : regular
  const pairs = face.weight === 'bold' ? boldKern : regularKern
  function advance(previous: string, glyph: string) {
    const code = glyph.charCodeAt(0)
    // ASCII and CJK are hot paths. Combining marks share the base advance.
    const index =
      code >= 32 && code < 127
        ? code - 32
        : eastAsian.test(glyph)
          ? -1
          : repertoire.indexOf(glyph[0]!, 95)
    if (index < 0) return EM
    const kern =
      previous && glyph.length === 1 && previous.length === 1 ? (pairs[previous + glyph] ?? 0) : 0
    return advances[index]! + kern
  }
  return { advance, size }
}

/** Logical advance for line breaking, before host shaping or rasterization. */
export function measureText(text: string, face: Face = {}): number {
  const { advance, size } = font(face)
  let units = 0,
    prev = ''
  for (const g of clusters(text)) {
    units += advance(prev, g)
    prev = g
  }
  return (units * size) / EM
}

function boundary(a: string, b: string) {
  if (a === ' ' || a === '-' || a === '–') return true
  if (a === '\u00a0' || b === '\u00a0' || opening.test(a) || closing.test(b)) return false
  return eastAsian.test(a) || eastAsian.test(b)
}

/** Greedy word wrapping with CJK opportunities and grapheme-safe overflow.
 * All hosts receive the same single-line paint records and logical heights.
 */
export function wrapText(text: string, options: WrapOptions): string[] {
  const { width, maxLines } = options
  if (
    !Number.isFinite(width) ||
    width < 0 ||
    (maxLines !== undefined && (!Number.isSafeInteger(maxLines) || maxLines < 1))
  )
    throw new RangeError('Invalid paragraph limits')
  const { advance, size } = font(options),
    budget = (width * EM) / size
  const lines: string[] = []
  let line: string[] = [],
    prev = '',
    used = 0,
    split = 0
  function append(g: string) {
    if (prev && boundary(prev, g)) split = line.length
    used += advance(prev, g)
    line.push(g)
    prev = g
  }
  function emit(length: number, more: boolean) {
    if (more && lines.length + 1 === maxLines) {
      let w = 0,
        end = 0,
        last = ''
      for (const g of line) {
        w += advance(last, g)
        if (w + advance(g, '…') > budget) break
        last = g
        end++
      }
      lines.push(line.slice(0, end).join('').replace(/ +$/, '') + '…')
      return false
    }
    lines.push(line.slice(0, length).join('').replace(/ +$/, ''))
    const tail = line.slice(length)
    line = []
    used = 0
    prev = ''
    split = 0
    for (const g of tail) append(g)
    return true
  }
  const blocks = text.replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n')
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!.replace(/[ \t]+/g, ' ').replace(/^ | $/g, '')
    for (const g of clusters(block)) {
      if (g !== ' ') {
        while (line.length && used + advance(prev, g) > budget) {
          const end = boundary(prev, g) ? line.length : split || line.length
          if (!emit(end, true)) return lines
        }
      }
      append(g)
    }
    if (!emit(line.length, i + 1 < blocks.length)) break
  }
  return lines
}

export interface ParagraphProps {
  children: string
  style?: Pick<
    Style,
    'width' | 'maxWidth' | 'flex' | 'color' | 'textAlign' | 'weight' | 'fontSize' | 'transitionMs'
  >
  lineHeight?: number
  maxLines?: number
  label?: string
}

export function Paragraph({
  children,
  style,
  maxLines,
  lineHeight,
  label,
}: ParagraphProps): ReactElement {
  const theme = useTheme()
  const { weight, fontSize = 15, color = theme.foreground, textAlign, transitionMs } = style ?? {}
  const height = lineHeight ?? Math.ceil(fontSize * 1.45)
  if (!Number.isFinite(height) || height <= 0) throw new RangeError('Expected a positive lineHeight')
  const layoutLines = useMemo(() => {
    const lineStyle = { fontSize, weight, color, height, textAlign, transitionMs }
    return (width: number): HostProps[] =>
      wrapText(children, { width, fontSize, weight, maxLines }).map((text, index) => ({
        text,
        style: lineStyle,
        label: label === undefined ? text : index === 0 ? label : '',
      }))
  }, [children, color, fontSize, weight, height, maxLines, textAlign, transitionMs, label])
  return createElement('sx-view', {
    layoutLines,
    style: { width: style?.width, maxWidth: style?.maxWidth, flex: style?.flex },
  })
}
