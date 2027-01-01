import { existsSync } from 'node:fs'
import { mkdir, writeFile, cp, readFile, rename } from 'node:fs/promises'
import { resolve, join, basename, dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { createServer, preview } from 'vite'
import { targets } from './index.js'
import { readConfig } from './config.js'
import { buildAssets, viteOptions } from './web.js'
import { templates, command, doctor } from './native.js'
import { prepareRelease } from './release.js'
import { portable, validateTargets } from './portable.js'
import { watchTarget } from './watch.js'

const help = `Sinex · React application toolkit

  sinex create <directory> [--local] [--react-native]
                                     Scaffold a TypeScript app. --local embeds workspace packages.
                                     --react-native installs the portable component subset.
  sinex dev [--host HOST] [--port N] React Fast Refresh server for web
  sinex dev <target>                 Rebuild mini-program, plugin or native bundle on change
  sinex build [target] [--release]   Build with private diagnostics when --release is set
  sinex build <native> --distribute  Release with external signing and packaging credentials
  sinex sync <target>                Compile a portable bundle without a native toolchain
  sinex verify [mini] [--json]       Check mini-program bundles and replay portable actions
  sinex probe [mini]                Build device test pages for setData timing and correctness
  sinex preview [--port N]           Serve the production web build
  sinex doctor                       Inspect the local toolchain
  sinex targets                      List built-in and project targets

Targets: ${targets.join(', ')}. Default: web. Distribution signing requires --distribute.`

async function create(folder: string | undefined, local: boolean, reactNative: boolean) {
  if (!folder) throw new Error('Usage: sinex create <directory> [--local] [--react-native]')
  const dir = resolve(folder)
  if (existsSync(dir)) throw new Error('Directory already exists: ' + dir)
  const name =
    basename(dir)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'my-app'
  const source = resolve(templates, '..')
  const sdk = resolve(source, '../sinex')
  if (local && !existsSync(join(sdk, 'dist', 'index.js')))
    throw new Error('--local requires the built Sinex workspace')
  await mkdir(dir, { recursive: true })
  await cp(join(templates, 'app'), dir, { recursive: true })
  await cp(join(source, 'LICENSE'), join(dir, 'LICENSE'))
  await rename(join(dir, 'gitignore'), join(dir, '.gitignore'))
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  pkg.name = name
  if (reactNative) {
    // A local dependency also resolves imports in third-party code and its
    // type declarations. No bundler rewrite, global shim or second renderer.
    await cp(join(templates, 'react-native'), join(dir, 'vendor/react-native'), { recursive: true })
    await cp(join(templates, 'react-native-app.tsx'), join(dir, 'App.tsx'))
    pkg.dependencies['react-native'] = 'file:vendor/react-native'
  }
  if (local) {
    await mkdir(join(dir, 'vendor'), { recursive: true })
    for (const [path, section] of [
      [source, pkg.devDependencies],
      [sdk, pkg.dependencies],
    ] as const) {
      const { name, version } = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'))
      const file = name.replace('@', '').replace('/', '-') + '-' + version + '.tgz'
      const args = [
        'pack',
        '--loglevel',
        'error',
        '--ignore-scripts',
        '--pack-destination',
        join(dir, 'vendor'),
      ]
      const npm = process.env.npm_execpath
      if (npm && /npm-cli\.js$/.test(npm)) command(process.execPath, [npm, ...args], path)
      else if (process.platform === 'win32') {
        const installed = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
        if (!existsSync(installed)) throw new Error('Run the create command with npm on Windows')
        command(process.execPath, [installed, ...args], path)
      } else command('npm', args, path)
      section[name] = 'file:vendor/' + file
    }
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  const config = join(dir, 'sinex.config.ts')
  await writeFile(
    config,
    (await readFile(config, 'utf8')).replace(
      'com.example.myapp',
      'com.example.app' + name.replaceAll('-', '').slice(0, 40),
    ),
  )
  console.log(
    'Created ' + dir + '\nNext: cd ' + JSON.stringify(folder) + ' && npm install && npm run dev',
  )
}

export async function run(args: string[]) {
  const {
    positionals: [action, input, ...rest],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      host: { type: 'string' },
      port: { type: 'string' },
      release: { type: 'boolean' },
      distribute: { type: 'boolean' },
      local: { type: 'boolean' },
      'react-native': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })
  if (values.version)
    return console.log(JSON.parse(await readFile(join(templates, '../package.json'), 'utf8')).version)
  if (values.help || !action) return console.log(help)
  if (rest.length) throw new Error('Unexpected arguments: ' + rest.join(' '))
  if (values.distribute && action !== 'build') throw new Error('Use --distribute with sinex build')
  if (values.json && action !== 'verify') throw new Error('Use --json with sinex verify')
  if (values['react-native'] && action !== 'create')
    throw new Error('Use --react-native with sinex create')
  if (action === 'probe') {
    const root = process.cwd()
    const { buildProbe } = await import('./probe.js')
    const paths = await buildProbe(root, await readConfig(root), input)
    for (const path of paths) console.log('Sinex · probe → ' + path)
    console.log('Open a generated project in its host and tap Run test. Timing stays on the device.')
    return
  }
  if (action === 'verify') {
    const root = process.cwd()
    const config = await readConfig(root)
    const { verifyMiniTargets } = await import('./verify.js')
    const results = await verifyMiniTargets(root, config, input)
    if (values.json) console.log(JSON.stringify(results, null, 2))
    else {
      console.table(
        results.map(({ target, pages, bytes, scriptBytes, styleBytes, probe, checks }) => ({
          target,
          pages: pages.length,
          bytes,
          scriptBytes,
          styleBytes,
          steps: probe.steps,
          peakPatchBytes: Math.max(...probe.patchBytes),
          customChecks: checks,
        })),
      )
      console.log(
        'Local builds and simulated Page callbacks. Vendor compilers and devices require separate checks.',
      )
    }
    return
  }
  if (action === 'create') return create(input, !!values.local, !!values['react-native'])
  if (action === 'doctor') return doctor()
  if (action === 'targets') {
    const config = await readConfig(process.cwd())
    console.log([...validateTargets(config)].join('\n'))
    return
  }
  if (!['build', 'sync', 'preview', 'dev'].includes(action)) throw new Error(help)
  const target = input ?? 'web'

  const root = process.cwd()
  const config = await readConfig(root, action === 'dev')
  if (!validateTargets(config).has(target)) throw new Error('Unknown target ' + target)
  if (action === 'dev' || action === 'preview') {
    if (action === 'dev' && target !== 'web') {
      if (values.port || values.host || values.release)
        throw new Error('Use sinex dev ' + target + ' without server or release options')
      return watchTarget(root, target)
    }
    if (target !== 'web') throw new Error('Use sinex build for native targets')
    const port = Number(values.port ?? (action === 'dev' ? 5173 : 4173))
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port')
    const options = viteOptions(root, config, 'web')
    const http = { port, host: values.host ?? '127.0.0.1', strictPort: true }
    const server =
      action === 'dev'
        ? await (await createServer({ ...options, server: { ...options.server, ...http } })).listen()
        : await preview({ ...options, preview: { ...options.preview, ...http } })
    server.printUrls()
    return
  }
  if (action === 'sync' && target === 'web') throw new Error('Use sinex build web')
  const release = !!(values.release || values.distribute)
  if (release) config.release = await prepareRelease(root, config, target, !!values.distribute)
  const result =
    target === 'web'
      ? await buildAssets(root, config, target)
      : await portable(root, config, target, release, action === 'sync')
  console.log('\nSinex · ' + target + ' → ' + result)
}
