import { env } from 'node:process'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { defineConfig } from '@sinex/cli'

const compiler = env.SINEX_WCC_DIR

export default defineConfig({
  id: 'dev.sinex.swatches',
  name: 'Sinex 色谱',
  fontPreset: 'zh-Hans',
  miniFontSubset: true,
  miniPages: [{ path: 'pages/color/index', entry: 'src/Color.tsx' }],
  mini: {
    alipay: { extension: 'src/clipboard.alipay.ts' },
    baidu: { extension: 'src/clipboard.ts' },
    douyin: { extension: 'src/clipboard.ts' },
    kuaishou: { extension: 'src/clipboard.ts' },
    wechat: {
      // This fixture compares one shared module across all five dialects.
      splitPages: false,
      maxBytes: 350_000,
      verify: compiler
        ? ({ outDir, pages }) => {
            const run = (tool: string, ...args: string[]) =>
              execFileSync(join(compiler, tool), args, {
                cwd: outDir,
                maxBuffer: 10 * 1024 * 1024,
              })
            run('wcsc', 'app.wxss')
            for (const page of pages) {
              run('wcc', '-d', page + '.wxml')
              run('wcsc', page + '.wxss')
            }
          }
        : undefined,
      project: env.SINEX_WECHAT_APPID ? { appid: env.SINEX_WECHAT_APPID } : undefined,
      extension: 'src/clipboard.ts',
    },
  },
})
