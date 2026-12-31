import { resolve } from 'node:path'
import { validate } from '../../packages/cli/dist/config.js'
import { portable } from '../../packages/cli/dist/portable.js'

const grid = process.argv.includes('--touch')
if (grid && process.argv.includes('--immediate')) process.env.SINEX_BENCH_IMMEDIATE_RELEASE = '1'
else delete process.env.SINEX_BENCH_IMMEDIATE_RELEASE
const config = validate({
  id: 'dev.sinex.peer.sinex',
  name: grid ? 'Sinex Grid' : 'Sinex List',
  entry: resolve('tests/peers/android', grid ? 'Grid.tsx' : 'List.tsx'),
})
// Opt in to the same 330-step release driver as Studio, already on the list.
if (grid) delete process.env.SINEX_MOBILE_PROFILE_BUTTON
else process.env.SINEX_MOBILE_PROFILE_BUTTON = ''
for (const flag of ['UNIFORM', 'JUMPS', 'REPAINT']) delete process.env['SINEX_MOBILE_PROFILE_' + flag]
await portable(
  resolve('test-results/peers', grid ? 'sinex-touch' : 'sinex'),
  config,
  'android',
  true,
  false,
)
