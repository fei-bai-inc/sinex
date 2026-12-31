import { statSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { miniPrograms, nativeTargets, type SinexConfig } from './index.js'

// Shared by the Vite and esbuild entry points. Only project-owned, relative,
// extensionless module references can select another implementation. In
// particular, never opt dependencies into the React Native resolver.
const extensions = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.mjs']

export function platformModules(root: string, config: SinexConfig, target: string) {
  const variants = new Set([target])
  if (nativeTargets.some((t) => t === target)) variants.add('native')
  else if ([...miniPrograms, ...(config.miniPrograms ?? [])].some((t) => t.name === target))
    variants.add('mini')
  const suffixes = [...variants].flatMap((tag) => extensions.map((ext) => '.' + tag + ext))
  const local = (path: string) => {
    const name = relative(root, path)
    return (
      !isAbsolute(name) &&
      !name.startsWith('..' + sep) &&
      name !== '..' &&
      !name.split(sep).includes('node_modules')
    )
  }
  return {
    conditions: [...variants].map((tag) => 'sinex-' + tag).concat('sinex'),
    find(source: string, importer?: string, watch?: (path: string) => void) {
      if (
        !importer ||
        !/^\.\.?\//.test(source) ||
        /[?#]/.test(source) ||
        source.endsWith('/') ||
        extname(source) ||
        !isAbsolute(importer) ||
        !local(importer)
      )
        return
      const base = resolve(dirname(importer), source)
      if (!local(base)) return
      for (const suffix of suffixes) {
        const file = base + suffix
        // Also watch missing higher-priority files. Creating an override in a
        // running session should invalidate the previously shared module.
        watch?.(file)
        if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file
      }
    },
  }
}
