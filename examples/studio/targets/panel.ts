import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TargetPlugin } from '@sinex/cli'
import type { CanvasOptions, CanvasPort, mountCanvas } from 'sinex/canvas'

/** Contract implemented by the embedding device. No DOM or mini-program API. */
export interface Panel<Picture> extends CanvasOptions<Picture> {
  context: CanvasPort<Picture>
  connect(surface: ReturnType<typeof mountCanvas<Picture>>): void
}

export const panel: TargetPlugin = {
  name: 'panel',
  async build({ outDir, bundle }) {
    const code = await bundle(`
      import {mountCanvas} from 'sinex/canvas'
      const host = globalThis.sinexPanel
      if (!host?.context || typeof host.connect !== 'function') {
        throw new Error('Provide globalThis.sinexPanel before loading panel.js')
      }
      const surface=mountCanvas(host.context,<App/>,{...host,platform:'panel'})
      try {host.connect(surface)} catch(error) {surface.unmount();throw error}
    `)
    await writeFile(join(outDir, 'panel.js'), code)
  },
}
