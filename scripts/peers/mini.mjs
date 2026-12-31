import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { miniPrograms } from '../../packages/cli/dist/index.js'
import { buildPeer, dialect, miniRoot } from './mini-build.mjs'
import {
  validateExperiment,
  validateMini,
  miniStats,
  trialModes,
  trialLoads,
  isList,
} from './mini-stats.mjs'

const args = process.argv.slice(2)
const name = args.find((a) => !a.startsWith('--'))
const collect = args.includes('--collect')
const experiment = args.find((a) => a.startsWith('--experiment='))?.slice(13)
validateExperiment(experiment, name)
const tag = args.find((a) => a.startsWith('--output='))?.slice(9) ?? 'local'
assert.ok(/^[a-z0-9-]+$/.test(tag))
if (collect) assert.equal(name, 'wechat', 'Loopback collection is opt-in and only for WeChat DevTools')
const root = join(miniRoot, tag)
// Keep the exact project and input hashes beside every completed capture.
// Check before opening a receiver or writing ANY part of a multi-target build.
const targets = name ? [dialect(name)] : miniPrograms
for (const d of targets) {
  const captured = join(root, d.name + '.json')
  assert.ok(!existsSync(captured), 'Recorded samples at ' + captured + '. Choose a new --output.')
}
mkdirSync(root, { recursive: true })
const session = randomBytes(16).toString('hex')
let server, timeout, endpoint
if (collect) {
  // Optional one-shot receiver for the isolated local IDE fixture. No project
  // files, app state or identifiers are sent. Do not enable in user apps.
  server = createServer(async (req, res) => {
    if (req.url !== '/bench/' + session) {
      res.writeHead(404).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    try {
      let data = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        data += chunk
        if (data.length > 600000) throw Error('Unexpected payload')
      }
      const r = JSON.parse(data)
      validateMini(r, name)
      assert.equal(r.experiment, experiment)
      assert.equal(r.rounds, 6)
      assert.equal(r.count, isList(experiment) ? 50 : 100)
      assert.equal(r.warmup, isList(experiment) ? 8 : 12)
      const out = join(root, 'wechat.json')
      writeFileSync(out, JSON.stringify(r) + '\n', { flag: 'wx' })
      console.log('Verified', out)
      for (const cells of trialLoads(r))
        for (const mode of trialModes(r)) {
          const s = miniStats(r, mode, cells)
          console.log(mode, cells, s.n, s.p50, s.p95, s.bytes)
        }
      res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' }).end('OK')
      clearTimeout(timeout)
      server.close()
    } catch (e) {
      console.error(String(e).slice(0, 220))
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  endpoint = 'http://127.0.0.1:' + server.address().port + '/bench/' + session
  timeout = setTimeout(
    () => {
      console.error('Timed out waiting for local IDE data')
      server.close()
      process.exitCode = 1
    },
    15 * 60 * 1000,
  )
}
for (const d of targets) {
  const out = await buildPeer(d, { root, endpoint, experiment })
  const inputs = {}
  for (const file of [
    'app.json',
    'app.js',
    'pages/home/index.js',
    'pages/home/index.' + d.markup,
    'pages/home/index.' + d.stylesheet,
  ]) {
    inputs[file] = createHash('sha256')
      .update(readFileSync(join(out, file)))
      .digest('hex')
  }
  writeFileSync(join(root, d.name + '-inputs.json'), JSON.stringify(inputs, null, 2) + '\n')
  console.log('Open in the local IDE:', out)
}
if (collect)
  console.log(
    'Waiting for the local WeChat DevTools run. Receiver closes after one verified submission.',
  )
