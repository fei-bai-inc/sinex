import type { UserConfig } from 'vite'

export const nativeTargets = ['ios', 'macos', 'android', 'windows', 'linux'] as const
export type NativeTarget = (typeof nativeTargets)[number]
export interface MiniProgram {
  name: string
  /** Global API object exposed by the host. */
  api: string
  directive: string
  /** Defaults to wx:for="{{order}}" syntax. */
  separator?: ':' | '-'
  loop?: 'binding' | 'in'
  /** Disable when the dialect has no equivalent of wx:key. */
  keyed?: boolean
  markup: string
  stylesheet: string
  tap: string
  input?: string
  confirm?: string
  storage?: 'positional' | 'options'
  requestHeaders?: 'header' | 'headers'
  projectFile?: string
  project?: Record<string, unknown>
  window?: (name: string) => Record<string, unknown>
  /** Optional vendor compiler or platform-specific check. Only called by sinex verify. */
  verify?: (project: MiniProjectCheck) => void | Promise<void>
}
export interface MiniProjectCheck {
  /** Actual application build in a disposable directory, valid until verify returns. */
  outDir: string
  target: string
  pages: readonly string[]
  /** Total file bytes including templates, fonts, assets and config. */
  bytes: number
  packageBytes: Record<string, number>
  scriptBytes: number
  styleBytes: number
}
export interface MiniPage {
  /** A host page path without extension, e.g. pages/detail/index. */
  path: string
  /** Local module with a default React component. Reuse the main App if omitted. */
  entry?: string
  /** WeChat subpackage root, e.g. pages/catalog for pages/catalog/item. */
  subpackage?: string
  /** Host-specific page JSON fields. */
  config?: Record<string, unknown>
}
export interface MiniSettings {
  /** Reserve the system gesture area. Disable when the host already insets the page. */
  safeBottom?: boolean
  /** Opt in only on hosts with reliable setData completion callbacks. */
  setDataMode?: 'direct' | 'coalesce'
  /** Override miniFontSubset for this dialect. A string also keeps extra glyphs. */
  fontSubset?: boolean | string
  /** Optional uncompressed local output budget for sinex verify. */
  maxBytes?: number
  /** Local file bytes, keyed by 'main' or a generated subpackage root. */
  packageBudgets?: Record<string, number>
  /** WeChat infers packages for private screen directories. Set false to keep one bundle. */
  splitPages?: boolean
  /** Add a check to any mini-program target, including built-in dialects. */
  verify?: (project: MiniProjectCheck) => void | Promise<void>
  /** Extra host pages included only on this platform. */
  pages?: readonly MiniPage[]
  /** Local TS/JS module with a default MiniExtension export. Bundled only for this target. */
  extension?: string
  /** Set false to use system fallback instead of embedding a project font. */
  inlineFallback?: boolean
  /** Use plain objects for hosts that do not accept nested array paths in setData. */
  dataFormat?: import('sinex/mini-schema').MiniDataFormat
  /** Statically bind a repeating tail of passive elements. Other nodes use indexed slots. */
  rowTemplate?: readonly import('sinex/mini-repeat').RowPart[]
  /** Merged with the dialect's defaults. Keep per-app identifiers in project configuration. */
  project?: Record<string, unknown>
  window?: Record<string, unknown>
  page?: Record<string, unknown>
  /** Extra top-level app.json keys. The generated pages list and window take precedence. */
  app?: Record<string, unknown>
}
export const miniPrograms: MiniProgram[] = [
  {
    name: 'wechat',
    api: 'wx',
    directive: 'wx',
    markup: 'wxml',
    stylesheet: 'wxss',
    tap: 'bindtap',
    project: { appid: 'touristappid', compileType: 'miniprogram', miniprogramRoot: './' },
  },
  {
    name: 'douyin',
    api: 'tt',
    directive: 'tt',
    markup: 'ttml',
    stylesheet: 'ttss',
    tap: 'bindtap',
    project: { projectname: 'sinex', miniprogramRoot: './', compileType: 'miniprogram' },
  },
  {
    name: 'alipay',
    api: 'my',
    directive: 'a',
    markup: 'axml',
    stylesheet: 'acss',
    tap: 'onTap',
    input: 'onInput',
    confirm: 'onConfirm',
    storage: 'options',
    requestHeaders: 'headers',
    projectFile: 'mini.project.json',
    window: (name) => ({ defaultTitle: name }),
  },
  {
    name: 'baidu',
    api: 'swan',
    directive: 's',
    separator: '-',
    loop: 'in',
    keyed: false,
    markup: 'swan',
    stylesheet: 'css',
    tap: 'bindtap',
    projectFile: 'project.swan.json',
  },
  {
    name: 'kuaishou',
    api: 'ks',
    directive: 'ks',
    markup: 'ksml',
    stylesheet: 'css',
    tap: 'bindtap',
    keyed: false,
  },
]
export const targets = ['web', ...nativeTargets, ...miniPrograms.map((p) => p.name)]
export interface TargetPlugin {
  name: string
  build: (context: {
    root: string
    outDir: string
    name: string
    id: string
    entry: string
    /** Bundle the default app export and initialize a custom host. */
    bundle: (bootstrap: string) => Promise<Uint8Array>
    /** Watch additional input files during sinex dev. Relative paths are based at root. */
    watch: (path: string) => void
  }) => Promise<void>
}
export interface SinexConfig {
  id: string
  name: string
  version?: string
  buildNumber?: number
  /** Signed Android output for build android --distribute. Defaults to apk. */
  androidFormat?: 'apk' | 'aab'
  /** Link the optional native HTTP client. Adds the Android INTERNET permission. */
  nativeHttp?: boolean
  /** Opt in to a private mobile URL scheme. Validate every route in the app. */
  nativeScheme?: string
  /** Shared React component with a default export. */
  entry?: string
  /** Stable PNG identifiers shared by the browser, mini-programs and GPU hosts. */
  assets?: Record<string, string>
  /** Optional Simplified Chinese preset. Includes all 6,763 GB 2312 Han characters. */
  fontPreset?: 'zh-Hans'
  /** Keep the Chinese preset glyphs found in built mini-program JS. For static copy only. */
  miniFontSubset?: boolean | string
  /** Optional additional TTF covering scripts outside the bundled Manrope font. */
  fallbackFont?: string
  /** Redistributable license text to ship alongside the optional TTF. */
  fallbackFontLicense?: string
  miniPrograms?: MiniProgram[]
  /** Extra host pages shared by all mini-programs, after pages/home/index. */
  miniPages?: readonly MiniPage[]
  mini?: Record<string, MiniSettings>
  plugins?: TargetPlugin[]
  web?: { base?: string; offline?: boolean; themeColor?: string }
  vite?: UserConfig
}
export function defineConfig(config: SinexConfig): SinexConfig {
  return config
}
