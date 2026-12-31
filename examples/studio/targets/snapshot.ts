import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { TargetPlugin } from '@sinex/cli'
import type { DisplayList } from 'sinex/renderer'

type Snapshot = ReturnType<DisplayList['snapshot']>
const escape = (raw: string) =>
  raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// A small, standalone build target. A stable JSON snapshot is useful for geometry tests.
// The SVG is a schematic preview. Font selection and clipping depend on the SVG viewer.
function svg(scene: Snapshot) {
  const body = scene.nodes.map((n) => {
    const line = n.borderWidth
    const box =
      '<rect x="' +
      (n.x + line / 2) +
      '" y="' +
      (n.y + line / 2) +
      '" width="' +
      Math.max(0, n.w - line) +
      '" height="' +
      Math.max(0, n.h - line) +
      '" rx="' +
      n.radius +
      '" fill="' +
      n.fill +
      '" stroke="' +
      n.border +
      '" stroke-width="' +
      line +
      '"/>'
    if (n.source)
      return (
        box +
        '<image href="sinex-assets/' +
        n.source +
        '.png" x="' +
        n.x +
        '" y="' +
        n.y +
        '" width="' +
        n.w +
        '" height="' +
        n.h +
        '"/>'
      )
    const text = n.text || n.placeholder
    if (!text) return box
    const align = n.align === 'center' ? 'middle' : n.align
    const inset = line + (n.inset ?? 0)
    const x = n.x + (align === 'middle' ? n.w * 0.5 : align === 'end' ? n.w - inset : inset)
    return (
      box +
      '<text xml:space="preserve" dominant-baseline="central" text-anchor="' +
      align +
      '" x="' +
      x +
      '" y="' +
      (n.y + n.h / 2) +
      '" fill="' +
      n.ink +
      '" opacity="' +
      (n.text ? 1 : 0.55) +
      '" font-size="' +
      n.size +
      '" font-weight="' +
      (n.bold ? 700 : 400) +
      '">' +
      escape(text) +
      '</text>'
    )
  })
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    scene.width +
    '" height="' +
    scene.height +
    '" font-family="Manrope,sans-serif">\n' +
    body.join('\n') +
    '\n</svg>\n'
  )
}

export const snapshot: TargetPlugin = {
  name: 'snapshot',
  async build({ bundle, outDir }) {
    const source = await bundle(`import {render} from 'sinex/testing'
      const root=render(<App/>,{viewport:globalThis.screen})
      globalThis.output=root.display.snapshot()
      root.unmount()`)
    for (const [width, height] of [
      [390, 844],
      [960, 760],
    ] as const) {
      const context = {
        screen: { width, height, scale: 1 },
        setTimeout,
        clearTimeout,
        console,
        output: undefined as Snapshot | undefined,
      }
      runInNewContext(Buffer.from(source).toString(), context, {
        timeout: 5000,
        contextCodeGeneration: { strings: false, wasm: false },
      })
      if (!context.output) throw new Error('No frame produced')
      await writeFile(join(outDir, width + '.json'), JSON.stringify(context.output, null, 2) + '\n')
      await writeFile(join(outDir, width + '.svg'), svg(context.output))
    }
  },
}
