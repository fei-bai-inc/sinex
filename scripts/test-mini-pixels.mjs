// Pair the actual simulator pixels with a fresh production DOM rendering
// at exactly the same logical viewport. No registration search or blur.
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join, extname } from 'node:path'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { readConfig } from '../packages/cli/dist/config.js'
import { viteOptions } from '../packages/cli/dist/web.js'
import { loadHosts, hash } from './report/hosts.mjs'

const { frames, devices, screens } = loadHosts('docs/results')
const record = process.argv.includes('--record')
const directory = 'test-results/mini-pixels'
await mkdir(directory, { recursive: true })
const work = await mkdtemp(join(directory, 'site-'))
const browser = await chromium.launch()
const diff = await browser.newPage()
const measurements = {}
const mime = {
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
}
async function compare({ host, web, frame, rows }) {
  const snapshot = async (uri) => {
    const image = new Image()
    image.src = uri
    await image.decode()
    return image
  }
  const [a, b] = await Promise.all([snapshot(host), snapshot(web)])
  const w = Math.min(a.width, b.width),
    h = Math.min(rows, a.height - frame.top, b.height)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  const raster = (img, top) => {
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(img, 0, -top)
    return ctx.getImageData(0, 0, w, h).data
  }
  const left = raster(a, frame.top),
    right = raster(b, 0)
  let total = 0
  const hist = Array(256).fill(0)
  const map = ctx.createImageData(w, h)
  const palette = [
    [248, 249, 252],
    [249, 154, 146],
    [174, 20, 62],
  ]
  for (let n = 0; n < left.length; n += 4) {
    let peak = 0
    for (let k = 0; k < 3; k++) {
      const d = Math.abs(left[n + k] - right[n + k])
      total += d
      peak = Math.max(peak, d)
    }
    hist[peak]++
    const color = palette[peak > 64 ? 2 : peak > 16 ? 1 : 0]
    map.data[n] = color[0]
    map.data[n + 1] = color[1]
    map.data[n + 2] = color[2]
    map.data[n + 3] = 255
  }
  ctx.putImageData(map, 0, 0)
  const pixels = w * h
  const over = (t) => hist.slice(t + 1).reduce((n, v) => n + v, 0)
  return {
    chart: canvas.toDataURL('image/png'),
    webWidth: b.width,
    webHeight: b.height,
    width: w,
    height: h,
    pixels,
    exact: hist[0],
    over2: over(2),
    over16: over(16),
    over32: over(32),
    over64: over(64),
    meanChannel: +(total / (pixels * 3)).toFixed(4),
  }
}
async function sample(out, app, os) {
  const { width, scale } = devices[os]
  const height = os === 'wechat' ? 719 : 707
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: scale,
    serviceWorkers: 'block',
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(6500)
  try {
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      const file = resolve(out, '.' + url.pathname)
      if (url.origin !== 'http://sinex.test' || !file.startsWith(out + '/') || !mime[extname(file)])
        return route.abort()
      await route.fulfill({ path: file, contentType: mime[extname(file)] })
    })
    await page.goto('http://sinex.test/' + (app === 'studio' ? 'app' : 'index') + '.html')
    const text = (label) => page.getByText(label, { exact: true }).waitFor({ state: 'visible' })
    const tap = (name, role = 'button') => page.getByRole(role, { name, exact: true }).click()
    async function capture(id) {
      const key = os + '/' + app + '-' + id
      const frame = frames[key]
      await page.mouse.move(0, 0)
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(Array.from(document.images, (img) => img.decode()))
        if (document.getElementById('root').firstElementChild.scrollTop !== 0)
          throw Error('Unexpected scroll position')
      })
      const bytes = await page.screenshot({ animations: 'disabled', caret: 'hide' })
      const web = 'data:image/png;base64,' + bytes.toString('base64')
      const { chart, ...data } = await diff.evaluate(compare, {
        host: screens[key],
        web,
        frame,
        rows: Math.floor(height * scale),
      })
      assert.deepEqual(errors, [])
      assert.equal(data.width, frame.width)
      assert.equal(data.height, Math.floor(height * scale))
      const mask = Buffer.from(chart.split(',')[1], 'base64')
      const name = key.replace('/', '-')
      await writeFile(join(directory, name + '.png'), bytes)
      await writeFile(join(directory, name + '-delta.png'), mask)
      measurements[key] = {
        hostSHA256: frame.sha256,
        webSHA256: hash(bytes),
        deltaSHA256: hash(mask),
        viewport: [width, height],
        scale,
        ...data,
      }
      console.log(
        key,
        data.width + '×' + data.height,
        data.meanChannel,
        'per channel',
        +((100 * data.over16) / data.pixels).toFixed(2) + '% above 16',
      )
    }
    if (app === 'studio') {
      await text('Add one')
      await capture('first')
      await tap('中文')
      await text('今日任务')
      await capture('zh')
      await tap('EN')
      await tap('Increment')
      await tap('Switch the theme', 'checkbox')
      await tap('Dark')
      await text('2 / 3')
      await capture('dark')
      await tap('Light')
      await tap('Reset')
      await tap('Switch the theme', 'checkbox')
      const field = page.getByRole('textbox')
      await field.fill('Entry')
      await text('1 / 3')
      await capture('edit')
      await field.fill(
        'Entry for the mobile and desktop layout review with different font sizes and accessible controls',
      )
      await tap('Add')
      await text('1 / 4')
      await capture('wrap')
      await tap('Explore 100,000 rows')
      await text('Record 1')
      // Clicking a partially visible button on the 707 px viewport scrolls
      // the browser. The recorded list state explicitly starts at row one.
      await page.locator('#root > div').evaluate((el) => {
        el.scrollTop = 0
      })
      await capture('list')
    } else {
      await text('36.4 km')
      await capture('home')
      await tap('Change units')
      await text('22.6 mi')
      await capture('units')
      await page.getByRole('textbox').fill('tempo')
      await text('28 activities')
      await capture('filter')
    }
  } finally {
    await page.close()
  }
}
try {
  for (const [app, example] of [
    ['studio', 'studio'],
    ['stride', 'restyle'],
  ]) {
    const root = resolve('examples', example),
      out = resolve(work, app)
    const options = viteOptions(root, await readConfig(root), 'web')
    options.logLevel = 'error'
    options.build.outDir = out
    await build(options)
    for (const os of ['wechat', 'douyin']) await sample(out, app, os)
  }
  assert.equal(Object.keys(measurements).length, 18)
  const report = JSON.stringify(measurements, null, 2) + '\n'
  await writeFile('test-results/mini-pixels.json', report)
  for (const [key, data] of Object.entries(measurements)) {
    assert.ok(
      data.over16 / data.pixels < 0.06 && data.meanChannel < 5,
      key + ' differs from the host screenshot, see ' + directory,
    )
  }
  if (record) {
    const target = 'docs/results/screens/matched'
    await mkdir(target, { recursive: true })
    for (const key of Object.keys(measurements)) {
      const name = key.replace('/', '-')
      for (const file of [name + '.png', name + '-delta.png'])
        await writeFile(join(target, file), await readFile(join(directory, file)))
    }
    await writeFile('docs/results/mini-pixels.json', report)
  }
} finally {
  await browser.close()
  await rm(work, { recursive: true, force: true })
}
