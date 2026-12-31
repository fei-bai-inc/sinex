// A small host for the portable Canvas 2D port. DOM-specific code stays
// here. Other platforms can supply their own canvas, editor and events.
import { mountCanvas } from 'sinex/canvas'
import type { Paint } from 'sinex'
import App from './App'

const canvas = document.querySelector('canvas')!
const extent = document.querySelector<HTMLElement>('#extent')!
const input = document.querySelector('input')!
const viewport = () => ({
  width: canvas.clientWidth,
  height: canvas.clientHeight,
  scale: devicePixelRatio || 1,
})
const family = 'SinexManrope,SinexFallback,sans-serif'
const mark = new Image()
mark.src = import.meta.env.BASE_URL + 'sinex-assets/mark.png'
let editing: number | undefined,
  composing = false
function place(p: Paint, offset: number) {
  input.style.cssText =
    'box-sizing:border-box;left:' +
    p.x +
    'px;top:' +
    (p.y - offset) +
    'px;width:' +
    p.w +
    'px;height:' +
    p.h +
    'px;background:' +
    p.fill +
    ';color:' +
    p.ink +
    ';border:' +
    p.borderWidth +
    'px solid ' +
    p.border +
    ';border-radius:' +
    p.radius +
    'px;padding:0 ' +
    (p.inset ?? 0) +
    'px;font:' +
    (p.bold ? 700 : 400) +
    ' ' +
    p.size +
    'px ' +
    family +
    ';text-align:' +
    p.align
  input.ariaLabel = p.label
  input.placeholder = p.placeholder ?? ''
  input.spellcheck = p.autoCorrect !== false
  input.setAttribute('autocorrect', p.autoCorrect === false ? 'off' : 'on')
  if (!composing && p.text !== input.value) input.value = p.text
}
const surface = mountCanvas<HTMLImageElement>(canvas.getContext('2d')!, <App />, {
  viewport: viewport(),
  platform: 'web',
  fontFamily: family,
  resizeBuffer(w, h) {
    canvas.width = w
    canvas.height = h
  },
  image(key) {
    if (key === 'mark' && mark.naturalWidth)
      return { source: mark, width: mark.naturalWidth, height: mark.naturalHeight }
  },
  requestFrame: (draw) => requestAnimationFrame(draw),
  onCommit(frame) {
    extent.style.height = frame.contentHeight + innerHeight - frame.height + 'px'
  },
  onFrame({ offset }) {
    if (editing === undefined) return
    const p = surface.display.get(editing)
    if (p && !p.disabled) place(p, offset)
    else input.blur()
  },
  onInput(p) {
    editing = p.id
    place(p, surface.offset)
    input.hidden = false
    input.focus({ preventScroll: true })
  },
})
const life = new AbortController()
const signal = life.signal
function commit() {
  if (editing !== undefined && !composing) surface.edit(editing, input.value)
}
input.addEventListener(
  'compositionstart',
  () => {
    composing = true
  },
  { signal },
)
input.addEventListener(
  'compositionend',
  () => {
    composing = false
    commit()
  },
  { signal },
)
input.addEventListener('input', commit, { signal })
input.addEventListener(
  'keydown',
  (e) => {
    if (editing === undefined || e.isComposing || composing) return
    if (e.key === 'Enter') {
      e.preventDefault()
      surface.submit(editing)
    }
    if (e.key === 'Escape') input.blur()
  },
  { signal },
)
input.addEventListener(
  'blur',
  () => {
    editing = undefined
    composing = false
    input.hidden = true
  },
  { signal },
)
canvas.addEventListener('click', (e) => surface.tap(e.offsetX, e.offsetY), { signal })
canvas.addEventListener(
  'pointermove',
  (e) => {
    const item = surface.hit(e.offsetX, e.offsetY)
    canvas.style.cursor = item?.role === 'input' ? 'text' : item ? 'pointer' : 'default'
  },
  { signal },
)
const scroll = () => surface.scroll(window.scrollY)
window.addEventListener('scroll', scroll, { passive: true, signal })
scroll()
window.addEventListener('resize', () => surface.resize(viewport()), { signal })
void Promise.all([
  document.fonts.load('400 16px SinexManrope'),
  document.fonts.load('700 16px SinexManrope'),
  document.fonts.load('400 16px SinexFallback', '中文'),
  document.fonts.load('700 16px SinexFallback', '中文'),
  mark.decode(),
]).then(surface.invalidate)
import.meta.hot?.dispose(() => {
  life.abort()
  input.hidden = true
  surface.unmount()
})
