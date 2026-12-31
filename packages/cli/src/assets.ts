import { readFileSync } from 'node:fs'
import { mkdir, writeFile, readdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Config } from './config.js'
import type { Plugin } from 'vite'

const valid = /^[a-z][a-z0-9_-]{0,63}$/
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function read(root: string, key: string, file: string) {
  if (!valid.test(key)) throw new Error('Invalid asset id: ' + key)
  const bytes = readFileSync(resolve(root, file))
  if (
    bytes.length < 33 ||
    !bytes.subarray(0, 8).equals(png) ||
    bytes.toString('ascii', 12, 16) !== 'IHDR'
  )
    throw new Error('Expected PNG: ' + file)
  for (const n of [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]) {
    if (n === 0 || n > 2048) throw new Error('PNG must be 1–2048 pixels per side: ' + file)
  }
  return bytes
}

export async function copyAssets(root: string, c: Config, out: string) {
  const dir = join(out, 'sinex-assets')
  const images = Object.entries(c.assets ?? {}).map(([key, file]) => ({
    filename: key + '.png',
    bytes: read(root, key, file),
  }))
  if (images.length) await mkdir(dir, { recursive: true })
  const old = await readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  for (const item of old)
    if (
      item.isFile() &&
      item.name.endsWith('.png') &&
      !images.some((img) => img.filename === item.name)
    )
      await unlink(join(dir, item.name))
  for (const image of images) await writeFile(join(dir, image.filename), image.bytes)
}

export function webAssets(root: string, c: Config): Plugin {
  const files = new Map(Object.entries(c.assets ?? {}))
  return {
    name: 'sinex:portable-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const prefix = c.web.base + 'sinex-assets/'
        const path = req.url?.split('?')[0]
        const key =
          path?.startsWith(prefix) && path.endsWith('.png') ? path.slice(prefix.length, -4) : ''
        const file = files.get(key)
        if (!file) {
          next()
          return
        }
        res.setHeader('Content-Type', 'image/png')
        res.end(read(root, key, file))
      })
    },
    generateBundle() {
      for (const [key, file] of files)
        this.emitFile({
          type: 'asset',
          fileName: 'sinex-assets/' + key + '.png',
          source: read(root, key, file),
        })
    },
  }
}
