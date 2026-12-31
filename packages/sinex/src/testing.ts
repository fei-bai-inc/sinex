import type { ReactNode } from 'react'
import type { Runtime } from './runtime.js'
import { createSurface, DisplayList, type Paint, type Viewport } from './renderer.js'
import type { CommitMetrics } from './portable/protocol.js'

export interface TestOptions {
  viewport?: Viewport
  runtime?: Runtime
  platform?: string
  trace?: (metrics: CommitMetrics) => void
}

/** Headless React renderer for application and adapter tests. No browser or GPU required. */
export function render(element: ReactNode, options: TestOptions = {}) {
  const display = new DisplayList()
  const surface = createSurface(
    {
      platform: options.platform ?? options.runtime?.platform ?? 'test',
      runtime: options.runtime,
      trace: options.trace,
      commit: (frame) => display.apply(frame),
    },
    options.viewport ?? { width: 390, height: 844, scale: 3 },
  )
  surface.render(element)
  function byLabel(label: string, role?: Paint['role']) {
    const matches = [...display].filter((n) => n.label === label && (!role || n.role === role))
    if (matches.length !== 1)
      throw new Error(
        'Expected one ' + (role ?? 'node') + ' labeled ' + label + ', got ' + matches.length,
      )
    return matches[0]!
  }
  return {
    display,
    byLabel,
    ...surface,
    tap(x: number, y: number) {
      const node = display.hit(x, y)
      return !!node && surface.press(node.id)
    },
  }
}
export { AdapterProbe, adapterTrace, verifyAdapter, assertAdapterState } from './conformance.js'
export type { AdapterState, AdapterNode, ProbeAction } from './conformance.js'
