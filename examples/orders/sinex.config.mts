import { defineConfig } from '@sinex/cli'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { PreviewServer, ViteDevServer } from 'vite'

// Local acceptance server only. Persist before acknowledging a write. Retrying a PUT
// after losing the response returns the same record and never creates another job.
function orders(server: PreviewServer | ViteDevServer) {
  const data = join(server.config.root, '.sinex')
  mkdirSync(data, { recursive: true })
  const db = new DatabaseSync(join(data, 'orders.db'))
  server.httpServer?.once('close', () => db.close())
  db.exec('CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, title TEXT NOT NULL)')
  const list = db.prepare('SELECT * FROM orders ORDER BY rowid DESC')
  const save = db.prepare('INSERT OR IGNORE INTO orders VALUES (?, ?)')
  const get = db.prepare('SELECT * FROM orders WHERE id = ?')
  server.middlewares.use('/api/orders', async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET') return res.end(JSON.stringify(list.all()))
    if (req.method !== 'PUT' || req.headers['content-type'] !== 'application/json') {
      return res.writeHead(405).end()
    }
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        body += part
        if (body.length > 2048) return res.writeHead(413).end()
      }
      const { id, title } = JSON.parse(body)
      if (
        typeof id !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(id) ||
        req.url !== '/' + id ||
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 100
      )
        return res.writeHead(400).end()
      save.run(id, title)
      const order = get.get(id)!
      if (order.title !== title) return res.writeHead(409).end()
      res.end(JSON.stringify(order))
    } catch {
      res.writeHead(400).end()
    }
  })
}

const previous = process.env.SINEX_ORDERS_V1 === '1'
export default defineConfig({
  id: 'dev.sinex.orders',
  name: 'Dispatch',
  version: previous ? '1.0.0' : '1.1.0',
  buildNumber: previous ? 1 : 2,
  web: { offline: true, themeColor: '#fcf8f0' },
  vite: {
    define: { __ORDERS_V1__: JSON.stringify(previous) },
    plugins: [{ name: 'orders', configureServer: orders, configurePreviewServer: orders }],
  },
})
