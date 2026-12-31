import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { pageState } from '../tests/support/mini.mjs'

import { loadWechat } from '../tests/support/wechat.mjs'
const { wechatPage, draw, cwd, base } = loadWechat()
const page = wechatPage()
const { data, setData } = pageState()
const sizes = []
const host = {
  setData(patch) {
    sizes.push(Buffer.byteLength(JSON.stringify(patch)))
    setData(patch)
  },
}
const tree = () => draw(data).children[0].children
const row = (title) => tree().find((node) => node.children[0] === title)
function press(title) {
  const node = row(title)
  assert.equal(node.attr.bindtap, 'tap')
  page.tap.call(host, { currentTarget: { dataset: { id: node.attr['data-id'] } } })
}
page.onLoad.call(host)
assert.equal(tree().find((n) => n.tag === 'wx-image').attr.src, '/sinex-assets/mark.png')
assert.ok(row('Add one').attr.style.includes('left:46px;'))
assert.equal(row('Add one').attr.ariaLabel, 'Increment')
assert.equal(row('0').attr.ariaLabel, '0')
assert.equal(row('Switch the theme').attr.ariaHidden, true)
press('Add one')
assert.ok(row('1'))
assert.equal(row('1').attr.ariaLabel, '1')
const field = tree().find((n) => n.tag === 'wx-input')
assert.equal(field.attr.bindinput, 'input')
assert.equal(field.attr.bindconfirm, 'submit')
assert.equal(field.attr.ariaLabel, 'New task')
const edit = { currentTarget: { dataset: { id: field.attr['data-id'] } }, detail: { value: '新任务' } }
assert.equal(page.input.call(host, edit), '新任务')
assert.equal(tree().find((n) => n.tag === 'wx-input').attr.value, '新任务')
page.submit.call(host, edit)
assert.equal(tree().find((n) => n.tag === 'wx-input').attr.value, '')
assert.ok(row('新任务'))
const task =
  'Entry for the mobile and desktop layout review with different font sizes and accessible controls'
page.input.call(host, { ...edit, detail: { value: task } })
page.submit.call(host, edit)
assert.ok(row('Entry for the mobile and desktop layout'))
assert.ok(row('review with different font sizes and'))
assert.ok(row('accessible controls'))
assert.ok(
  tree().some((node) => node.attr.ariaLabel === task && node.attr.style.includes('height:63px')),
)
press('中文')
assert.ok(row('今日任务'))
press('EN')
const listStart = sizes.length
press('Explore 100,000 rows')
assert.ok(row('Record 1'))
for (let block = 1; block <= 16; block++) {
  page.onPageScroll.call(host, { scrollTop: 160 + block * 624 })
  assert.ok(row('Record ' + (block * 12 + 1)))
  const rows = tree().filter((n) => n.children[0]?.startsWith?.('Record '))
  for (let index = 1; index < rows.length; index++) {
    const y = (node) => Number(node.attr.style.match(/top:([\d.]+)px;/)[1])
    assert.equal(y(rows[index]) - y(rows[index - 1]), 52)
    assert.ok(rows[index].attr.style.includes('font-weight:700'))
  }
}
page.onPageScroll.call(host, { scrollTop: data.height - 844 })
assert.ok(row('Record 100000'))
assert.ok(tree().length < 180)
const count = sizes.length
page.onUnload.call(host)
assert.equal(count, sizes.length)
assert.ok(sizes[0] < 5120, 'Initial setData payload grew above the fixture budget')
assert.ok(sizes[1] <= 20, 'Text-only updates must not retransmit style, order or duplicate labels')
assert.ok(Math.max(...sizes) < 8192, 'List commit grew above the fixture budget')
const moves = sizes.slice(listStart + 2, -1)
assert.equal(moves.length, 15)
assert.ok(Math.max(...moves) < 3072, 'Steady list updates should reuse retained styles')
const report = {
  firstBytes: sizes[0],
  incrementBytes: sizes[1],
  maxBytes: Math.max(...sizes),
  listOpenBytes: sizes[listStart],
  blockMeanBytes: Math.round(moves.reduce((a, b) => a + b) / moves.length),
  blockMaxBytes: Math.max(...moves),
  endJumpBytes: sizes.at(-1),
  patches: count,
  totalBytes: sizes.reduce((a, b) => a + b),
  pageBytes: readFileSync(join(cwd, base + '.js')).length,
  sizes,
}
assert.ok(report.pageBytes < 215040, 'Studio should not include unused portable URL polyfills')
mkdirSync('test-results', { recursive: true })
writeFileSync('test-results/wechat.json', JSON.stringify(report, null, 2) + '\n')
console.log('Compiled WeChat template + page JS passed.', report)
