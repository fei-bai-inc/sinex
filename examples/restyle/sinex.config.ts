import { defineConfig } from '@sinex/cli'
import { env } from 'node:process'

export default defineConfig({
  id: 'dev.sinex.stride',
  name: 'Stride',
  web: { offline: true, themeColor: '#17241f' },
  mini: env.SINEX_WECHAT_APPID ? { wechat: { project: { appid: env.SINEX_WECHAT_APPID } } } : undefined,
})
