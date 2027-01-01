import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'

export const compiler =
  process.env.SINEX_WCC_DIR ??
  '/Applications/wechatwebdevtools.app/Contents/Resources/app.asar.unpacked/node_modules/wcc-exec'

export function compile(cwd, bin, ...args) {
  return execFileSync(join(compiler, bin), args, { cwd, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
}
export function compiledPage(cwd, base) {
  const code = compile(cwd, 'wcc', '-d', base + '.wxml')
  const styles = compile(cwd, 'wcsc', base + '.wxss')
  assert.ok(styles.length > 0)
  const view = { window: {}, console }
  runInNewContext(code, view, { timeout: 3000 })
  return { draw: view.$gwx(base + '.wxml'), styles }
}
