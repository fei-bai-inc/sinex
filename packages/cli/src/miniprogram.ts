import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { bundleFor } from './portable.js'
import { join, posix, resolve } from 'node:path'
import type { Config } from './config.js'
import type { MiniPage, MiniProgram } from './index.js'
import { miniFontCss, licenses } from './fonts.js'
import { columns, recoveryStyle, type MiniDataFormat } from 'sinex/mini-schema'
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
const shim = '/*sx*/'
const pagePath = /^pages(?:\/[a-zA-Z0-9_-]+)+$/

function pagesFor(c: Config, name: string) {
  const pages: MiniPage[] = [{ path: home }, ...(c.miniPages ?? []), ...(c.mini?.[name]?.pages ?? [])]
  const seen = new Set<string>()
  for (const p of pages) {
    if (typeof p?.path !== 'string' || !pagePath.test(p.path) || seen.has(p.path.toLowerCase()))
      throw new Error('Invalid or duplicate mini-program page: ' + p?.path)
    if (p.entry !== undefined && (typeof p.entry !== 'string' || !p.entry.trim()))
      throw new Error('Invalid mini-program entry for ' + p.path)
    if (
      p.subpackage !== undefined &&
      (name !== 'wechat' ||
        typeof p.subpackage !== 'string' ||
        !pagePath.test(p.subpackage) ||
        !p.path.startsWith(p.subpackage + '/') ||
        !p.entry)
    )
      throw new Error('Expected a WeChat subpackage root and private entry for ' + p.path)
    seen.add(p.path.toLowerCase())
  }
  // A mixed stack with aliases of the main App, tab-bar pages or explicit
  // assignments needs the developer's package boundaries. Never mutate config.
  const settings = c.mini?.[name]
  const infer =
    name === 'wechat' &&
    settings?.splitPages !== false &&
    !settings?.app?.tabBar &&
    !settings?.app?.subPackages &&
    !settings?.app?.subpackages &&
    pages
      .slice(1)
      .every(
        (p) =>
          p.entry &&
          !p.subpackage &&
          p.path.split('/').length >= 3 &&
          !p.path.toLowerCase().startsWith('pages/home/'),
      )
  if (infer) {
    for (let i = 1; i < pages.length; i++) {
      const page = pages[i]!
      pages[i] = { ...page, subpackage: page.path.slice(0, page.path.indexOf('/', 'pages/'.length)) }
    }
  }
  const roots = new Set(pages.map((p) => p.subpackage).filter((r): r is string => !!r))
  for (const p of pages) {
    for (const root of roots) {
      if (p.subpackage !== root && p.path.toLowerCase().startsWith(root.toLowerCase() + '/'))
        throw new Error('Overlapping mini-program packages at ' + p.path)
    }
    if (p.path === (p.subpackage ? p.subpackage + '/sinex-pages' : 'sinex-pages'))
      throw new Error('Reserved mini-program path ' + p.path)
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
    const app = JSON.parse((await previous(join(out, 'app.json'))) || '{}')
    entries = app.pages
    if (Array.isArray(entries) && Array.isArray(app.subPackages)) {
      for (const group of app.subPackages) {
        if (
          typeof group?.root !== 'string' ||
          !pagePath.test(group.root) ||
          !Array.isArray(group.pages)
        )
          continue
        for (const page of group.pages) entries.push(group.root + '/' + page)
        const file = join(out, group.root, 'sinex-pages.js')
        if ((await previous(file)).startsWith(generated)) await rm(file)
      }
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  const shared = join(out, 'sinex-shared')
  const chunks = await readdir(shared).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return []
  })
  for (const chunk of chunks) {
    const file = join(shared, chunk)
    if (/^[A-Z0-9]+\.js$/.test(chunk) && (await previous(file)).startsWith(generated)) await rm(file)
  }
  if (Array.isArray(entries))
    for (const old of entries) {
      if (typeof old !== 'string' || !pagePath.test(old) || paths.includes(old)) continue
      const source = await previous(join(out, old + '.js'))
      if (source.startsWith(shim) || source.startsWith(generated)) {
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
  bundle: ReturnType<typeof bundleFor>,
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
  const groups = new Map<string, MiniPage[]>([['', []]])
  for (const page of pages) {
    const group = page.subpackage ?? ''
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(page)
  }
  const split = groups.size > 1
  const entries = new Map<string, string>()
  const scripts = new Map<string, string>()
  let files = new Map<string, Uint8Array>()
  let js: Uint8Array
  if (multi) {
    for (const [group, list] of groups) {
      const views = list.map((p) => {
        const file = resolve(root, p.entry ?? c.entry ?? 'src/App.tsx')
        return `()=>require(${JSON.stringify(file)}).default`
      })
      entries.set(
        posix.join(group, 'sinex-pages'),
        `${imports}
        const screens=[${views.join(',')}],paths=${JSON.stringify(list.map((p) => '/' + p.path))};
        export function page(i){
          return createMiniPage(screens[i](),${host}{...${settingsJs},path:paths[i]})
        }`,
      )
    }
    files = await bundle.pages(entries, dataFormat, generated.trimEnd())
    for (const [group, list] of groups) {
      const module = posix.join(group, 'sinex-pages.js')
      // Only independently loaded packages need a version guard and recovery UI.
      let token = 'page'
      if (split) {
        const source = files.get(module)!
        const hash = createHash('sha256').update(source).digest('base64url')
        token = 'v' + hash.slice(0, 8).replaceAll('-', '$')
        files.set(
          module,
          Buffer.concat([source, Buffer.from(`\nmodule.exports.${token}=module.exports.page;\n`)]),
        )
      }
      for (const [index, page] of list.entries()) {
        const path = posix.relative(posix.dirname(page.path), module)
        const id = JSON.stringify(path.startsWith('.') ? path : './' + path)
        const register = `Page(require(${id}).${token}(${index}))`
        scripts.set(
          page.path,
          split
            ? `${shim}try{${register}}catch(e){Page({onLoad(){this.setData({err:"Retry"})},onUnload(){}})}`
            : shim + register,
        )
      }
    }
    js = Buffer.concat([...files.values()])
  } else {
    js =
      mode === 'device-probe'
        ? await bundle(`Page(App(${d.api},${JSON.stringify(d.name)},${config}));`)
        : await bundle(`${imports}Page(createMiniPage(App,${host}${settingsJs}));`, 'iife', dataFormat)
  }
  const fonts = await miniFontCss(root, c, d.name, js)
  const regular = markup(d, dataFormat)
  const recovery = split
    ? `\n<navigator ${d.directive}${d.separator ?? ':'}if="{{err}}" open-type="reLaunch" url="/${home}" style="${recoveryStyle}">{{err}}</navigator>`
    : ''
  const template = (parts ? rowTemplateMarkup(d, regular, parts) : regular) + recovery
  const window = { ...(d.window?.(c.name) ?? { navigationBarTitleText: c.name }), ...settings?.window }
  const subPackages = [...groups]
    .filter(([root]) => root)
    .map(([root, list]) => ({
      root,
      pages: list.map((p) => p.path.slice(root.length + 1)),
    }))
  if (subPackages.length && (settings?.app?.subPackages || settings?.app?.subpackages))
    throw new Error('Declare subpackages on MiniPage only')
  const app = {
    ...settings?.app,
    pages: groups.get('')!.map((p) => p.path),
    window,
    ...(subPackages.length ? { subPackages } : {}),
  }
  const project = d.project || settings?.project ? { ...d.project, ...settings?.project } : undefined
  const file = (path: string, data: string | Uint8Array) => writeFile(join(out, path), data)
  const json = (path: string, data: object) => file(path, JSON.stringify(data, null, 2) + '\n')
  await prunePages(out, routes, d)
  if (multi) {
    for (const [path, source] of files) {
      await mkdir(join(out, posix.dirname(path)), { recursive: true })
      await file(path, source)
    }
    await file('app.' + d.stylesheet, generated + fonts)
  }
  await Promise.all(
    pages.map(async ({ path: page, config }) => {
      await mkdir(join(out, posix.dirname(page)), { recursive: true })
      await Promise.all([
        json(page + '.json', { ...settings?.page, ...config }),
        file(page + '.js', scripts.get(page) ?? js),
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
