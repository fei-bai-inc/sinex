import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chromium, webkit } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { androidStats, scrollSensitivity } from './stats.mjs'
import { miniStats } from './mini-stats.mjs'
import { touchStats } from './touch-stats.mjs'

const dir = resolve('test-results/report')
await mkdir(dir, { recursive: true })
const url = new URL('../../dist/sinex-peers.html', import.meta.url).href
const raw = async (name) => JSON.parse(await readFile('docs/results/peers/' + name + '.json'))
const data = await raw('android')
const repeatedList = await raw('confirm/android')
const sensitivity = scrollSensitivity(data)
const touch = await raw('touch')
const runtimes = ['sinex', 'nativeview', 'flutter', 'reactnative']
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const width of [1360, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: width > 800 ? 1000 : 844 } })
      page.setDefaultTimeout(30000)
      const errors = []
      page.on('console', (message) => {
        if (['warning', 'error'].includes(message.type())) console.warn(message.text().slice(0, 180))
      })
      page.on('pageerror', (err) => errors.push(err.message))
      page.on('request', (req) => {
        if (/^https?:/.test(req.url())) errors.push(req.url())
      })
      await page.route(/^https?:/, (route) => route.abort())
      // The offline archive embeds all screenshots. Wait for the table, then
      // decode the originals in the image checks below.
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 })
      const get = (id) => page.locator('#' + id)
      const rows = (id) => get(id).locator('tbody tr')
      await rows('main').first().waitFor()
      const checkWidth = async () =>
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          width,
          engine.name() + ' ' + width,
        )
      assert.deepEqual(errors, [])
      await checkWidth()
      const path = join(dir, 'peers-' + engine.name() + '-' + width)
      // Full-section captures may span several viewports. Keep the sticky
      // navigation in document flow so it cannot cover a measurement row.
      const capture = (id) =>
        get(id).screenshot({
          path: path + '-' + id + '.png',
          style: 'header { position: static !important } :focus-visible {outline: none !important}',
        })
      await page.screenshot({ path: path + '.png' })
      assert.equal(await rows('main').count(), 4)
      for (const n of runtimes.slice(1)) {
        await get('reference').selectOption(n)
        const current = androidStats(data, 'sinex').summary,
          ref = androidStats(data, n).summary
        const summary = await get('delta').innerText()
        assert.ok(summary.includes(Math.abs(current.pooledP99 - ref.pooledP99).toFixed(2) + ' ms'))
        assert.ok(summary.includes(Math.abs(current.pss - ref.pss).toFixed(2) + ' MiB'))
        await checkWidth()
      }
      assert.equal(await page.locator('.dot').count(), data.runs.length)
      for (const [i, name] of runtimes.entries()) {
        const s = androidStats(data, name).summary
        const values = await rows('main').nth(i).locator('td').allTextContents()
        assert.equal(values[0], s.fps.toFixed(2))
        assert.equal(values[1], s.p95.toFixed(2))
        assert.equal(values[2], s.pooledP99.toFixed(2))
        assert.equal(values[3], s.slow + ' · ' + s.slowPct.toFixed(2) + '%')
        assert.equal(values[5], s.pss.toFixed(2))
      }
      await get('field').selectOption('cpuMs')
      await page.locator('.dot[data-n="flutter"][data-r="10"]').press('Enter')
      assert.equal(await get('app').inputValue(), 'flutter')
      assert.equal(await get('round').inputValue(), '10')
      await get('round').selectOption('12')
      await get('app').selectOption('sinex')
      const stats = androidStats(data, 'sinex').rows[11]
      assert.ok((await get('trace-data').innerText()).includes(stats.fps.toFixed(2) + ' FPS'))
      await get('cursor').press('Home')
      assert.match(await get('readout').innerText(), /第 1 \/ .*窗口外/)
      await get('cursor').press('ArrowRight')
      assert.match(await get('readout').innerText(), /第 2 \//)
      await get('scroll-repeat').locator('summary').click()
      for (const [i, name] of runtimes.entries()) {
        const values = await rows('repeat-table').nth(i).locator('td').allTextContents()
        const s = androidStats(repeatedList, name).summary
        assert.equal(values[1], s.p95.toFixed(2))
        assert.equal(values[2], s.pooledP99.toFixed(2))
        assert.equal(values[4], (s.cpuMs / 1000).toFixed(2))
      }
      if (engine === chromium && width === 1360) {
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          get('raw-scroll-repeat').click(),
        ])
        assert.deepEqual(JSON.parse(await readFile(await download.path())), repeatedList)
        await capture('scroll-repeat')
      }
      await get('scroll-repeat').locator('summary').click()
      await get('sensitivity').locator('summary').click()
      assert.equal(await get('omit').inputValue(), '2')
      assert.equal(await get('omit').locator('option').count(), 12)
      if (engine === chromium && width === 1360) {
        await capture('sensitivity')
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          get('raw-sensitivity').click(),
        ])
        assert.deepEqual(JSON.parse(await readFile(await download.path())), sensitivity)
      }
      for (const index of [1, 9, 11, 0]) {
        const { omitted, stats } = sensitivity[index]
        await get('omit').selectOption(String(omitted))
        for (const [i, name] of runtimes.entries()) {
          const values = await rows('sensitivity-table').nth(i).locator('td').allTextContents()
          assert.equal(values[1], stats[name].p95Ms.toFixed(2))
          assert.equal(values[2], stats[name].pooledP99Ms.toFixed(2))
        }
        assert.ok((await get('omit-info').innerText()).includes(stats.sinex.pooledP99Ms.toFixed(2)))
        await checkWidth()
      }
      await get('sensitivity').locator('summary').click()
      await get('scroll-tails').locator('summary').click()
      await get('pacing').locator('summary').click()
      assert.equal(await rows('pace').count(), 2)
      assert.equal(await rows('pace').last().locator('td').nth(4).innerText(), '0.695')
      await get('pacing').locator('summary').click()
      assert.equal(await rows('more').count(), 4)
      for (const [j, cells] of [1, 24].entries()) {
        await get('touch-loads').locator('button').nth(j).click()
        for (const [k, name] of runtimes.entries()) {
          const stats = touchStats(touch, name, cells)
          const values = await rows('touch-table').nth(k).locator('td').allTextContents()
          assert.equal(values[0], stats.first50.toFixed(2))
          assert.equal(values[1], stats.p50.toFixed(2))
          assert.equal(values[2], stats.p95.toFixed(2))
          assert.equal(values.at(-1), String(stats.multiple))
          await get('tap-app').selectOption(name)
          assert.ok(
            (await get('tap-value').innerText()).includes('末帧 ' + stats.max.toFixed(2) + ' ms'),
          )
          await get('tap-cursor').press('Home')
          const e = stats.events[0]
          assert.ok((await get('tap-value').innerText()).startsWith('第 1 轮 · 第 ' + e.step + ' 次'))
        }
        await get('tap-app').selectOption('sinex')
      }
      await capture('touch')
      await page.locator('#touch-details summary').click()
      if (touch.control) {
        assert.equal(await rows('release-table').count(), 2)
        await get('tap-batch').selectOption('control')
        assert.ok(await get('tap-app').isDisabled())
        const control = touchStats(touch.control, 'sinex', 24)
        assert.ok((await get('tap-value').innerText()).includes('末帧 ' + control.max.toFixed(2)))
        assert.equal(
          (await rows('release-table').first().locator('td').allTextContents())[1],
          control.p50.toFixed(2),
        )
        await get('tap-batch').selectOption('prior')
        assert.match(await get('tap-value').innerText(), /第 7 轮 · 第 22 次 .*末帧 1160\.25 ms/)
        await get('touch-loads').locator('button').first().click()
        assert.match(await get('tap-value').innerText(), /第 5 轮 · 第 28 次 .*末帧 220\.85 ms/)
        await get('tap-batch').selectOption('input')
        await page.locator('#release summary').click()
        assert.equal(await rows('touch-prior').count(), 4)
        if (await get('repeat').isVisible()) {
          const repeat = await raw('confirm/touch')
          assert.equal(await rows('touch-repeat').count(), 5)
          const archived = touchStats(repeat.control, 'sinex', 1)
          await get('tap-batch').selectOption('repeat-control')
          assert.ok((await get('tap-value').innerText()).includes('末帧 ' + archived.max.toFixed(2)))
          await get('tap-batch').selectOption('repeat')
          await get('tap-app').selectOption('nativeview')
          assert.ok(
            (await get('tap-value').innerText()).includes(
              '末帧 ' + touchStats(repeat, 'nativeview', 1).max.toFixed(2),
            ),
          )
        }
      }
      assert.equal(await rows('touch-load').count(), touch.control ? 5 : 4)
      await page.locator('nav [href="#mini"]').click()
      for (const [i, name] of ['wechat', 'douyin'].entries()) {
        const mini = await raw(name)
        const windows = await Promise.all([1, 2].map((b) => raw('probes/' + name + '-list-' + b)))
        const templates = await Promise.all([1, 2].map((b) => raw('probes/' + name + '-template-' + b)))
        const pair = await Promise.all(
          (name === 'wechat' ? ['wx-7', 'wx-8'] : ['dy-1', 'dy-2']).map((f) => raw('probes/' + f)),
        )
        await get('hosts').locator('button').nth(i).click()
        await get('template-pairs').locator('summary').click()
        for (const [j, load] of [12, 28].entries()) {
          await get('window-loads').locator('button').nth(j).click()
          assert.equal(await rows('template-rounds').count(), 6)
          const byRound = templates.flatMap((batch) =>
            ['native', 'sinex', 'template'].map((mode) => miniStats(batch, mode, load).p95ByRound),
          )
          for (let k = 0; k < 6; k++)
            assert.deepEqual(
              await rows('template-rounds').nth(k).locator('td').allTextContents(),
              byRound.map((values) => values[k].toFixed(2)),
            )
          const better = name === 'wechat' && load === 28 ? 9 : 12
          assert.equal(
            await get('template-paired-result').innerText(),
            '换入 ' +
              load +
              ' 行时，两批共 12 轮。行模板有 12 轮 P95 低于默认模板，手写原生有 ' +
              better +
              ' 轮低于行模板。',
          )
          for (const [target, batches, third] of [
            ['window-table', windows, 'rows'],
            ['template-table', templates, 'template'],
          ])
            for (const [k, mode] of ['native', 'sinex', third].entries()) {
              const [a, b] = batches.map((w) => miniStats(w, mode, load))
              assert.deepEqual(await rows(target).nth(k).locator('td').allTextContents(), [
                a.p50.toFixed(2),
                a.p95.toFixed(2),
                b.p50.toFixed(2),
                b.p95.toFixed(2),
                b.before.toFixed(3),
                b.host.toFixed(3),
                String(b.bytes),
              ])
            }
        }
        await get('template-pairs').locator('summary').click()
        if (engine === chromium && width === 1360) {
          const [result] = await Promise.all([
            page.waitForEvent('download'),
            get('raw-templates').click(),
          ])
          const files = JSON.parse(await readFile(await result.path()))
          assert.deepEqual(
            files.map((t) => t.result),
            templates,
          )
          assert.deepEqual(
            files.map((t) => t.host),
            await Promise.all([1, 2].map((b) => raw('probes/' + name + '-template-' + b + '-host'))),
          )
          const [download] = await Promise.all([
            page.waitForEvent('download'),
            get('raw-windows').click(),
          ])
          assert.deepEqual(JSON.parse(await readFile(await download.path())), windows)
          await capture('mini-window')
        }
        const size = (await raw('sizes')).find((s) => s.platform === name)
        assert.equal(await rows('size-table').count(), 2)
        const sizeCells = await rows('size-table').last().locator('td').allTextContents()
        assert.equal(sizeCells.at(-1), (size.sinex.total / 1024).toFixed(2))
        assert.equal(await get('we-experiment').isVisible(), name === 'wechat')
        if (name === 'wechat') {
          await get('we-experiment').locator('summary').click()
          assert.equal(await rows('experiments').count(), 7)
          assert.equal(await rows('experiments').nth(2).locator('td').last().innerText(), '303')
        }
        await get('paired-mini').locator('summary').click()
        assert.equal(await rows('payloads').count(), 2)
        assert.equal(await rows('payloads').last().locator('td').nth(3).innerText(), '20,935')
        for (const [j, cells] of [1, 24].entries()) {
          await get('loads').locator('button').nth(j).click()
          for (const [i, mode] of ['native', 'sinex', 'rows'].entries()) {
            const compared = pair.map((p) => miniStats(p, mode, cells))
            assert.deepEqual(await rows('paired-result').nth(i).locator('td').allTextContents(), [
              ...compared.flatMap((s) => [s.p50.toFixed(2), s.p95.toFixed(2)]),
              String(compared[0].bytes),
            ])
          }
          for (const [k, mode] of ['native', 'sinex', 'binding'].entries()) {
            const s = miniStats(mini, mode, cells)
            const values = await rows('micro').nth(k).locator('td').allTextContents()
            assert.equal(values[0], s.p50.toFixed(2))
            assert.equal(values[1], s.p95.toFixed(2))
            assert.equal(values.at(-1), String(s.bytes))
          }
          assert.equal(await get('bars').locator('.bar').count(), 3)
          await checkWidth()
        }
        if (engine === chromium && width === 1360) {
          const [download] = await Promise.all([page.waitForEvent('download'), get('raw-mini').click()])
          assert.deepEqual(JSON.parse(await readFile(await download.path())), mini)
          const [paired] = await Promise.all([page.waitForEvent('download'), get('raw-paired').click()])
          assert.deepEqual(JSON.parse(await readFile(await paired.path())), pair)
          await capture('paired-mini')
        }
        await get('paired-mini').locator('summary').click()
      }
      await capture('mini')
      await get('mini-by-round').locator('summary').click()
      assert.equal(await rows('mini-runs').count(), 3)
      assert.match(await get('motion-overview').innerText(), /93 张途中截图，1,418 \/ 1,418/)
      for (const [index, phase] of ['forward', 'reverse'].entries()) {
        const { runs } = await raw('motion/' + phase + '/audit')
        await get('motion-mode').locator('button').nth(index).click()
        for (const target of [1, 328, 165]) {
          await get('motion-step').fill(String(target))
          assert.ok((await get('motion-position').innerText()).includes('第 ' + target + ' 步'))
          const descriptions = await get('motion-shots').locator('.motion-info').allTextContents()
          for (const [i, id] of runtimes.entries()) {
            const eligible = runs[id].records.filter((r) => r.step > 0 && r.step < 329)
            const expected = eligible.toSorted(
              (a, b) => Math.abs(target - a.step) - Math.abs(target - b.step),
            )[0]
            assert.equal(
              descriptions[i],
              '第 ' +
                expected.step +
                ' 步 · 第 ' +
                expected.first +
                '–' +
                (expected.first + expected.cards.length - 1) +
                ' 行',
            )
            assert.equal(
              await rows('motion-stats').nth(i).locator('td').first().innerText(),
              String(eligible.length),
            )
          }
        }
        await checkWidth()
      }
      await get('motion-interrupted').locator('summary').click()
      assert.match(await get('motion-interrupted-text').innerText(), /60 张截图/)
      if (engine === chromium && width === 1360) {
        const [download] = await Promise.all([page.waitForEvent('download'), get('raw-motion').click()])
        const saved = JSON.parse(await readFile(await download.path()))
        for (const phase of ['forward', 'reverse', 'stalled']) {
          assert.deepEqual(saved[phase].capture, await raw('motion/' + phase + '/capture'))
          assert.deepEqual(
            saved[phase].audit,
            phase === 'stalled' ? null : await raw('motion/' + phase + '/audit'),
          )
        }
      }
      for (const [container, n] of [
        ['shots', 4],
        ['motion-shots', 4],
        ['motion-stalled', 2],
        ['grid-shots', 4],
        ['mini-shots', 2],
        ['wechat-template-shots', 2],
        ['douyin-template-shots', 2],
        ['deep-shots', 2],
        ['first-shots', 2],
        ['rows-shots', 2],
      ]) {
        if (container === 'first-shots') await get('first-list').locator('summary').click()
        if (container === 'rows-shots') await get('rows-completion').locator('summary').click()
        const images = get(container).locator('img')
        if (engine === chromium && width === 1360) {
          await capture(container)
        }
        assert.equal(await images.count(), n)
        assert.ok(
          await images.evaluateAll(
            (list, expected) =>
              list.every(
                (img) =>
                  img.complete && (expected ? img.naturalWidth === expected : img.naturalWidth > 750),
              ),
            container === 'wechat-template-shots' ? 709 : undefined,
          ),
        )
        const checkDownloads = engine === chromium && width === 1360
        for (let j = 0; j < (checkDownloads ? n : 1); j++) {
          await get(container).locator('button').nth(j).click()
          assert.equal(await get('zoom').isVisible(), true)
          const image = await images.nth(j).getAttribute('src')
          assert.equal(await get('original').getAttribute('href'), image)
          if (checkDownloads) {
            // Exercise the manual save link individually, at a human download cadence.
            await delay(1000)
            console.log('Verifying PNG', await get('original').getAttribute('download'))
            const [download] = await Promise.all([
              page.waitForEvent('download'),
              get('original').click(),
            ])
            assert.equal(download.suggestedFilename(), await get('original').getAttribute('download'))
            assert.equal(
              createHash('sha256')
                .update(await readFile(await download.path()))
                .digest('hex'),
              createHash('sha256')
                .update(Buffer.from(image.split(',')[1], 'base64'))
                .digest('hex'),
            )
          }
          await get('close').click()
          assert.equal(await get('zoom').isVisible(), false)
        }
      }
      assert.doesNotMatch(await page.locator('main').innerText(), /undefined|NaN|__DATA__/)
      await checkWidth()
      assert.deepEqual(errors, [])
      console.log(
        engine.name(),
        width,
        '· verified offline tables, sample selection and original screenshots',
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
