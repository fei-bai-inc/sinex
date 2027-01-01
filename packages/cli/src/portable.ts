import { build } from 'esbuild'
import type { MiniDataFormat } from 'sinex/mini-schema'
import { mkdir, writeFile, copyFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Config } from './config.js'
import { miniPrograms, nativeTargets, targets, type NativeTarget } from './index.js'
import { copyAssets } from './assets.js'
import { buildMini, validateDialect } from './miniprogram.js'
import { licenses } from './fonts.js'
import { compile, templates } from './native.js'
import { platformModules } from './variants.js'

export function bundleFor(root: string, c: Config, name: string, watch?: (path: string) => void) {
  const entry = resolve(root, c.entry ?? 'src/App.tsx')
  const modules = platformModules(root, c, name)
  return async (bootstrap: string, format: 'iife' | 'cjs' = 'iife', template?: MiniDataFormat) => {
    watch?.(entry)
    if (!existsSync(entry)) throw new Error('Missing portable app entry: ' + entry)
    const archive = c.release?.dir
    const multi = format === 'cjs' && template !== undefined
    const file = multi ? 'sinex-pages.js' : 'app.js'
    const result = await build({
      absWorkingDir: root,
      stdin: {
        contents: 'import App from ' + JSON.stringify(entry) + ';\n' + bootstrap,
        resolveDir: root,
        loader: 'tsx',
      },
      write: false,
      ...(archive ? { outfile: join(archive, file), sourcemap: 'external' as const } : {}),
      bundle: true,
      format,
      platform: 'neutral',
      target: 'es2018',
      mainFields: ['module', 'main'],
      conditions: [...modules.conditions, 'module'],
      plugins: [
        {
          name: 'sinex-platform-modules',
          setup(builder) {
            builder.onResolve({ filter: /^\.\.?\// }, (args) => {
              const path = modules.find(args.path, args.importer, watch)
              return path ? { path } : undefined
            })
          },
        },
      ],
      jsx: 'automatic',
      charset: 'utf8',
      minify: true,
      metafile: true,
      inject: [join(templates, 'abort.js'), join(templates, 'url.js')],
      define: {
        ...(template ? { SINEX_FLAT: JSON.stringify(template === 'rows') } : {}),
        ...(template && !c.mini?.[name]?.rowTemplate ? { __sinex_static__: 'true' } : {}),
        'process.env.NODE_ENV': '"production"',
        'import.meta.env.SINEX_TARGET': JSON.stringify(name),
        'import.meta.env.SINEX_RELEASE': JSON.stringify(c.release?.id ?? ''),
      },
    })
    for (const input of Object.keys(result.metafile.inputs)) {
      if (input !== '<stdin>') watch?.(resolve(root, input))
      if (/(?:^|\/)react-dom\//.test(input))
        throw new Error(
          'Portable targets cannot import react-dom. Use a web-only entry for DOM components.',
        )
    }
    if (archive) {
      const map = result.outputFiles.find((f) => f.path.endsWith('.map'))!
      const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!
      // Multi-page mini-programs prepend one generated marker line after bundling.
      if (multi) {
        const data = JSON.parse(map.text)
        data.mappings = ';' + data.mappings
        await writeFile(map.path, JSON.stringify(data))
      } else await writeFile(map.path, map.contents)
      return js.contents
    }
    return result.outputFiles[0]!.contents
  }
}

export function validateTargets(c: Config) {
  const names = new Set(targets)
  for (const t of [...(c.miniPrograms ?? []), ...(c.plugins ?? [])]) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(t.name) || names.has(t.name))
      throw new Error('Invalid or duplicate target: ' + t.name)
    names.add(t.name)
  }
  const dialects = [...miniPrograms, ...(c.miniPrograms ?? [])]
  for (const dialect of dialects) validateDialect(dialect)
  for (const [name, settings] of Object.entries(c.mini ?? {})) {
    if (!dialects.some((d) => d.name === name)) throw new Error('Unknown mini-program target: ' + name)
    if (
      settings.maxBytes !== undefined &&
      (!Number.isSafeInteger(settings.maxBytes) || settings.maxBytes < 1)
    )
      throw new Error('Expected a positive integer maxBytes for ' + name)
    if (settings.verify !== undefined && typeof settings.verify !== 'function')
      throw new Error('Expected a verify callback for ' + name)
  }
  return names
}

export async function portable(
  root: string,
  c: Config,
  target: string,
  release: boolean,
  sync: boolean,
  dev?: { out: string; watch: (path: string) => void },
) {
  if (!validateTargets(c).has(target) || target === 'web')
    throw new Error('Unknown portable target: ' + target)
  const out = c.release?.distribute
    ? resolve(root, 'dist/distribution', target, c.release.id)
    : (dev?.out ?? resolve(root, 'dist', target))
  if (dev)
    for (const file of [c.fallbackFont, c.fallbackFontLicense, ...Object.values(c.assets ?? {})])
      if (file) dev.watch(resolve(root, file))
  const bundle = bundleFor(root, c, target, dev?.watch)
  await mkdir(out, { recursive: true })
  await copyAssets(root, c, out)
  const dialect = [...miniPrograms, ...(c.miniPrograms ?? [])].find((t) => t.name === target)
  const plugin = c.plugins?.find((t) => t.name === target)
  if (dialect) await buildMini(root, out, c, dialect, bundle)
  else if (plugin)
    await plugin.build({
      root,
      outDir: out,
      name: c.name,
      id: c.id,
      entry: resolve(root, c.entry ?? 'src/App.tsx'),
      bundle,
      watch: dev?.watch ?? (() => {}),
    })
  else if (nativeTargets.some((t) => t === target)) {
    const script = await bundle("import {runNative} from 'sinex/native';runNative(App)")
    await writeFile(join(out, 'app.js'), script)
    await writeFile(join(out, 'sinex.id'), c.id)
    if (c.fallbackFont) await copyFile(resolve(root, c.fallbackFont), join(out, 'fallback.ttf'))
    else await rm(join(out, 'fallback.ttf'), { force: true })
    await licenses(root, c, out)
    await copyFile(join(templates, 'fonts/NotoEmoji-OFL.txt'), join(out, 'NotoEmoji-OFL.txt'))
    if (!sync) return compile(root, c, target as NativeTarget, out, release)
  }
  return out
}
