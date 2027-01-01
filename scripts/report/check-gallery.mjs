import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium, webkit } from '@playwright/test'
import { cases, hash } from './hosts.mjs'

const gallery = new URL('../../dist/sinex-screens.html', import.meta.url).href
const recorded = JSON.parse(
  await readFile(new URL('../../docs/results/mini-visual.json', import.meta.url)),
)
const out = 'test-results/report'
await mkdir(out, { recursive: true })
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const width of [1680, 390]) {
      const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 1030 } })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route(/^https?:/, (r) => {
        errors.push(r.request().url())
        return r.abort()
      })
      const start = Date.now()
      try {
        await page.goto(gallery, { waitUntil: 'domcontentloaded', timeout: 60000 })
        await page.locator('#hostShots img').first().waitFor()
      } catch (cause) {
        console.error('Gallery navigation failed', {
          browser: engine.name(),
          width,
          url: page.url(),
          elapsedMs: Date.now() - start,
          errors,
        })
        throw cause
      }
      const click = (root, key) => page.locator('#' + root + ' [data-key="' + key + '"]').click()
      const plate = page.locator('#plate')
      const fullset = new Set()
      const shots = page.locator('#hostShots img')
      const capture = async (name) => {
        if (engine === chromium && width > 1000) {
          await plate.screenshot({ path: out + '/' + name + '.png' })
        }
      }
      const check = async (id, aligned) => {
        const state = await shots.evaluateAll(async (images) => {
          await Promise.all(images.map((el) => el.decode()))
          return images.map((el) => {
            const { width, height, top } = el.getBoundingClientRect()
            const area = el.closest('button').getBoundingClientRect()
            return [
              el.naturalWidth,
              el.naturalHeight,
              ((area.top - top) * el.naturalHeight) / height,
              (area.height * el.naturalHeight) / height,
              area.width,
              width,
            ]
          })
        })
        const pair = id === 'studio-bottom' || id.startsWith('palette-')
        assert.equal(state.length, pair ? 2 : 5, id)
        const stride = id.startsWith('stride-')
        const pixels = [
          [756, 1638],
          [786, 1704],
          stride ? [780, 1688] : [390, 844],
          [1206, 2622],
          [1080, 2424],
        ]
        const scales = [1.94, 2, stride ? 2 : 1, 3, 2.625]
        let scale
        for (const [i, [w, h, cut, visible, areaWidth, imageWidth]] of state.entries()) {
          assert.deepEqual([w, h], pixels[i], id)
          assert.ok(
            Math.abs(areaWidth - imageWidth) < 1.1 && imageWidth > 100,
            id + ' width ' + [areaWidth, imageWidth],
          )
          assert.ok(
            Math.abs(cut - (aligned ? [177, 212, 0, 186, 142][i] : 0)) < 2,
            id + ' image offset ' + i + ' ' + cut,
          )
          assert.ok(
            Math.abs(visible - (aligned ? 700 * scales[i] : h)) < 2,
            id + ' image height ' + i + ' ' + visible,
          )
          if (aligned) {
            const current = (imageWidth * scales[i]) / w
            scale ??= current
            assert.ok(Math.abs(current - scale) < 0.006, id + ' misaligned scale')
          }
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      }
      await check('studio-zh', true)
      await page.screenshot({ path: out + '/gallery-' + engine.name() + '-' + width + '.png' })
      for (const app of ['studio', 'stride', 'palette']) {
        await click('hostApps', app)
        for (const [id, [title]] of Object.entries(cases)) {
          if (!id.startsWith(app + '-')) continue
          await click('hostStates', id)
          await check(id, true)
          assert.equal(
            await page.locator('#hostPixels').isVisible(),
            !id.startsWith('palette-') && !['studio-scroll', 'studio-bottom'].includes(id),
          )
          assert.ok((await page.locator('#plateCaption').innerText()).includes(title))
          if (['studio-zh', 'studio-dark', 'stride-home', 'studio-wrap', 'stride-filter'].includes(id))
            await capture('compare-' + id)
          await click('hostMode', 'original')
          await check(id, false)
          if (['studio-zh', 'studio-dark', 'palette-detail', 'studio-bottom'].includes(id))
            await capture('full-' + id)
          await click('hostMode', 'aligned')
          fullset.add(id)
        }
      }
      assert.equal(fullset.size, 13)
      await click('hostApps', 'studio')
      await click('hostStates', 'studio-zh')
      await page.locator('#hostPixels summary').click()
      for (const os of ['wechat', 'douyin']) {
        await click('pixelSource', os)
        const sizes = await page.locator('#pixelShots img').evaluateAll(async (images) => {
          await Promise.all(images.map((el) => el.decode()))
          return images.map((el) => [el.naturalWidth, el.naturalHeight])
        })
        assert.deepEqual(
          sizes,
          os === 'wechat'
            ? [
                [756, 1638],
                [757, 1395],
                [756, 1394],
              ]
            : [
                [786, 1704],
                [786, 1414],
                [786, 1414],
              ],
        )
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        assert.match(
          await page.locator('#pixelCounts').innerText(),
          os === 'wechat' ? /2\.15%/ : /3\.19%/,
        )
        if (engine === chromium && width > 1000)
          await page.locator('#pixelPlate').screenshot({ path: out + '/pixels-' + os + '.png' })
      }
      await page.locator('#hostPixels summary').click()
      await page.locator('#hostWipe summary').click()
      const wipe = page.locator('#wipe')
      await wipe.locator('img').first().waitFor({ state: 'visible' })
      assert.equal(await page.locator('#wipeLeft').inputValue(), 'wechat')
      assert.equal(await page.locator('#wipeRight').inputValue(), 'chromium')
      await page.locator('#wipeRight').selectOption('douyin')
      await page.locator('#wipeLeft').selectOption('douyin')
      assert.equal(await page.locator('#wipeRight').inputValue(), 'wechat')
      await page.locator('#cut').press('ArrowRight')
      assert.equal(await wipe.evaluate((el) => el.style.getPropertyValue('--cut')), '51%')
      await page.locator('#wipeRight').selectOption('android')
      const size = await wipe.locator('img').evaluateAll(async (images) => {
        await Promise.all(images.map((el) => el.decode()))
        return images.map((img) => {
          const view = img.getBoundingClientRect(),
            panel = img.parentElement.getBoundingClientRect()
          return [
            ((panel.top - view.top) * img.naturalHeight) / view.height,
            (view.width * panel.height) / (700 * view.height),
          ]
        })
      })
      assert.ok(Math.abs(size[0][0] - 142) < 2 && Math.abs(size[1][0] - 212) < 2)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (engine === chromium)
        await page.locator('.wipeLayout').screenshot({ path: out + '/wipe-' + width + '.png' })
      await click('hostApps', 'palette')
      assert.equal(await page.locator('#wipeRight').inputValue(), 'wechat')
      assert.equal(await page.locator('#wipeLeft option').count(), 2)
      await page.locator('#hostWipe summary').click()
      await click('hostApps', 'studio')
      await page.locator('#hostDetails summary').click()
      assert.equal(await page.locator('#hostMetrics tbody tr').count(), 5)
      assert.doesNotMatch(await page.locator('#hosts').innerText(), /NaN|undefined/)
      await page.locator('#hostShots button').first().click()
      assert.equal(await page.locator('#zoom').isVisible(), true)
      await page.locator('#zoomScale').click()
      assert.equal(
        await page.locator('#full').evaluate((img) => img.getBoundingClientRect().width),
        756,
      )
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#saveShot').click(),
      ])
      assert.equal(file.suggestedFilename(), 'sinex-wechat-studio-zh.png')
      assert.equal(hash(await readFile(await file.path())), recorded['wechat/studio-zh'].sha256)
      await page.locator('#close').click()
      await page.locator('#sameWidth summary').click()
      for (const mode of ['aligned', 'original']) {
        await click('widthMode', mode)
        const paired = await page.locator('#widthShots img').evaluateAll(async (images) => {
          await Promise.all(images.map((el) => el.decode()))
          return images.map((el) => {
            const view = el.getBoundingClientRect(),
              area = el.closest('button').getBoundingClientRect()
            return [
              el.naturalWidth,
              el.naturalHeight,
              ((area.top - view.top) * el.naturalWidth) / view.width,
              (area.height * el.naturalWidth) / view.width,
            ]
          })
        })
        assert.deepEqual(
          paired.map((v) => v.slice(0, 2)),
          [
            [738, 1602],
            [786, 1704],
            [732, 1591],
            [1206, 2622],
          ],
        )
        for (const [i, [, h, offset, visible]] of paired.entries()) {
          assert.ok(Math.abs(offset - (mode === 'aligned' ? [185, 212, 179, 186][i] : 0)) < 2)
          assert.ok(Math.abs(visible - (mode === 'aligned' ? 700 * [1.88, 2, 1.82, 3][i] : h)) < 2)
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        if (engine === chromium && width > 1000)
          await page.locator('#widthPlate').screenshot({ path: out + '/widths-' + mode + '.png' })
      }
      await page.locator('#widthShots button').first().click()
      assert.equal(await page.locator('#full').evaluate((img) => img.naturalWidth), 738)
      assert.equal(
        await page.locator('#saveShot').getAttribute('download'),
        'sinex-widths-wechat-393.png',
      )
      await page.locator('#close').click()
      await page.locator('#sameWidth summary').click()
      await page.locator('#desktopCheck summary').click()
      for (const state of ['zh', 'first', 'dark', 'resize']) {
        await click('desktopStates', state)
        const resize = state === 'resize'
        const info = await page.locator('#desktopShots img').evaluateAll(async (images) => {
          await Promise.all(images.map((el) => el.decode()))
          return images.map((el) => {
            const view = el.getBoundingClientRect(),
              button = el.closest('button').getBoundingClientRect()
            const scale = el.naturalWidth / view.width
            return {
              size: [el.naturalWidth, el.naturalHeight],
              top: (button.top - view.top) * scale,
              visible: button.height * scale,
              jpeg: el.src.startsWith('data:image/jpeg;'),
            }
          })
        })
        assert.deepEqual(
          info.map((v) => v.size),
          resize
            ? [
                [780, 1502],
                [1350, 1584],
                [1920, 1584],
              ]
            : [
                [756, 1638],
                [786, 1704],
                [780, 1502],
              ],
        )
        for (const [i, v] of info.entries()) {
          assert.equal(v.jpeg, resize || i === 2)
          assert.ok(Math.abs(v.top - (resize ? 64 : [177, 212, 64][i])) < 2)
          assert.ok(Math.abs(v.visible - (resize ? v.size[1] - 64 : [1358, 1400, 1400][i])) < 2)
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        assert.doesNotMatch(await page.locator('#desktopPlate').innerText(), /NaN|undefined/)
        if (engine === chromium && width > 1000)
          await page.locator('#desktopPlate').screenshot({ path: out + '/desktop-' + state + '.png' })
      }
      await page.locator('#desktopShots button').first().click()
      const [macFile] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#saveShot').click(),
      ])
      assert.equal(macFile.suggestedFilename(), 'sinex-desktop-studio-zh.jpg')
      assert.equal(
        hash(await readFile(await macFile.path())),
        hash(await readFile('docs/results/screens/desktop/studio-zh.jpg')),
      )
      await page.locator('#close').click()
      await page.locator('#desktopCheck summary').click()
      const fixes = page.locator('#fixCards img')
      assert.equal(await fixes.count(), 6)
      await fixes.evaluateAll((els) => Promise.all(els.map((el) => el.decode())))
      const native = await page.locator('#barShots img').evaluateAll(async (images) => {
        await Promise.all(images.map((el) => el.decode()))
        return images.map((el) => {
          const button = el.closest('button').getBoundingClientRect()
          const view = el.getBoundingClientRect()
          return [
            el.naturalWidth,
            el.naturalHeight,
            ((button.top - view.top) * el.naturalWidth) / view.width,
            (button.height * el.naturalWidth) / view.width,
          ]
        })
      })
      assert.equal(native.length, 8)
      native.forEach(([w, h, top, visible], index) => {
        const ios = index < 4
        const height = (index % 2 ? 108 : 116) * (ios ? 3 : 2.625)
        assert.deepEqual([w, h], ios ? [1206, 2622] : [1080, 2424])
        assert.ok(Math.abs(visible - height) < 2 && Math.abs(top - (index % 2 ? h - height : 0)) < 2)
      })
      if (engine === chromium && width > 1000) {
        await page.locator('#fixes').screenshot({ path: out + '/compare-fixes.png' })
        await page.locator('#nativeBars').screenshot({ path: out + '/compare-bars.png' })
      }
      await page.locator('#fixCards button').last().click()
      assert.equal(
        await page.locator('#full').evaluate(async (el) => {
          await el.decode()
          return el.naturalHeight
        }),
        1704,
      )
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('#zoom').isVisible(), false)
      assert.deepEqual(errors, [])
      await page.close()
      console.log(
        engine.name(),
        width,
        '13 scenes × 2 modes, overlays, desktop samples, original PNG and JPEG downloads passed',
      )
    }
  } finally {
    await browser.close()
  }
}
