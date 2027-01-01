import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadConfigFromFile } from 'vite'
import { fileURLToPath } from 'node:url'
import type { SinexConfig } from './index.js'
import type { Release } from './release.js'

export function validate(config: SinexConfig) {
  if (
    !config ||
    typeof config.id !== 'string' ||
    !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(config.id) ||
    config.id.length > 155
  )
    throw new Error('id must be a lowercase reverse DNS identifier, e.g. com.example.myapp')
  if (
    typeof config.name !== 'string' ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,47}$/u.test(config.name) ||
    /[. ]$/.test(config.name)
  )
    throw new Error('Invalid app name. Use 1–48 letters, digits, spaces, dots, hyphens or underscores.')
  const version = config.version ?? '1.0.0'
  for (const option of [
    config.miniFontSubset,
    ...Object.values(config.mini ?? {}).map((v) => v.fontSubset),
  ]) {
    if (
      option !== undefined &&
      option !== false &&
      ((typeof option !== 'string' && option !== true) || config.fontPreset !== 'zh-Hans')
    )
      throw new Error('miniFontSubset needs fontPreset: "zh-Hans" and a boolean or extra characters')
  }
  if (config.fontPreset !== undefined) {
    if (config.fontPreset !== 'zh-Hans' || config.fallbackFont || config.fallbackFontLicense)
      throw new Error('Choose fontPreset: "zh-Hans" or a custom fallback font')
    config = {
      ...config,
      fallbackFont: fileURLToPath(new URL('../templates/fonts/SinexSC.ttf', import.meta.url)),
      fallbackFontLicense: fileURLToPath(
        new URL('../templates/fonts/NotoSansSC-OFL.txt', import.meta.url),
      ),
    }
  }
  if (config.nativeHttp !== undefined && typeof config.nativeHttp !== 'boolean')
    throw new Error('Expected a boolean nativeHttp')
  if (
    config.nativeScheme !== undefined &&
    (typeof config.nativeScheme !== 'string' ||
      !/^[a-z][a-z0-9+.-]{1,63}$/.test(config.nativeScheme) ||
      /^(https?|file|content|javascript|data|intent)$/.test(config.nativeScheme))
  )
    throw new Error('Expected a private lowercase nativeScheme')
  const buildNumber = config.buildNumber ?? 1
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Expected a numeric version like 1.0.0')
  if (!Number.isSafeInteger(buildNumber) || buildNumber < 1 || buildNumber > 2100000000)
    throw new Error('Invalid buildNumber')
  const base = config.web?.base ?? '/'
  if (typeof base !== 'string' || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(base))
    throw new Error('web.base must be a local path like /demo/')
  const themeColor = config.web?.themeColor ?? '#ffffff'
  if (!/^#[a-f0-9]{6}$/i.test(themeColor)) throw new Error('Expected a six-digit hex web.themeColor')
  return {
    ...config,
    version,
    buildNumber,
    web: { ...config.web, base, themeColor },
    release: undefined as Release | undefined,
  }
}

export type Config = ReturnType<typeof validate>
export async function readConfig(root: string, dev = false, watch?: (path: string) => void) {
  const file = ['ts', 'mts', 'js', 'mjs']
    .map((ext) => resolve(root, 'sinex.config.' + ext))
    .find((f) => existsSync(f))
  if (!file) throw new Error('Could not find sinex.config.ts in ' + root)
  watch?.(file)
  const result = await loadConfigFromFile(
    { command: dev ? 'serve' : 'build', mode: dev ? 'development' : 'production' },
    file,
    root,
  )
  if (watch) for (const path of result?.dependencies ?? []) watch(resolve(root, path))
  return validate(result?.config as SinexConfig)
}
