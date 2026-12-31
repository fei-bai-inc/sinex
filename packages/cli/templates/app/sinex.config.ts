import { defineConfig } from '@sinex/cli'
import { env } from 'node:process'
export default defineConfig({
  name: 'My App',
  entry: 'App.tsx',
  id: 'com.example.myapp',
  web: { offline: true },
  mini: env.SINEX_WECHAT_APPID ? { wechat: { project: { appid: env.SINEX_WECHAT_APPID } } } : undefined,
})
