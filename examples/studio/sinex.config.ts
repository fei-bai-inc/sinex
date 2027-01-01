import { snapshot } from './targets/snapshot.ts'
import { panel } from './targets/panel.ts'
import { defineConfig } from '@sinex/cli'
import { env } from 'node:process'

export default defineConfig({
  id: 'dev.sinex.studio',
  name: 'Sinex Studio',
  plugins: [snapshot, panel],
  assets: { mark: 'assets/mark.png' },
  entry: 'src/App.tsx',
  fontPreset: 'zh-Hans',
  mini: env.SINEX_WECHAT_APPID ? { wechat: { project: { appid: env.SINEX_WECHAT_APPID } } } : undefined,
  vite: { build: { rollupOptions: { input: ['index.html', 'app.html', 'canvas.html'] } } },
  version: '0.1.0',
  androidFormat: env.SINEX_ANDROID_BUNDLE === '1' ? 'aab' : 'apk',
  web: { offline: true, themeColor: '#f7f8fa' },
})
