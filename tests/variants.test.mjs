import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { validate } from '../packages/cli/dist/config.js'
import { bundleFor } from '../packages/cli/dist/portable.js'
import { buildAssets } from '../packages/cli/dist/web.js'
import { platformModules } from '../packages/cli/dist/variants.js'

test('one import picks project overrides and conditional package exports per platform', async (t) => {
  const root = await mkdtemp(resolve('tests/variant-fixture-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const c = validate({
    id: 'dev.test',
    name: 'Test',
    entry: 'App.ts',
    miniPrograms: [
      { name: 'newapp', api: 'custom', directive: 'mp', tap: 'tap', markup: 'm', stylesheet: 's' },
    ],
    vite: { logLevel: 'silent', build: { modulePreload: { polyfill: false } } },
  })
  const files = {
    'index.html': '<script type="module" src="./main.ts"></script>',
    'main.ts': 'import App from "./App";globalThis.result = App',
    'App.ts':
      'import label from "./label";import exact from "./label.ts";import service from "provider";export default [label,exact,service]',
    'label.ts': 'export default "shared-content"',
    'label.native.ts': 'export default "native-content"',
    'label.ios.tsx': 'export default "ios-content"',
    'label.wechat.jsx': 'export default "wechat-content"',
    'label.mini.ts': 'export default "mini-content"',
    'label.web.ts': 'export default "web-content"',
    'label.kiosk.js': 'export default "kiosk-content"',
    'node_modules/provider/package.json': JSON.stringify({
      name: 'provider',
      type: 'module',
      exports: {
        'sinex-wechat': './wx.js',
        'sinex-mini': './mini.js',
        'sinex-web': './web.js',
        'sinex-native': './native.js',
        sinex: './shared.js',
        default: './should-not-resolve.js',
      },
    }),
    'node_modules/provider/wx.js': 'export default "wechat-sdk"',
    'node_modules/provider/mini.js': 'export default "mini-sdk"',
    'node_modules/provider/web.js': 'export default "web-sdk"',
    'node_modules/provider/native.js': 'export {default} from "./internal"',
    'node_modules/provider/internal.js': 'export default "native-sdk"',
    'node_modules/provider/internal.native.ts': 'throw new Error("reserved for another host")',
    'node_modules/provider/shared.js': 'export default "shared-sdk"',
  }
  await mkdir(join(root, 'node_modules/provider'), { recursive: true })
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(root, name), text)))
  const variants = {
    ios: ['ios', 'native'],
    android: ['native', 'native'],
    wechat: ['wechat', 'wechat'],
    douyin: ['mini', 'mini'],
    newapp: ['mini', 'mini'],
    kiosk: ['kiosk', 'shared'],
    unknown: ['shared', 'shared'],
    web: ['web', 'web'],
  }
  for (const [name, [label, sdk]] of Object.entries(variants)) {
    let source
    if (name === 'web') {
      await buildAssets(root, c, 'web')
      const dir = join(root, 'dist/web/assets')
      source = await readFile(
        join(
          dir,
          (await readdir(dir)).find((s) => s.endsWith('.js')),
        ),
        'utf8',
      )
    } else {
      source = Buffer.from(await bundleFor(root, c, name)('globalThis.result = App')).toString()
    }
    const ctx = {}
    runInNewContext(source, ctx, { timeout: 2000 })
    assert.deepEqual([...ctx.result], [label + '-content', 'shared-content', sdk + '-sdk'], name)
    for (const other of ['web', 'wechat', 'mini', 'ios', 'kiosk', 'native']) {
      if (other !== label)
        assert.equal(source.includes(other + '-content'), false, name + ' leaks ' + other)
    }
  }
  const modules = platformModules(root, c, 'ios')
  for (const path of ['../out', './file.css', './file?raw', './file.svg#icon', './end/', 'package']) {
    assert.equal(
      modules.find(path, join(root, 'main.ts'), () => assert.fail('unexpected override: ' + path)),
      undefined,
    )
  }
})
