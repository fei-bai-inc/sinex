import { compiledPage } from './wx-compiler.mjs'
import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
export function loadWechat(root = resolve('examples/studio')) {
  const cwd = join(root, 'dist/wechat')
  const base = './pages/home/index'
  const { draw, styles } = compiledPage(cwd, base)
  const js = readFileSync(join(cwd, base + '.js'), 'utf8')
  function wechatPage(viewport = { windowWidth: 390, windowHeight: 844, pixelRatio: 3 }) {
    let page
    runInNewContext(
      js,
      {
        Page: (p) => {
          page = p
        },
        wx: { getWindowInfo: () => viewport },
        setTimeout,
        clearTimeout,
        console,
      },
      { timeout: 3000, contextCodeGeneration: { strings: false, wasm: false } },
    )
    return page
  }
  return { cwd, base, draw, styles, wechatPage }
}
