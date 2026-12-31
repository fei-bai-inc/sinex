import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { Paragraph, Text, View, wrapText, measureText } from 'sinex'
import { render } from 'sinex/testing'
import { readFileSync } from 'node:fs'
import { validate } from '../packages/cli/dist/config.js'
import { fontCss, miniFontCss } from '../packages/cli/dist/fonts.js'

test('mini Chinese subsetting includes the whole output, escaped code points and explicit dynamic text', async () => {
  const base = { id: 'test.myapp', name: 'Example', fontPreset: 'zh-Hans', miniFontSubset: true }
  const config = validate({
    ...base,
    mini: {
      wechat: { fontSubset: '山' },
      douyin: { fontSubset: false },
      baidu: { inlineFallback: false },
    },
  })
  const render = (target, source) => miniFontCss('.', config, target, Buffer.from(source))
  const output = await render('wechat', String.raw`\u8fdc`)
  assert.ok(Buffer.byteLength(output) < 100000)
  assert.ok(output.includes('SinexFallback'))
  assert.ok(output === (await render('alipay', '山远山')))
  assert.ok(output === (await render('alipay', String.raw`\u{8FDC}山`)))
  assert.ok(output !== (await render('alipay', '远')))
  assert.ok(output !== (await render('wechat', '林')))
  assert.ok((await render('douyin', '远山')) === fontCss('.', config, true))
  assert.ok(!(await render('baidu', '远山')).includes('SinexFallback'))
  assert.throws(() => validate({ ...base, fontPreset: undefined }), /miniFontSubset/)
  assert.throws(() => validate({ ...base, miniFontSubset: 123 }), /miniFontSubset/)
})

const task =
  'Entry for the mobile and desktop layout review with different font sizes and accessible controls'
const expected = [
  'Entry for the mobile and desktop layout',
  'review with different font sizes and',
  'accessible controls',
]

test('Simplified Chinese preset has native and compressed variants and per-target size controls', () => {
  const app = { id: 'test.myapp', name: 'Example', fontPreset: 'zh-Hans' }
  const c = validate(app)
  assert.equal(readFileSync(c.fallbackFont).readUInt32BE(0), 0x10000)
  assert.match(readFileSync(c.fallbackFontLicense, 'utf8'), /SIL OPEN FONT LICENSE/)
  const web = fontCss('.', c)
  assert.match(web, /sinex-fallback\.woff2/)
  const mini = fontCss('.', c, true)
  assert.ok(mini.includes('SinexFallback'))
  assert.match(mini.split('SinexFallback').at(-1), /data:font\/woff2;base64,d09GMg/)
  assert.ok(Buffer.byteLength(mini) < 1500 * 1024)
  const tiny = fontCss('.', c, true, false)
  assert.ok(!tiny.includes('SinexFallback') && tiny.includes('SinexManrope'))
  assert.ok(Buffer.byteLength(tiny) < 96 * 1024)
  assert.throws(() => validate({ ...app, fallbackFont: 'custom.ttf' }), /fontPreset/)
  assert.throws(() => validate({ ...app, fontPreset: 'typo' }), /fontPreset/)
})

test('Manrope advances use kerning and scale proportionally across weights', () => {
  assert.equal(measureText('Entry', { fontSize: 16 }), 39.136)
  for (const weight of ['regular', 'bold']) {
    const m = (s) => measureText(s, { fontSize: 18, weight })
    assert.ok(m('To') < m('T') + m('o'))
    assert.equal(measureText('To', { weight, fontSize: 36 }), m('To') * 2)
    assert.equal(m('测试'), 36)
    assert.equal(m('e\u0301'), m('e'))
  }
  for (const width of [276, 286, 296]) assert.deepEqual(wrapText(task, { width }), expected)
})

test('line breaks preserve graphemes, blank lines, CJK punctuation and a final ellipsis', () => {
  const opts = { width: 48, fontSize: 16 }
  assert.deepEqual(wrapText(' A\tB\r\n\r\nC ', opts), ['A B', '', 'C'])
  assert.deepEqual(wrapText('中文标点，断行测试。', opts), ['中文标', '点，断', '行测', '试。'])
  const family = '👨‍👩‍👧‍👦',
    coder = '👩🏽‍💻'
  assert.deepEqual(wrapText(family + coder + 'e\u0301', { width: 16, fontSize: 16 }), [
    family,
    coder,
    'e\u0301',
  ])
  assert.deepEqual(wrapText(family + coder + 'A', { width: 32, fontSize: 16, maxLines: 1 }), [
    family + '…',
  ])
  const limited = wrapText(task, { width: 276, maxLines: 2 })
  assert.equal(limited.length, 2)
  assert.ok(limited[1].endsWith('…'))
  for (const line of limited) assert.ok(measureText(line) <= 276)
  assert.deepEqual(wrapText('A\nB', { width: 50, maxLines: 1 }), ['A…'])
  assert.throws(() => wrapText('abc', { width: 10, maxLines: 0 }), /limits/)
  assert.throws(() => wrapText('abc', { width: -1 }), /limits/)
  assert.throws(() => measureText('abc', { fontSize: 0 }), /fontSize/)
})

test('paragraphs reflow during layout, preserve line ids and remove old line boxes', () => {
  const metrics = []
  const element = (text, color = '#123456') =>
    h(
      View,
      { style: { gap: 7, padding: 10 } },
      h(Paragraph, { lineHeight: 21, style: { color } }, text),
      h(Text, {}, 'after'),
    )
  const test = render(element(task), {
    viewport: { width: 296, height: 400, scale: 1 },
    trace: (m) => metrics.push(m),
  })
  assert.equal(metrics.length, 1)
  assert.equal(test.byLabel('after').y, 80)
  assert.deepEqual(
    [...test.display].slice(0, 3).map((n) => n.text),
    expected,
  )
  const first = test.byLabel(expected[0]).id
  test.resize({ width: 296, height: 400, scale: 3 })
  assert.equal(metrics.at(-1).changed, 0)
  test.render(element(task, '#000000'))
  assert.equal(test.byLabel(expected[0]).id, first)
  assert.equal(metrics.at(-1).changed, 3)
  test.resize({ width: 1024, height: 400, scale: 2 })
  assert.equal(test.byLabel(task).id, first)
  assert.equal(test.byLabel('after').y, 38)
  assert.equal(test.display.size, 2)
  test.render(element('A\nB\nC'))
  assert.equal(test.display.size, 4)
  test.render(element('final'))
  assert.equal(test.display.size, 2)
  assert.equal(test.byLabel('final').id, first)
  test.unmount()
  assert.equal(test.display.size, 0)
})
