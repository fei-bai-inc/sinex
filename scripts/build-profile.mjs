import { resolve } from 'node:path'
import { readConfig } from '../packages/cli/dist/config.js'
import { portable } from '../packages/cli/dist/portable.js'

export async function buildProfile(
  source,
  root,
  id,
  platform,
  repaint = false,
  jumps = false,
  uniform = false,
) {
  const label = 'Explore 100,000 rows'
  const app = await readConfig(source)
  const input = (file) => resolve(source, file)
  const config = {
    ...app,
    name: 'Sinex Benchmark',
    id,
    entry: input(app.entry),
    fallbackFont: input(app.fallbackFont),
    fallbackFontLicense: input(app.fallbackFontLicense),
    assets: Object.fromEntries(Object.entries(app.assets).map(([name, path]) => [name, input(path)])),
  }
  process.env.SINEX_MOBILE_PROFILE_BUTTON = label
  if (uniform) process.env.SINEX_MOBILE_PROFILE_UNIFORM = '1'
  else delete process.env.SINEX_MOBILE_PROFILE_UNIFORM
  if (repaint) process.env.SINEX_MOBILE_PROFILE_REPAINT = '1'
  else delete process.env.SINEX_MOBILE_PROFILE_REPAINT
  if (jumps) process.env.SINEX_MOBILE_PROFILE_JUMPS = '1'
  else delete process.env.SINEX_MOBILE_PROFILE_JUMPS
  await portable(root, config, platform, false, false)
}
