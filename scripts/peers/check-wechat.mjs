import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createMiniState } from 'sinex/mini-testing'
import { validate } from '../../packages/cli/dist/config.js'
import { portable } from '../../packages/cli/dist/portable.js'
import { loadWechat } from '../../tests/support/wechat.mjs'

const temp = mkdtempSync(join(tmpdir(), 'sinex-wcc-list-'))
try {
  const compiled = []
  for (const rowTemplate of [undefined, ['view', 'text', 'text']]) {
    const config = validate({
      id: 'dev.sinex.rows',
      name: 'Sinex Rows',
      entry: 'tests/peers/android/List.tsx',
      mini: { wechat: { rowTemplate } },
    })
    const folder = join(temp, rowTemplate ? 'template' : 'indexed')
    await portable(resolve('.'), config, 'wechat', false, true, { out: join(folder, 'dist/wechat') })
    compiled.push(loadWechat(folder))
  }
  // The optimized template omits no-op tap bindings, the view's empty text
  // child and false/default accessibility attributes on passive elements.
  function readList(tree) {
    const container = tree.children[0]
    assert.equal(container.tag, 'wx-view')
    return {
      style: container.attr.style,
      entries: Array.from(container.children, ({ tag, attr, children }) => {
        assert.ok(!attr.ariaDisabled && !attr.ariaChecked)
        const hidden = String(attr.ariaHidden) === 'true'
        const text = children.join('')
        assert.equal(hidden, text === '')
        if (!hidden) {
          assert.equal(attr.ariaRole, 'text')
          assert.equal(attr.ariaLabel, text)
        }
        return { tag, class: attr.class, style: attr.style, text, hidden }
      }),
    }
  }

  let views = 0,
    nodes = 0
  for (const pixelRatio of [2, 3]) {
    const viewport = { windowWidth: 320, windowHeight: 416, pixelRatio }
    const both = compiled.map(({ wechatPage, draw }) => {
      const host = createMiniState()
      const page = wechatPage(viewport)
      page.onLoad.call(host, {})
      return { host, page, draw }
    })
    for (const width of [320, 379, 380, 390, 412, 768, 320]) {
      viewport.windowWidth = width
      for (const { host, page } of both) page.onResize.call(host, { size: viewport })
      const top = width < 380 ? 140 : 148
      for (const first of [1, 13, 70297, 25, 99993, 1]) {
        const scrollTop = first === 1 ? 0 : top + (first - 1) * 52
        const [indexed, template] = both.map(({ host, page, draw }) => {
          page.onPageScroll.call(host, { scrollTop })
          return readList(draw(host.data))
        })
        const context = JSON.stringify({ width, pixelRatio, first })
        assert.deepEqual(template, indexed, context)
        const records = both[1].host.data.rowValues
        assert.ok(records?.length >= 8, context)
        assert.equal(records.length * 3 + 1, indexed.entries.length)
        const start = indexed.entries.findIndex((v) => v.text === 'Record ' + first)
        assert.ok(start > 0, context)
        for (let j = 0; j < 8; j++) {
          const cell = start + 3 * j
          assert.equal(indexed.entries[cell].text, 'Record ' + (first + j))
          assert.equal(indexed.entries[cell + 1].text, 'ID ' + String(first + j).padStart(6, '0'))
          assert.ok(
            indexed.entries[cell - 1].style.includes('top:' + (top + (first + j - 1) * 52) + 'px;'),
            context,
          )
        }
        views++
        nodes += indexed.entries.length
      }
    }
    for (const { host, page } of both) page.onUnload.call(host)
  }
  console.log(
    'WCC indexed and row template matched across ' + views + ' list states and ' + nodes + ' nodes',
  )
} finally {
  rmSync(temp, { recursive: true, force: true })
}
