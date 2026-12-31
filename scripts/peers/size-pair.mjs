import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { transformSync } from 'esbuild'
import { validate } from '../../packages/cli/dist/config.js'
import { bundleFor } from '../../packages/cli/dist/portable.js'
import { buildMini } from '../../packages/cli/dist/miniprogram.js'

const read = (p) => readFileSync(p, 'utf8')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const common = ['app.js', 'app.json', 'Manrope-OFL.txt', 'pages/home/index.json']
const home = 'pages/home/index.'
const grid = resolve('tests/peers/android/Grid.tsx')
const template = (d) => {
  const rows = Array.from({ length: 6 }, (_, i) => {
    const columns = Array.from({ length: 4 }, (_, j) => {
      const k = i * 4 + j
      return `<view aria-role="text" class="number${j ? ' next-number' : ''} {{${k ? 'activeRest' : 'activeFirst'} ? 'on' : ''}}">{{v${k}}}</view>`
    })
    return `<view class="native-row${i ? ' next-row' : ''}">${columns.join('')}</view>`
  })
  return `<view class="native-grid">${rows.join('')}<view class="native-row next-row"><view aria-role="button" class="number trigger" ${d.tap}="updateOne">Update 1</view><view aria-role="button" class="number next-number trigger" ${d.tap}="updateAll">Update 24</view></view></view>`
}
function stats(base, d) {
  const files = {}
  // Include the font license and identical app shell. Exclude the IDE project file.
  for (const path of [...common, home + 'js', home + d.markup, home + d.stylesheet]) {
    const bytes = readFileSync(join(base, path))
    files[path] = { size: bytes.length, sha256: hash(bytes) }
  }
  return {
    total: Object.values(files).reduce((n, f) => n + f.size, 0),
    script: files['app.js'].size + files[home + 'js'].size,
    style: files[home + d.stylesheet].size,
    markup: files[home + d.markup].size,
    files,
  }
}
export async function buildSizePair(d, root) {
  const native = join(root, d.name, 'native')
  const sx = join(root, d.name, 'sinex')
  const config = validate({
    id: 'dev.sinex.peer.grid',
    name: 'Grid',
    entry: grid,
    mini: { [d.name]: { project: { ...d.project, projectname: 'SinexGrid' }, safeBottom: false } },
  })
  mkdirSync(sx, { recursive: true })
  await buildMini(resolve('.'), sx, config, d, bundleFor(resolve('.'), config, d.name))
  mkdirSync(join(native, 'pages/home'), { recursive: true })
  for (const name of common) copyFileSync(join(sx, name), join(native, name))
  const project = d.projectFile ?? 'project.config.json'
  const info = JSON.parse(read(join(sx, project)))
  writeFileSync(
    join(native, project),
    JSON.stringify({ ...info, projectname: 'NativeGrid' }, null, 2) + '\n',
  )
  const shared = read(join(sx, home + d.stylesheet))
  const base = shared.slice(0, shared.indexOf('.sx {'))
  assert.ok(shared.includes('.sx {') && base.includes('@font-face'))
  const style = read('tests/peers/mini/page.css').match(/\.native-grid \{[\s\S]*?(?=\.metrics \{)/)?.[0]
  assert.ok(style?.includes('.number'))
  const nativeJs = transformSync(read('tests/peers/mini/standalone.js'), {
    minify: true,
    format: 'iife',
    target: 'es2018',
  })
  writeFileSync(join(native, home + 'js'), nativeJs.code)
  writeFileSync(join(native, home + d.markup), template(d))
  writeFileSync(
    join(native, home + d.stylesheet),
    base + style + '.on{background:#b7d6fa}.trigger{color:white;background:#123e34}\n',
  )
  return {
    platform: d.name,
    sharedCssBytes: Buffer.byteLength(base),
    native: stats(native, d),
    sinex: stats(sx, d),
  }
}
