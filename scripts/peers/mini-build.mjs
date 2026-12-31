import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validate } from '../../packages/cli/dist/config.js'
import { miniPrograms } from '../../packages/cli/dist/index.js'
import { bundleFor } from '../../packages/cli/dist/portable.js'
import { buildMini, rowTemplateMarkup } from '../../packages/cli/dist/miniprogram.js'
import { isList, validateExperiment } from './mini-stats.mjs'

export const miniRoot = resolve('test-results/peers/mini')
const fixtures = resolve('tests/peers/mini')
const read = (p) => readFileSync(p, 'utf8')
function markup(d, sinex, list) {
  const a = d.directive + (d.separator ?? ':')
  const loop = d.loop === 'in' ? 'item in rows' : '{{rows}}'
  // A hand-bound native grid, deliberately no generated node or style table.
  const grid = Array.from({ length: 6 }, (_, row) => {
    const cols = Array.from({ length: 4 }, (_, col) => {
      const i = row * 4 + col
      return `<view aria-label="Cell ${i}" class="number${col ? ' next-number' : ''}">{{v${i}}}</view>`
    }).join('\n')
    return `<view class="native-row${row ? ' next-row' : ''}">${cols}</view>`
  }).join('\n')
  const records = d.loop === 'in' ? 'item in records' : '{{records}}'
  const name = list ? 'list' : 'grid'
  const content = list
    ? `<view class="list-viewport">
  <view class="list-origin" style="top:-{{shift}}px;">
    <view ${a}if="{{mode === 'native'}}" style="height:{{base+5200000}}px;">
      <view ${a}for="${records}"${d.keyed === false ? '' : ' ' + a + 'key="n"'} class="list-card"
            style="top:{{base+(item.n-1)*52}}px;left:{{pad}}px;right:{{pad}}px;">
        <view class="record-title">Record {{item.n}}</view><view class="record-code">ID {{item.code}}</view>
      </view>
    </view>
    <block ${a}else>${sinex}</block>
  </view>
</view>`
    : `<view class="viewport">
  <view ${a}if="{{mode === 'native'}}" class="native-grid">${grid}</view>
  <block ${a}else>${sinex}</block>
</view>`
  return `<view class="heading">Sinex  /  ${d.name}</view>
<view class="status">{{message}} · {{mode === 'native' ? 'Native' : 'Sinex'}} ${name}</view>
${content}
<block ${a}if="{{phase === 'complete'}}">
  <view class="metrics">
    <view class="measure"><view class="label">${list ? 'New rows' : 'Update · cells'}</view><view class="stat">P50 ms</view><view class="stat">P95 ms</view></view>
    <view ${a}for="${loop}"${d.keyed === false ? '' : ' ' + a + 'key="label"'} class="measure">
      <view class="label">{{item.label}}</view><view class="stat">{{item.p50}}</view><view class="stat">{{item.p95}}</view>
    </view>
  </view>
  <view class="tip">Update start to setData callback</view>
  <view ${d.tap}="preview" class="switch">Show {{mode === 'native' ? 'Sinex' : 'native'}} ${name}</view>
</block>\n`
}
// Independent WeChat probes. These are deliberately confined to this grid,
// so no arbitrary application can silently lose an input, image or reorder.
function experimentTemplate(xml, experiment) {
  if (!['literal', 'split', 'text', 'direct'].includes(experiment)) return xml
  const start = xml.indexOf('  <block wx:for="{{order}}"')
  const end = xml.indexOf('  <view wx:if="{{safeBar}}"')
  const loop = xml.slice(start, end)
  assert.ok(start > 0 && end > start)
  if (experiment === 'direct') {
    // Read-only text in insertion order. Page.tsx refuses this path if
    // nodes are reordered or any input, image or interactive role appears.
    assert.ok(loop.includes('nodes[item].text'))
    return xml.replace(
      loop,
      `  <view wx:for="{{nodes}}" wx:key="id" class="sx" style="{{item.css}}"
        aria-role="text" aria-label="{{item.label === null ? item.text : item.label}}"
        aria-hidden="{{item.label === ''}}">{{item.text}}</view>\n`,
    )
  }
  if (experiment === 'text') {
    const startBody = loop.indexOf('    <input ')
    const endBody = loop.lastIndexOf('  </block>')
    assert.ok(startBody > 0 && endBody > startBody && loop.includes('nodes[item][4]'))
    const body = loop.slice(startBody, endBody)
    return xml.replace(
      body,
      `    <view wx:if="{{nodes[item][3] === 'text'}}" class="sx"
        style="{{styles[nodes[item][1]]}}top:{{nodes[item][2]}}px;" aria-role="text"
        aria-label="{{nodes[item][5] === null ? nodes[item][4] : nodes[item][5]}}"
        aria-hidden="{{nodes[item][5] === ''}}">{{nodes[item][4]}}</view>
    <block wx:else>\n` +
        body +
        '    </block>\n',
    )
  }
  const view = loop.match(/<view wx:else class="sx".*?<\/view>/s)?.[0].replace(' wx:else', '')
  assert.ok(start > 0 && end > start && view?.includes('nodes[item][4]'))
  const indices = Array.from({ length: 24 }, (_, i) => i)
  const guard = indices
    .map((i) => 'order[' + i + '] === ' + i + ' && nodes[' + i + "][3] === 'text'")
    .join(' && ')
  const literal = indices
    .map((i) => {
      const v = experiment === 'split' ? view.replaceAll('nodes[item][4]', 's' + i) : view
      return v.replaceAll('[item]', '[' + i + ']')
    })
    .join('\n')
  const code =
    '<block wx:if="{{order.length === 24 && ' +
    guard +
    '}}">\n' +
    literal +
    '\n</block>\n<block wx:else>\n' +
    loop +
    '</block>\n'
  return xml.replace(loop, code)
}
export async function buildPeer(
  d,
  {
    root = miniRoot,
    rounds = 6,
    experiment,
    warmup = isList(experiment) ? 8 : 12,
    count = isList(experiment) ? 50 : 100,
    endpoint,
  } = {},
) {
  const list = isList(experiment)
  if (list) assert.ok((count + warmup) * 1212 + 24 <= 100000)
  validateExperiment(experiment, d.name)
  assert.ok(
    Number.isInteger(rounds) &&
      rounds >= 1 &&
      rounds <= 12 &&
      Number.isInteger(warmup) &&
      warmup >= 1 &&
      Number.isInteger(count) &&
      count >= 1 &&
      count + warmup < 200,
  )
  if (endpoint) assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+\/bench\/[a-f0-9]{32}$/)
  const out = join(root, d.name)
  mkdirSync(out, { recursive: true })
  const project = { ...d.project, projectname: 'SinexPeers' }
  const dataFormat = experiment === 'plain' || experiment === 'direct' ? 'plain' : 'indexed'
  if (endpoint && d.name === 'wechat') project.setting = { urlCheck: false }
  const config = validate({
    id: 'dev.sinex.peer.mini',
    name: 'Sinex Peers',
    entry: join(fixtures, list ? 'ListPage.tsx' : 'Page.tsx'),
    mini: { [d.name]: { project, setDataMode: 'direct', safeBottom: false, dataFormat } },
  })
  const bundle = bundleFor(resolve('.'), config, d.name)
  const constants = JSON.stringify({ rounds, warmup, count, endpoint, experiment })
  const page = join(out, 'pages/home/index.')
  let rows
  if (experiment === 'rows' || experiment === 'list') {
    // Keep the production, dialect-specific template intact in each branch.
    const settings = { ...config.mini[d.name], dataFormat: 'rows' }
    await buildMini(
      resolve('.'),
      out,
      { ...config, mini: { [d.name]: settings } },
      d,
      bundle,
      'device-probe',
    )
    rows = read(page + d.markup)
  }
  await buildMini(
    resolve('.'),
    out,
    config,
    d,
    async (bootstrap) => {
      assert.ok(bootstrap.startsWith('Page(App(') && bootstrap.endsWith('));'))
      return bundle(bootstrap.slice(0, -3) + ',' + constants + '));')
    },
    'device-probe',
  )
  const main = experimentTemplate(read(page + d.markup), experiment)
  const attr = d.directive + (d.separator ?? ':')
  const templates = rows
    ? `<block ${attr}if="{{mode === 'rows'}}">${rows}</block>\n<block ${attr}else>${main}</block>`
    : experiment === 'template'
      ? `<block ${attr}if="{{mode === 'template'}}">${rowTemplateMarkup(d, main, ['view', 'text', 'text'])}</block>\n<block ${attr}else>${main}</block>`
      : main
  writeFileSync(page + d.markup, markup(d, templates, list))
  appendFileSync(page + d.stylesheet, '\n' + read(join(fixtures, 'page.css')))
  if (list) appendFileSync(page + d.stylesheet, '\n' + read(join(fixtures, 'list.css')))
  return out
}
export const dialect = (name) => {
  const d = miniPrograms.find((d) => d.name === name)
  assert.ok(d, 'Unknown mini-program target')
  return d
}
