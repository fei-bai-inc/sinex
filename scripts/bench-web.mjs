import { chromium, webkit } from '@playwright/test'
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'

const bundle = await build({
  entryPoints: ['tests/bench/browser.tsx'],
  bundle: true,
  write: false,
  minify: true,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const reports = []
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 900 } })
    await page.setContent('<!doctype html><meta charset="utf-8"><body></body>')
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    for (const layout of [false, true]) {
      const samples = [[], []]
      for (const portable of [true, false, false, true]) {
        const us = await page.evaluate(({ portable, layout }) => globalThis.sample(portable, layout), {
          portable,
          layout,
        })
        samples[+portable].push(...us)
      }
      for (const [index, times] of samples.entries()) {
        const batchMeansUs = times.map((value) => Number(value.toFixed(4)))
        times.sort((a, b) => a - b)
        const pct = (p) => Number(times[Math.ceil(times.length * p) - 1].toFixed(2))
        reports.push({
          engine: engine.name(),
          version: browser.version(),
          variant: index ? 'sinex/web' : 'react-dom',
          layout,
          p50us: pct(0.5),
          p95us: pct(0.95),
          updates: times.length * 500,
          batchMeansUs,
        })
      }
    }
  } finally {
    await browser.close()
  }
}
console.table(reports, ['engine', 'variant', 'layout', 'p50us', 'p95us', 'updates'])
mkdirSync('test-results', { recursive: true })
writeFileSync(
  'test-results/web-benchmark.json',
  JSON.stringify({ cpu: cpus()[0].model, date: new Date().toISOString(), reports }, null, 2) + '\n',
)
