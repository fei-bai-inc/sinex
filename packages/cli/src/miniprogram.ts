import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'
import type { Config } from './config.js'
import type { MiniPage, MiniProgram } from './index.js'
import { miniFontCss, licenses } from './fonts.js'
import { columns, type MiniDataFormat } from 'sinex/mini-schema'
import { validateRowTemplate, type RowPart } from 'sinex/mini-repeat'

export function validateDialect(d: MiniProgram) {
  const identifier = /^[A-Za-z][A-Za-z0-9_-]*$/
  const ext = /^[a-z][a-z0-9]{0,15}$/
  if (
    typeof d.api !== 'string' ||
    !/^[A-Za-z]\w*$/.test(d.api) ||
    ['App', 'Page', 'require', 'module', 'exports', 'globalThis'].includes(d.api) ||
    (d.verify !== undefined && typeof d.verify !== 'function') ||
    (d.keyed !== undefined && typeof d.keyed !== 'boolean') ||
    ![d.directive, d.tap, d.input ?? 'bindinput', d.confirm ?? 'bindconfirm'].every(
      (x) => typeof x === 'string' && identifier.test(x),
    ) ||
    ![d.markup, d.stylesheet].every(
      (x) => typeof x === 'string' && ext.test(x) && x !== 'js' && x !== 'json',
    ) ||
    d.markup === d.stylesheet ||
    ![':', '-'].includes(d.separator ?? ':') ||
    !['binding', 'in'].includes(d.loop ?? 'binding') ||
    !['options', 'positional'].includes(d.storage ?? 'positional') ||
    !['header', 'headers'].includes(d.requestHeaders ?? 'header') ||
    (d.projectFile !== undefined &&
      (!/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*\.json$/.test(d.projectFile) ||
        d.projectFile === 'app.json'))
  )
    throw new Error('Invalid mini-program dialect: ' + d.name)
}

export function rowTemplateMarkup(d: MiniProgram, template: string, parts: readonly RowPart[]) {
  validateRowTemplate(parts)
  const attr = d.directive + (d.separator ?? ':')
  const loop = d.loop === 'in' ? 'item in rowValues' : '{{rowValues}}'
  const key = d.keyed === false ? '' : ' ' + attr + 'key="id"'
  const body = parts
    .map((role, index) => {
      const style =
        '{{rowFields[' +
        index +
        '].style}}top:{{item.y' +
        (index ? '+rowFields[' + index + '].dy' : '') +
        '}}px;'
      const text = '{{item.t' + index + '}}'
      const start = '    <view class="sx" style="' + style + '"'
      return role === 'text'
        ? start + ' aria-role="text" aria-label="' + text + '">' + text + '</view>'
        : start + ' aria-hidden="true"></view>'
    })
    .join('\n')
  const at = template.lastIndexOf('  <view ' + attr + 'if="{{safeBar}}"')
  if (at < 0) throw new Error('Missing safe bar in indexed template')
  return (
    template.slice(0, at) +
    '  <block ' +
    attr +
    'for="' +
    loop +
    '"' +
    key +
    '>\n' +
    body +
    '\n  </block>\n' +
    template.slice(at)
  )
}

function markup(d: MiniProgram, format: MiniDataFormat) {
  const attr = d.directive + (d.separator ?? ':')
  const direct = format === 'rows'
  const source = direct ? 'nodes' : 'order'
  const loop = d.loop === 'in' ? 'item in ' + source : '{{' + source + '}}'
  const key = d.keyed === false ? '' : ' ' + attr + 'key="' + (direct ? 'id' : '*this') + '"'
  const name = '{{nodes[item].label === null ? nodes[item].text : nodes[item].label}}'
  const general = `    <input ${attr}if="{{nodes[item].role === 'input'}}" class="sx" style="{{nodes[item].css}}" data-id="{{nodes[item].id}}"
           value="{{nodes[item].text}}" placeholder="{{nodes[item].placeholder}}" placeholder-style="color:currentColor;opacity:0.55"
           disabled="{{nodes[item].disabled}}" maxlength="-1" aria-label="${name}"
           ${d.input ?? 'bindinput'}="input" ${d.confirm ?? 'bindconfirm'}="submit" />
    <block ${attr}else>
    <image ${attr}if="{{nodes[item].role === 'image'}}" src="{{nodes[item].source}}" mode="{{nodes[item].mode}}"
           class="sx" style="{{nodes[item].css}}" aria-label="${name}" aria-hidden="{{nodes[item].label === ''}}" />
    <view ${attr}else class="sx" data-id="{{nodes[item].id}}" style="{{nodes[item].css}}"
          aria-label="${name}" aria-role="{{nodes[item].role}}" aria-hidden="{{nodes[item].label === ''}}"
          aria-disabled="{{nodes[item].disabled}}" aria-checked="{{nodes[item].checked}}" ${d.tap}="tap"
          hover-class="{{nodes[item].disabled ? 'none' : 'sx-down'}}">{{nodes[item].text}}</view>
    </block>`
  // A pressable Text is painted as a button. Only passive text can omit event bindings.
  const body = direct
    ? `    <view ${attr}if="{{item.role === 'text'}}" class="sx" style="{{item.css}}"
          aria-role="text" aria-label="${name}" aria-hidden="{{item.label === ''}}">{{item.text}}</view>
    <block ${attr}else>
${general}
    </block>`
    : general
  const template = `<view style="position:relative;height:{{height}}px;width:100%;{{safePage}}">
  <block ${attr}for="${loop}"${key}>
${body}
  </block>
  <view ${attr}if="{{safeBar}}" aria-hidden="true" class="sx-safe" style="height:{{safeBar}}px;" />
</view>`
  if (direct) return template.replaceAll('nodes[item]', 'item')
  if (format === 'plain') return template
  // Generate literal array lookups for template VMs that prohibit JS helpers.
  const index = { ...columns, source: columns.extra, placeholder: columns.extra }
  return template
    .replaceAll('{{nodes[item].css}}', '{{styles[nodes[item].style]}}top:{{nodes[item].y}}px;')
    .replace(/nodes\[item\]\.(\w+)/g, (_, key: string) => {
      if (!Object.hasOwn(index, key)) throw new Error('Unknown mini column ' + key)
      return 'nodes[item][' + index[key as keyof typeof index] + ']'
    })
}

// Keep these defaults in sync with the compact variant of sinex/portable/css.
const common = `
page {margin:0;font-family:SinexManrope,SinexFallback,sans-serif}
.sx {position:absolute;box-sizing:border-box;display:block;white-space:pre;overflow:hidden;
     padding:0;margin:0;font-family:inherit;font-size:15px;font-weight:400;font-kerning:normal;font-synthesis:none;
     border:0;background:transparent;text-align:left;pointer-events:none}
.sx-down {opacity:.78}
.sx-safe {position:fixed;left:0;right:0;bottom:0;z-index:1;background-color:inherit}
`
const home = 'pages/home/index'
const generated = '/* sinex:generated-page */\n'
const pagePath = /^pages(?:\/[a-zA-Z0-9_-]+)+$/

function pagesFor(c: Config, name: string) {
  const pages: MiniPage[] = [{ path: home }, ...(c.miniPages ?? []), ...(c.mini?.[name]?.pages ?? [])]
  const seen = new Set<string>()
  for (const p of pages) {
    if (typeof p?.path !== 'string' || !pagePath.test(p.path) || seen.has(p.path.toLowerCase()))
      throw new Error('Invalid or duplicate mini-program page: ' + p?.path)
    if (p.entry !== undefined && (typeof p.entry !== 'string' || !p.entry.trim()))
      throw new Error('Invalid mini-program entry for ' + p.path)
    seen.add(p.path.toLowerCase())
  }
  return pages
}

async function previous(path: string) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

// Remove only the previous generated entries. An IDE can keep its project
// preferences and other private files in the same output directory.
async function prunePages(out: string, paths: string[], d: MiniProgram) {
  let entries: unknown
  try {
    entries = JSON.parse((await previous(join(out, 'app.json'))) || '{}').pages
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  if (Array.isArray(entries))
    for (const old of entries) {
      if (typeof old !== 'string' || !pagePath.test(old) || paths.includes(old)) continue
      if ((await previous(join(out, old + '.js'))).startsWith(generated)) {
        await Promise.all(
          ['js', 'json', d.markup, d.stylesheet].map((ext) =>
            rm(join(out, old + '.' + ext), { force: true }),
          ),
        )
      }
    }
  if (paths.length === 1 && (await previous(join(out, 'sinex-pages.js'))).startsWith(generated)) {
    await rm(join(out, 'sinex-pages.js'), { force: true })
    const css = join(out, 'app.' + d.stylesheet)
    if ((await previous(css)).startsWith(generated)) await rm(css, { force: true })
  }
}

export async function buildMini(
  root: string,
  out: string,
  c: Config,
  d: MiniProgram,
  bundle: (source: string, format?: 'iife' | 'cjs', template?: MiniDataFormat) => Promise<Uint8Array>,
  mode: 'app' | 'device-probe' = 'app',
) {
  const settings = c.mini?.[d.name]
  const dataFormat = settings?.dataFormat ?? 'indexed'
  const parts = settings?.rowTemplate
  if (parts !== undefined) {
    validateRowTemplate(parts)
    if (dataFormat !== 'indexed') throw new Error('rowTemplate requires the indexed data format')
  }
  if (dataFormat !== 'plain' && dataFormat !== 'indexed' && dataFormat !== 'rows')
    throw new Error('Invalid mini data format')
  const setDataMode = settings?.setDataMode
  if (settings?.safeBottom !== undefined && typeof settings.safeBottom !== 'boolean')
    throw new Error('Invalid safeBottom for ' + d.name)
  if (setDataMode !== undefined && setDataMode !== 'direct' && setDataMode !== 'coalesce')
    throw new Error('Invalid setData mode for ' + d.name)
  const options = {
    setDataMode,
    safeBottom: settings?.safeBottom ?? true,
    compact: true,
    dataFormat,
    storage: d.storage ?? 'positional',
    requestHeaders: d.requestHeaders ?? 'header',
  }
  const path = settings?.extension
  if (path !== undefined && (typeof path !== 'string' || !path.trim()))
    throw new Error('Invalid mini extension path for ' + d.name)
  const entry = path ? 'import extension from ' + JSON.stringify(resolve(root, path)) + ';' : ''
  const config = JSON.stringify(options)
  const pages = pagesFor(c, d.name)
  const routes = pages.map((p) => p.path)
  const multi = pages.length > 1
  const host = d.api + ',' + JSON.stringify(d.name) + ',undefined,'
  const imports =
    entry +
    "import {createMiniPage} from 'sinex/mini';" +
    (parts ? "import {withRowTemplate} from 'sinex/mini-repeat';" : '')
  const chosen = path ? `{...${config},extension}` : config
  const settingsJs = parts ? `{...${chosen},adapter:withRowTemplate(${JSON.stringify(parts)})}` : chosen
  let modules = ''
  const views = pages.map((p, i) => {
    if (!p.entry) return 'App'
    modules += 'import Screen' + i + ' from ' + JSON.stringify(resolve(root, p.entry)) + ';'
    return 'Screen' + i
  })
  const js = multi
    ? await bundle(
        `${imports}${modules}
    const screens=[${views.join(',')}], paths=${JSON.stringify(routes)};
    export function page(i) {
      return createMiniPage(screens[i],${host}{...${settingsJs},path:'/'+paths[i]})
    }`,
        'cjs',
        dataFormat,
      )
    : mode === 'device-probe'
      ? await bundle(`Page(App(${d.api},${JSON.stringify(d.name)},${config}));`)
      : await bundle(`${imports}Page(createMiniPage(App,${host}${settingsJs}));`, 'iife', dataFormat)
  const fonts = await miniFontCss(root, c, d.name, js)
  const regular = markup(d, dataFormat)
  const template = parts ? rowTemplateMarkup(d, regular, parts) : regular
  const window = { ...(d.window?.(c.name) ?? { navigationBarTitleText: c.name }), ...settings?.window }
  const app = { ...settings?.app, pages: routes, window }
  const project = d.project || settings?.project ? { ...d.project, ...settings?.project } : undefined
  const file = (path: string, data: string | Uint8Array) => writeFile(join(out, path), data)
  const json = (path: string, data: object) => file(path, JSON.stringify(data, null, 2) + '\n')
  await prunePages(out, routes, d)
  if (multi) {
    await file('sinex-pages.js', Buffer.concat([Buffer.from(generated), js]))
    await file('app.' + d.stylesheet, generated + fonts)
  }
  await Promise.all(
    pages.map(async ({ path: page, config }, index) => {
      const directory = posix.dirname(page)
      const shared = JSON.stringify(posix.relative(directory, 'sinex-pages.js'))
      await mkdir(join(out, directory), { recursive: true })
      await Promise.all([
        json(page + '.json', { ...settings?.page, ...config }),
        file(
          page + '.js',
          multi ? generated + 'Page(require(' + shared + ').page(' + index + '))\n' : js,
        ),
        file(page + '.' + d.markup, template),
        file(page + '.' + d.stylesheet, (multi ? '' : fonts) + common),
      ])
    }),
  )
  await Promise.all([
    file('app.js', 'App({})\n'),
    json('app.json', app),
    licenses(root, c, out),
    ...(project ? [json(d.projectFile ?? 'project.config.json', project)] : []),
  ])
}
