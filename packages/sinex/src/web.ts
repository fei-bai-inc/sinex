import type { Runtime } from './runtime.js'
import { createElement, type ReactNode } from 'react'
import { RouteViewport } from './system-navigation.js'
import { createSurface, type Paint, type Surface } from './renderer.js'
import { css, sameStyle } from './portable/css.js'
import type { ScrollColumn } from './portable/protocol.js'

/** Mount in a sized, empty element. Can coexist with React DOM or another SPA root. */
export function mount(element: HTMLElement, children: ReactNode, runtime?: Runtime): Surface {
  const viewport = document.createElement('div')
  viewport.style.cssText =
    'height:100%;width:100%;overflow:auto;overflow-anchor:none;position:relative;isolation:isolate;font-family:SinexManrope,SinexFallback,Manrope,sans-serif;font-synthesis:none;'
  const canvas = document.createElement('div')
  canvas.style.position = 'relative'
  viewport.append(canvas)
  element.append(viewport)
  const nodes = new Map<number, { element: HTMLElement; paint: Paint }>()
  const composing = new WeakSet<HTMLInputElement>()
  let fieldStyle = false
  let contentHeight = 0
  const columns = new Map<number, { box: HTMLElement; content: HTMLElement }>()
  let layout: readonly ScrollColumn[] | undefined
  let order: readonly number[] = []
  function place(parent: HTMLElement, start: number, end: number, cursor = parent.firstChild) {
    for (let i = start; i < end; i++) {
      const node = nodes.get(order[i]!)!.element
      if (node !== cursor) parent.insertBefore(node, cursor)
      else cursor = node.nextSibling
    }
    return cursor
  }
  function placeColumns(regions: readonly ScrollColumn[]) {
    for (const [id, { box }] of columns) {
      if (!regions.some((r) => r.id === id)) {
        box.remove()
        columns.delete(id)
      }
    }
    let cursor = canvas.firstChild
    let start = 0
    for (const r of regions) {
      cursor = place(canvas, start, r.start, cursor)
      let view = columns.get(r.id)
      if (!view) {
        const box = document.createElement('div')
        const content = document.createElement('div')
        box.append(content)
        columns.set(r.id, (view = { box, content }))
      }
      const { box, content } = view
      box.style.cssText =
        'position:absolute;overflow-x:hidden;overflow-y:auto;overflow-anchor:none;overscroll-behavior:contain;' +
        'left:' +
        r.x +
        'px;top:' +
        r.y +
        'px;width:' +
        r.w +
        'px;height:' +
        r.h +
        'px;'
      content.style.cssText =
        'position:absolute;left:' +
        -r.x +
        'px;top:' +
        -r.y +
        'px;height:' +
        (r.contentHeight + r.y) +
        'px;'
      if (cursor !== box) canvas.insertBefore(box, cursor)
      else cursor = box.nextSibling
      place(content, r.start, r.end)
      box.onscroll = () => r.scroll(Math.max(0, box.scrollTop))
      if (box.scrollTop !== r.offset) box.scrollTop = r.offset
      start = r.end
    }
    place(canvas, start, order.length, cursor)
  }
  const size = () => ({
    width: Math.max(1, viewport.clientWidth),
    height: Math.max(1, viewport.clientHeight),
    scale: window.devicePixelRatio || 1,
  })
  function upsert(p: Paint) {
    const stored = nodes.get(p.id)
    let node = stored?.element
    let prev = stored?.paint
    const interactive = p.role === 'button' || p.role === 'checkbox'
    const tag = interactive
      ? 'BUTTON'
      : p.role === 'image'
        ? 'IMG'
        : p.role === 'input'
          ? 'INPUT'
          : 'DIV'
    if (!node || node.tagName !== tag) {
      const next = document.createElement(tag.toLowerCase())
      next.dataset.sxId = String(p.id)
      node?.replaceWith(next)
      nodes.set(p.id, { element: next, paint: p })
      prev = undefined
      node = next
    } else if (stored) {
      stored.paint = p
    }
    if (node instanceof HTMLInputElement) {
      if (!fieldStyle) {
        const rule = document.createElement('style')
        rule.textContent = 'input[data-sx-id]::placeholder{color:currentColor;opacity:0.55}'
        viewport.append(rule)
        fieldStyle = true
      }
      if (!prev) node.type = 'text'
      if (prev?.label !== p.label) node.setAttribute('aria-label', p.label)
      if (prev?.placeholder !== p.placeholder) node.placeholder = p.placeholder ?? ''
      if (prev?.autoCorrect !== p.autoCorrect) {
        if (p.autoCorrect === false) {
          node.setAttribute('autocorrect', 'off')
          node.spellcheck = false
        } else {
          node.removeAttribute('autocorrect')
          node.removeAttribute('spellcheck')
        }
      }
      if (prev?.disabled !== p.disabled) node.disabled = p.disabled
      if (!composing.has(node) && node.value !== p.text) {
        const caret = node.selectionStart
        node.value = p.text
        if (caret !== null && document.activeElement === node) node.setSelectionRange(caret, caret)
      }
    } else if (prev?.text !== p.text) {
      if (node.firstChild?.nodeType === 3) node.firstChild.nodeValue = p.text
      else if (p.text) node.textContent = p.text
    }
    if (!prev || !sameStyle(p, prev)) {
      // Keep fractional advances from the shared font metrics on hinted Linux fonts.
      node.style.cssText =
        css(p) +
        'font-family:inherit;text-rendering:geometricPrecision;appearance:none;touch-action:manipulation;'
    }
    if (!prev || !!prev.label !== !!p.label) {
      if (!p.label) node.setAttribute('aria-hidden', 'true')
      else if (prev) node.removeAttribute('aria-hidden')
    }
    if (node instanceof HTMLImageElement) {
      node.alt = p.label
      node.style.objectFit = p.fit === 'stretch' ? 'fill' : (p.fit ?? 'contain')
      const url = 'sinex-assets/' + p.source + '.png'
      if (node.getAttribute('src') !== url) node.src = url
    }
    if (node instanceof HTMLButtonElement) {
      if (!prev) node.type = 'button'
      if (prev?.disabled !== p.disabled) node.disabled = p.disabled
      if (prev?.label !== p.label) node.setAttribute('aria-label', p.label)
      if (prev?.role !== p.role) node.setAttribute('role', p.role)
      if (p.role === 'checkbox' && (prev?.role !== p.role || prev?.checked !== p.checked))
        node.setAttribute('aria-checked', String(p.checked))
      else if (prev?.role === 'checkbox' && p.role !== 'checkbox') node.removeAttribute('aria-checked')
    }
  }
  const observer = new ResizeObserver(() => surface.resize(size()))
  const surface = createSurface(
    {
      platform: 'web',
      runtime,
      columns(next) {
        layout = next
      },
      commit(frame) {
        if (contentHeight !== frame.contentHeight) {
          contentHeight = frame.contentHeight
          canvas.style.height = contentHeight + 'px'
        }
        for (const id of frame.removed) {
          nodes.get(id)?.element.remove()
          nodes.delete(id)
        }
        for (const p of frame.changed) upsert(p)
        if (frame.order) order = frame.order
        if (layout && (layout.length || columns.size)) placeColumns(layout)
        else if (frame.order) place(canvas, 0, order.length)
        layout = undefined
      },
      dispose() {
        observer.disconnect()
        viewport.remove()
        nodes.clear()
        columns.clear()
        order = []
      },
    },
    size(),
  )
  viewport.addEventListener('click', (e) => {
    const node = (e.target as HTMLElement).closest<HTMLElement>('[data-sx-id]')
    if (node) surface.press(Number(node.dataset.sxId))
  })
  function editInput(node: HTMLInputElement) {
    const id = Number(node.dataset.sxId)
    if (!composing.has(node) && node.value !== nodes.get(id)?.paint.text) surface.edit(id, node.value)
  }
  viewport.addEventListener('compositionstart', (e) => {
    if (e.target instanceof HTMLInputElement) composing.add(e.target)
  })
  viewport.addEventListener('compositionend', (e) => {
    if (e.target instanceof HTMLInputElement) {
      composing.delete(e.target)
      editInput(e.target)
    }
  })
  viewport.addEventListener('input', (e) => {
    if (e.target instanceof HTMLInputElement) editInput(e.target)
  })
  viewport.addEventListener('keydown', (e) => {
    if (
      e.target instanceof HTMLInputElement &&
      e.key === 'Enter' &&
      !e.isComposing &&
      !composing.has(e.target)
    ) {
      if (surface.submit(Number(e.target.dataset.sxId))) e.preventDefault()
    }
  })
  viewport.addEventListener('scroll', () => surface.scroll(viewport.scrollTop), { passive: true })
  observer.observe(viewport)
  const routes = {
    capture() {
      const top = viewport.scrollTop
      const active = document.activeElement
      const id =
        active instanceof HTMLElement && canvas.contains(active) ? active.dataset.sxId : undefined
      return () => {
        viewport.scrollTop = top
        if (id) nodes.get(Number(id))?.element.focus({ preventScroll: true })
      }
    },
    enter(modal: boolean) {
      viewport.scrollTop = 0
      if (modal) canvas.querySelector<HTMLElement>('button:enabled,input:enabled')?.focus()
    },
  }
  surface.render(createElement(RouteViewport.Provider, { value: routes }, children))
  return surface
}
