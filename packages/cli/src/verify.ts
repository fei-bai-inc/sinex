import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { verifyMiniPage } from 'sinex/mini-testing'
import type { createMiniPage } from 'sinex/mini'
import { miniPrograms, type MiniProgram, type MiniProjectCheck } from './index.js'
import type { Config } from './config.js'
import { portable, validateTargets } from './portable.js'

async function inspect(outDir: string, d: MiniProgram) {
  const { pages } = JSON.parse(await readFile(join(outDir, 'app.json'), 'utf8')) as { pages: string[] }
  const report: MiniProjectCheck = {
    outDir,
    target: d.name,
    pages: Object.freeze(pages),
    bytes: 0,
    scriptBytes: 0,
    styleBytes: 0,
  }
  for (const file of await readdir(outDir, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const { size } = await stat(join(file.parentPath, file.name))
    report.bytes += size
    if (file.name.endsWith('.js')) report.scriptBytes += size
    if (file.name.endsWith('.' + d.stylesheet)) report.styleBytes += size
  }
  const prefix = d.directive + (d.separator ?? ':')
  for (const page of pages) {
    const base = join(outDir, page)
    const template = await readFile(base + '.' + d.markup, 'utf8')
    for (const token of [
      prefix + 'for="' + (d.loop === 'in' ? 'item in order' : '{{order}}') + '"',
      prefix + 'if=',
      'data-id=',
      d.tap + '="tap"',
      (d.input ?? 'bindinput') + '="input"',
      (d.confirm ?? 'bindconfirm') + '="submit"',
    ])
      if (!template.includes(token)) throw new Error(page + ' is missing ' + token)
    if (template.includes(prefix + 'key=') !== (d.keyed !== false))
      throw new Error(page + ' has incorrect key binding')
    for (const ext of ['js', 'json', d.stylesheet])
      if (!(await stat(base + '.' + ext)).size)
        throw new Error('Empty mini page file ' + page + '.' + ext)
  }
  return Object.freeze(report)
}

// Only the fixed SDK probe is evaluated. The real application may depend on
// account-specific APIs or do work on mount. Compile it, but never launch it.
async function replay(root: string, c: Config, d: MiniProgram, out: string) {
  const config: Config = {
    ...c,
    entry: fileURLToPath(new URL('../templates/verify-mini.ts', import.meta.url)),
    assets: undefined,
    miniPages: [],
    mini: {
      [d.name]: {
        dataFormat: c.mini?.[d.name]?.dataFormat,
        rowTemplate: c.mini?.[d.name]?.rowTemplate,
        safeBottom: c.mini?.[d.name]?.safeBottom,
        setDataMode: c.mini?.[d.name]?.setDataMode,
        inlineFallback: false,
      },
    },
  }
  await portable(root, config, d.name, false, true, { out, watch: () => {} })
  const script = await readFile(join(out, 'pages/home/index.js'), 'utf8')
  type Page = ReturnType<typeof createMiniPage>
  let page: Page | undefined
  let device = { windowWidth: 390, windowHeight: 600, pixelRatio: 2 }
  runInNewContext(
    script,
    {
      console,
      setTimeout,
      clearTimeout,
      Page: (definition: Page) => {
        if (page) throw new Error('Multiple page registrations')
        page = definition
      },
      [d.api]: { getSystemInfoSync: () => device, getWindowInfo: () => device },
    },
    {
      filename: d.name + '-probe.js',
      timeout: 5000,
      contextCodeGeneration: { strings: false, wasm: false },
    },
  )
  if (!page) throw new Error('No Page registered')
  return verifyMiniPage(page, ({ width, height, scale }) => {
    device = { windowWidth: width, windowHeight: height, pixelRatio: scale }
  })
}

export async function verifyMiniTargets(root: string, c: Config, target?: string) {
  validateTargets(c)
  const dialects = [...miniPrograms, ...(c.miniPrograms ?? [])].filter(
    (d) => target === undefined || d.name === target,
  )
  if (!dialects.length) throw new Error('Expected a mini-program target, got ' + target)
  const results = []
  for (const d of dialects) {
    // Never replace a developer's IDE output or project settings during a check.
    const dir = await mkdtemp(join(tmpdir(), 'sinex-verify-'))
    try {
      const out = join(dir, 'application')
      await portable(root, c, d.name, false, true, { out, watch: () => {} })
      const project = await inspect(out, d)
      const settings = c.mini?.[d.name]
      if (settings?.maxBytes !== undefined && project.bytes > settings.maxBytes)
        throw new Error('Output ' + project.bytes + ' bytes exceeds maxBytes ' + settings.maxBytes)
      const probe = await replay(root, c, d, join(dir, 'probe'))
      let checks = 0
      for (const verify of [d.verify, settings?.verify]) {
        if (verify) {
          await verify(project)
          checks++
        }
      }
      const { outDir: _, ...report } = project
      results.push({ ...report, checks, probe })
    } catch (e) {
      throw new Error('Verify ' + d.name + ' · ' + (e instanceof Error ? e.message : String(e)), {
        cause: e,
      })
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }
  return results
}
