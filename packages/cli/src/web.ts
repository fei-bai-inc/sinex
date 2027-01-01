import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { build, defaultClientConditions, type InlineConfig } from 'vite'
import { webAssets } from './assets.js'
import { webFonts, licenses } from './fonts.js'
import type { Config } from './config.js'
import { platformModules } from './variants.js'

export function viteOptions(root: string, c: Config, target: string): InlineConfig {
  const custom = c.vite ?? {}
  const base = target === 'web' ? c.web.base : './'
  const modules = platformModules(root, c, target)
  return {
    ...custom,
    root,
    configFile: false,
    base,
    resolve: {
      ...custom.resolve,
      conditions: [
        ...new Set([...modules.conditions, ...(custom.resolve?.conditions ?? defaultClientConditions)]),
      ],
      dedupe: [...new Set(['react', 'react-dom', 'sinex', ...(custom.resolve?.dedupe ?? [])])],
    },
    // A prebundled CommonJS design system may also import the linked
    // React Native facade. The renderer and every consumer must share
    // the exact same ScreenContext, even during Vite development.
    optimizeDeps: {
      ...custom.optimizeDeps,
      // When sinex is installed from an archive it lives in node_modules.
      // Vite won't crawl its excluded ESM imports to find this CJS module.
      include: [...new Set(['sinex > react-reconciler', ...(custom.optimizeDeps?.include ?? [])])],
      exclude: [...new Set(['sinex', ...(custom.optimizeDeps?.exclude ?? [])])],
    },
    plugins: [
      {
        name: 'sinex-platform-modules',
        enforce: 'pre',
        resolveId(source, importer) {
          return modules.find(source, importer)
        },
      },
      react(),
      webFonts(root, c),
      webAssets(root, c),
      ...(custom.plugins ?? []),
    ],
    define: {
      ...custom.define,
      'import.meta.env.SINEX_TARGET': JSON.stringify(target),
      'import.meta.env.SINEX_RELEASE': JSON.stringify(c.release?.id ?? ''),
    },
    build: {
      target: ['chrome105', 'safari16', 'firefox109'],
      ...custom.build,
      ...(c.release ? { sourcemap: 'hidden' as const } : {}),
      outDir: resolve(root, 'dist', target),
      emptyOutDir: true,
    },
  }
}

export async function buildAssets(root: string, c: Config, target: string) {
  const options = viteOptions(root, c, target)
  await build(options)
  const output = options.build!.outDir!
  if (c.release) {
    for (const file of await readdir(output, { recursive: true })) {
      if (!file.endsWith('.map')) continue
      const dest = resolve(c.release.dir, file)
      await mkdir(dirname(dest), { recursive: true })
      await rename(resolve(output, file), dest)
    }
  }
  await licenses(root, c, output)
  if (target === 'web' && c.web.offline) await offline(c, output)
  return output
}

// Cache only files emitted by this build. Never cache API traffic or POSTs.
async function offline(c: Config, output: string) {
  const { themeColor, base } = c.web
  const html = await readFile(resolve(output, 'index.html'), 'utf8')
  await writeFile(
    resolve(output, 'index.html'),
    html.replace(
      /<\/head>/i,
      '<link rel="manifest" href="' +
        base +
        'manifest.webmanifest"><script defer src="' +
        base +
        'sinex-register.js"></script></head>',
    ),
  )
  await writeFile(
    resolve(output, 'manifest.webmanifest'),
    JSON.stringify({
      name: c.name,
      short_name: c.name,
      start_url: base,
      scope: base,
      display: 'standalone',
      theme_color: themeColor,
      background_color: themeColor,
      icons: [{ src: base + 'sinex-icon.svg', type: 'image/svg+xml', sizes: 'any', purpose: 'any' }],
    }),
  )
  await writeFile(
    resolve(output, 'sinex-icon.svg'),
    await readFile(fileURLToPath(new URL('../templates/sinex-icon.svg', import.meta.url))),
    { flag: 'wx' },
  ).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EEXIST') throw e
  })
  await writeFile(
    resolve(output, 'sinex-register.js'),
    `if ('serviceWorker' in navigator) navigator.serviceWorker.register('${base}sw.js',{scope:'${base}'}).catch(console.error)`,
  )
  const files = (await readdir(output, { recursive: true, withFileTypes: true }))
    .filter((item) => item.isFile() && !item.name.endsWith('.map'))
    .map((item) =>
      resolve(item.parentPath, item.name)
        .slice(output.length + 1)
        .split(sep)
        .join('/'),
    )
    .sort()
  const hash = createHash('sha256')
  for (const name of files) hash.update(name).update(await readFile(resolve(output, name)))
  const prefix = 'sinex:' + c.id + ':' + base + ':'
  await writeFile(
    resolve(output, 'sw.js'),
    `
const prefix=${JSON.stringify(prefix)}
const name=prefix+'${hash.digest('hex').slice(0, 20)}'
const base=${JSON.stringify(base)}
const paths=new Set(${JSON.stringify(files.map((f) => base + f.split('/').map(encodeURIComponent).join('/')))})
self.addEventListener('install',event=>event.waitUntil(caches.open(name).then(cache=>cache.addAll([...paths].map(path=>new Request(path,{cache:'reload'}))))))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys()) if(key.startsWith(prefix) && key!==name) await caches.delete(key)
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const request=event.request
  const url=new URL(request.url)
  if(request.method!=='GET'||url.origin!==location.origin||request.headers.has('range'))return
  const key=url.pathname===base?base+'index.html':url.pathname
  if(!paths.has(key))return
  event.respondWith(caches.open(name).then(async cache=>(await cache.match(key))||fetch(request)))
})
`,
  )
}
