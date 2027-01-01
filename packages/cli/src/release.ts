import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { Config } from './config.js'
import type { NativeTarget } from './index.js'

export type Release = { dir: string; id: string; distribute: boolean }

const required = {
  android: ['KEYSTORE', 'STORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD'],
  ios: ['XCCONFIG', 'EXPORT_OPTIONS'],
  macos: ['APP_IDENTITY', 'INSTALLER_IDENTITY', 'NOTARY_PROFILE'],
  windows: ['CERT_SHA1', 'TIMESTAMP_URL'],
  linux: ['GPG_KEY', 'MAINTAINER'],
}

export async function prepareRelease(root: string, c: Config, target: string, distribute: boolean) {
  if (distribute) {
    if (!Object.hasOwn(required, target)) throw new Error('--distribute needs a native build')
    for (const key of required[target as NativeTarget]) {
      const name = 'SINEX_' + key
      const value = process.env[name]
      if (!value?.trim() || /[\r\n]/.test(value)) throw new Error('Missing or invalid ' + name)
      if (['KEYSTORE', 'XCCONFIG', 'EXPORT_OPTIONS'].includes(key)) await access(resolve(root, value))
    }
    if (target === 'android' && !['apk', 'aab'].includes(c.androidFormat ?? 'apk'))
      throw new Error('androidFormat must be apk or aab')
  }
  const parent = join(root, '.sinex/releases', target)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(join(parent, `${c.id}-${c.version}-${c.buildNumber}-`))
  const id = basename(dir)
  const metadata = { id, target, version: c.version, buildNumber: c.buildNumber, distribute }
  await writeFile(join(dir, 'release.json'), JSON.stringify(metadata, null, 2) + '\n')
  console.log('Sinex private diagnostics → ' + dir)
  return { dir, id, distribute }
}
