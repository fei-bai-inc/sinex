import { fileURLToPath } from 'node:url'
import { delimiter, join } from 'node:path'
import { spawnSync } from 'node:child_process'

// Developer convenience for a Unix workstation. Native builds on the target OS do not require Zig.
const root = fileURLToPath(new URL('..', import.meta.url))
const host = process.argv[2]
const target = { linux: 'x86_64-unknown-linux-gnu', windows: 'x86_64-pc-windows-gnu' }[host]
if (!['linux', 'windows'].includes(host)) throw new Error('Usage: node scripts/cross.mjs linux|windows')
const tools = join(root, 'test-results/toolchain')
const key = target.replaceAll('-', '_')
const env = {
  ...process.env,
  PATH: [join(root, 'scripts/zig'), join(tools, 'ziglang'), process.env.PATH].join(delimiter),
  ZIG_GLOBAL_CACHE_DIR: join(tools, 'cache'),
  SINEX_RUST_TARGET: target,
  ['CC_' + key]: host + '-cc',
  ['AR_' + key]: 'zig-ar',
  ['CARGO_TARGET_' + key.toUpperCase() + '_LINKER']: host + '-cc',
}
if (spawnSync('zig', ['version'], { env, encoding: 'utf8' }).stdout?.trim() !== '0.14.1') {
  throw new Error(
    'Install Zig 0.14.1 on PATH or use python3 -m pip install --target test-results/toolchain ziglang==0.14.1',
  )
}
const result = spawnSync(process.execPath, [join(root, 'packages/cli/bin.mjs'), 'build', host], {
  cwd: join(root, 'examples/studio'),
  env,
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
