import { copyFile, mkdir, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import type { Config } from './config.js'

const fonts = fileURLToPath(new URL('../templates/fonts/', import.meta.url))

export async function licenses(root: string, c: Config, dir: string) {
  await mkdir(dir, { recursive: true })
  await copyFile(join(fonts, 'Manrope-OFL.txt'), join(dir, 'Manrope-OFL.txt'))
  const extra = join(dir, 'fallback-license.txt')
  if (c.fallbackFontLicense) await copyFile(resolve(root, c.fallbackFontLicense), extra)
  else await rm(extra, { force: true })
}

function face(name: string, weight: number, url: string, format: string) {
  return (
    '@font-face{font-family:' +
    name +
    ';font-weight:' +
    weight +
    ';font-style:normal;font-display:swap;src:url("' +
    url +
    '") format("' +
    format +
    '");}'
  )
}

function fallbackFile(root: string, c: Config) {
  return c.fontPreset ? join(fonts, 'SinexSC.woff2') : resolve(root, c.fallbackFont!)
}
function fallbackName(c: Config) {
  return c.fontPreset ? 'sinex-fallback.woff2' : 'sinex-fallback.ttf'
}
export function fontCss(root: string, c: Config, mini = false, inline = true) {
  const text = (file: string) => readFileSync(join(fonts, file + '.woff2')).toString('base64')
  const data = 'data:font/woff2;base64,'
  let css =
    face('SinexManrope', 400, data + text('400Regular'), 'woff2') +
    face('SinexManrope', 700, data + text('700Bold'), 'woff2')
  if (c.fallbackFont && inline) {
    if (mini) {
      const bytes = readFileSync(fallbackFile(root, c))
      if (c.fontPreset) css += face('SinexFallback', 400, data + bytes.toString('base64'), 'woff2')
      else if (bytes.length > 131072)
        console.warn(
          'Sinex: mini-program skips fallback fonts above 128 KiB. Subset your TTF or use system fallback.',
        )
      else
        css += face(
          'SinexFallback',
          400,
          'data:font/ttf;base64,' + bytes.toString('base64'),
          'truetype',
        )
    } else {
      // The GPU host uses the same fallback face for both weights. Canvas
      // engines may synthesize a wider bold face even with font-synthesis:none.
      // Bind both weights to the same resource and share the network cache.
      for (const weight of [400, 700])
        css += face(
          'SinexFallback',
          weight,
          './' + fallbackName(c),
          c.fontPreset ? 'woff2' : 'truetype',
        )
    }
  }
  return css
}

export function webFonts(root: string, c: Config): Plugin {
  const name = 'sinex-fonts.css'
  const fallback = fallbackName(c)
  return {
    name: 'sinex:portable-fonts',
    transformIndexHtml() {
      return [{ tag: 'link', attrs: { rel: 'stylesheet', href: c.web.base + name }, injectTo: 'head' }]
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0]
        if (path === c.web.base + name) {
          res.setHeader('Content-Type', 'text/css')
          res.end(fontCss(root, c))
        } else if (path === c.web.base + fallback && c.fallbackFont) {
          res.setHeader('Content-Type', c.fontPreset ? 'font/woff2' : 'font/ttf')
          res.end(readFileSync(fallbackFile(root, c)))
        } else next()
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: name, source: fontCss(root, c) })
      if (c.fallbackFont)
        this.emitFile({
          type: 'asset',
          fileName: fallback,
          source: readFileSync(fallbackFile(root, c)),
        })
    },
  }
}

// Extract from final UTF-8 output, including platform modules and every page
// sharing the bundle. Never guess at server data or typed user characters.
let cached: { characters: string; face: string } | undefined
export async function miniFontCss(root: string, c: Config, target: string, script: Uint8Array) {
  const settings = c.mini?.[target]
  const subset = settings?.fontSubset ?? c.miniFontSubset ?? false
  if (subset === false || settings?.inlineFallback === false)
    return fontCss(root, c, true, settings?.inlineFallback)
  if (!c.fontPreset) throw new Error('miniFontSubset requires the zh-Hans preset')
  const app = Buffer.from(script)
    .toString('utf8')
    .replace(/\\u(?:([a-f\d]{4})|\{([a-f\d]{1,6})\})/gi, (_, short: string, long: string) => {
      const point = parseInt(short ?? long, 16)
      return point <= 0x10ffff ? String.fromCodePoint(point) : ''
    })
  const text = app + (typeof subset === 'string' ? subset : '') + '…，。！？'
  const characters = [...new Set(text.replace(/[\x00-\x7f]+/g, ''))].sort().join('')
  const latin = fontCss(root, c, true, false)
  if (cached?.characters === characters) return latin + cached.face
  const { default: subsetFont } = await import('subset-font')
  const font = await subsetFont(readFileSync(join(fonts, 'SinexSC.ttf')), characters, {
    targetFormat: 'woff2',
  })
  const url = 'data:font/woff2;base64,' + font.toString('base64')
  cached = { characters, face: face('SinexFallback', 400, url, 'woff2') }
  return latin + cached.face
}
