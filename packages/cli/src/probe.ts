import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validate, type Config } from './config.js'
import { miniPrograms } from './index.js'
import { buildMini } from './miniprogram.js'
import { bundleFor, validateTargets } from './portable.js'

// Keep measurements out of user applications and away from their IDE output.
// A probe uses the real dialect, data format and project ID but never imports
// business components or extensions, or includes project assets or permissions.
export async function buildProbe(root: string, config: Config, target?: string) {
  validateTargets(config)
  const candidates = [...miniPrograms, ...(config.miniPrograms ?? [])].filter(
    (d) => target === undefined || target === d.name,
  )
  if (!candidates.length) throw new Error('Expected a mini-program target, got ' + target)
  const paths: string[] = []
  for (const dialect of candidates) {
    const name = dialect.name
    const settings = config.mini?.[name]
    const app = validate({
      id: 'dev.sinex.probe',
      name: 'Sinex Probe',
      entry: fileURLToPath(new URL('../templates/device-probe.tsx', import.meta.url)),
      miniPrograms: config.miniPrograms,
      mini: {
        [name]: {
          project: settings?.project,
          dataFormat: settings?.dataFormat,
          safeBottom: settings?.safeBottom,
          setDataMode: 'direct',
        },
      },
    })
    const out = resolve(root, 'dist', '_probe', name)
    await mkdir(out, { recursive: true })
    await buildMini(root, out, app, dialect, bundleFor(root, app, name), 'device-probe')
    paths.push(out)
  }
  return paths
}
