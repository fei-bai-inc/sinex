import type { Paint } from './protocol.js'

// The mini-program compiler hoists immutable rules into .sx. Standalone and Web
// adapters keep fully self-contained inline styles, including resets.
export function css(n: Paint, compact = false, omitTop = false) {
  const position =
    'left:' +
    n.x +
    'px;' +
    (omitTop ? '' : 'top:' + n.y + 'px;') +
    'width:' +
    n.w +
    'px;height:' +
    n.h +
    'px;'
  const interact = n.role === 'button' || n.role === 'checkbox'
  const input = n.role === 'input'
  const style =
    position +
    (!compact || n.fill !== '#00000000' ? 'background:' + n.fill + ';' : '') +
    (!compact || n.text || input ? 'color:' + n.ink + ';' : '') +
    (!compact || n.borderWidth ? 'border:' + n.borderWidth + 'px solid ' + n.border + ';' : '') +
    (!compact || n.radius ? 'border-radius:' + n.radius + 'px;' : '') +
    (!compact || n.text || input
      ? (!compact || n.size !== 15 ? 'font-size:' + n.size + 'px;' : '') +
        (!compact || n.bold ? 'font-weight:' + (n.bold ? 700 : 400) + ';' : '') +
        'line-height:' +
        Math.max(0, n.h - 2 * n.borderWidth) +
        'px;' +
        (!compact || n.align !== 'start'
          ? 'text-align:' +
            (n.align === 'start' ? 'left' : n.align === 'end' ? 'right' : 'center') +
            ';'
          : '')
      : '') +
    (n.transitionMs
      ? 'transition-property:background-color,border-color,color,border-radius' +
        (n.animateLayout ? ',left,top,width,height' : '') +
        ';transition-duration:' +
        n.transitionMs +
        'ms;transition-timing-function:linear;'
      : '')
  const field =
    'padding:0 ' +
    (n.inset ?? 0) +
    'px;pointer-events:auto;cursor:' +
    (n.disabled ? 'default' : 'text') +
    ';'
  if (compact) return style + (input ? field : interact ? 'pointer-events:auto;' : '')
  return (
    'position:absolute;box-sizing:border-box;' +
    style +
    'padding:0;margin:0;display:block;white-space:pre;overflow:hidden;font-kerning:normal;font-synthesis:none;' +
    (input
      ? field
      : interact
        ? 'cursor:' + (n.disabled ? 'default' : 'pointer') + ';'
        : 'pointer-events:none;')
  )
}

/** Do not reparse CSS on state-only updates such as editing a counter. */
export function sameStyle(a: Paint, b: Paint) {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.h === b.h &&
    a.fill === b.fill &&
    a.ink === b.ink &&
    a.border === b.border &&
    a.borderWidth === b.borderWidth &&
    a.radius === b.radius &&
    a.size === b.size &&
    a.bold === b.bold &&
    a.align === b.align &&
    a.role === b.role &&
    a.disabled === b.disabled &&
    a.inset === b.inset &&
    a.transitionMs === b.transitionMs &&
    a.animateLayout === b.animateLayout
  )
}
