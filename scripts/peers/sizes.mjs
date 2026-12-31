import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { miniPrograms } from '../../packages/cli/dist/index.js'
import { buildSizePair } from './size-pair.mjs'

const root = resolve('test-results/peers/grid-sizes')
mkdirSync(root, { recursive: true })
const results = []
for (const d of miniPrograms) {
  const r = await buildSizePair(d, root)
  results.push(r)
  console.log(
    d.name,
    'native / Sinex bytes',
    r.native.total,
    r.sinex.total,
    'including JS',
    r.native.script,
    r.sinex.script,
  )
}
writeFileSync(join(root, 'sizes.json'), JSON.stringify(results, null, 2) + '\n')
