import { cp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Config } from './config.js'
import type { command } from './native.js'

export function macInstaller(c: Config, app: string, out: string, run: typeof command) {
  const pkg = join(out, c.id + '.pkg')
  const env = process.env
  run(
    'codesign',
    ['--force', '--timestamp', '--options', 'runtime', '--sign', env.SINEX_APP_IDENTITY!, app],
    out,
  )
  run('codesign', ['--verify', '--deep', '--strict', app], out)
  run(
    'pkgbuild',
    [
      '--component',
      app,
      '--install-location',
      '/Applications',
      '--sign',
      env.SINEX_INSTALLER_IDENTITY!,
      pkg,
    ],
    out,
  )
  run(
    'xcrun',
    ['notarytool', 'submit', pkg, '--keychain-profile', env.SINEX_NOTARY_PROFILE!, '--wait'],
    out,
  )
  run('xcrun', ['stapler', 'staple', pkg], out)
  run('xcrun', ['stapler', 'validate', pkg], out)
  run('pkgutil', ['--check-signature', pkg], out)
  return pkg
}

export async function windowsInstaller(c: Config, payload: string, out: string, run: typeof command) {
  const sign = (file: string) => {
    run(
      'signtool',
      [
        'sign',
        '/sha1',
        process.env.SINEX_CERT_SHA1!,
        '/fd',
        'SHA256',
        '/tr',
        process.env.SINEX_TIMESTAMP_URL!,
        '/td',
        'SHA256',
        file,
      ],
      out,
    )
    run('signtool', ['verify', '/pa', file], out)
  }
  sign(join(payload, 'sinex-host.exe'))
  const script = join(c.release!.dir, 'setup.iss')
  await writeFile(
    script,
    `\uFEFF[Setup]
AppId=${c.id}
AppName=${c.name}
AppVersion=${c.version}
DefaultDirName={localappdata}\\Programs\\${c.id}
PrivilegesRequired=lowest
OutputBaseFilename=${c.id}-setup
[Files]
Source: "${payload}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
[Icons]
Name: "{userprograms}\\${c.name}"; Filename: "{app}\\sinex-host.exe"
`,
  )
  run('iscc', ['/O' + out, script], out)
  const installer = join(out, c.id + '-setup.exe')
  sign(installer)
  return installer
}

export async function linuxInstaller(c: Config, payload: string, out: string, run: typeof command) {
  const arch = process.arch === 'x64' ? 'amd64' : process.arch === 'arm64' ? 'arm64' : undefined
  if (!arch) throw new Error('Debian packaging requires x64 or arm64')
  const root = join(c.release!.dir, 'deb')
  await cp(payload, join(root, 'opt', c.id), { recursive: true })
  await mkdir(join(root, 'DEBIAN'))
  await writeFile(
    join(root, 'DEBIAN/control'),
    `Package: ${c.id}
Version: ${c.version}-${c.buildNumber}
Architecture: ${arch}
Depends: libxkbcommon-x11-0, libx11-6, libxi6, libxrandr2, libxcursor1, libvulkan1 | libegl1
Maintainer: ${process.env.SINEX_MAINTAINER}
Description: ${c.name}
`,
  )
  const desktop = join(root, 'usr/share/applications')
  await mkdir(desktop, { recursive: true })
  await writeFile(
    join(desktop, c.id + '.desktop'),
    `[Desktop Entry]
Type=Application
Name=${c.name}
Exec=/opt/${c.id}/sinex-host
`,
  )
  const deb = join(out, c.id + '.deb')
  run('dpkg-deb', ['--root-owner-group', '--build', root, deb], out)
  run(
    'gpg',
    ['--batch', '--local-user', process.env.SINEX_GPG_KEY!, '--armor', '--detach-sign', deb],
    out,
  )
  run('gpg', ['--verify', deb + '.asc', deb], out)
  return deb
}
