import { spawnSync } from 'node:child_process'
import { cp, copyFile, mkdir, writeFile, rm } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve, dirname, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { copyAssets } from './assets.js'
import type { Config } from './config.js'
import type { NativeTarget } from './index.js'
import { linuxInstaller, macInstaller, windowsInstaller } from './installers.js'

export const templates = fileURLToPath(new URL('../templates/', import.meta.url))
const native = resolve(templates, '../native')
const require = createRequire(import.meta.url)
export function command(bin: string, args: string[], cwd: string, env = process.env) {
  const child = spawnSync(bin, args, { cwd, env, stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) throw new Error(bin + ' exited with ' + (child.status ?? child.signal))
}
function capture(bin: string, args: string[]) {
  const result = spawnSync(bin, args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error('Missing tool or SDK: ' + bin + ' ' + args.join(' '))
  return result.stdout.trim()
}
const gradleHome = process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle')
function directories(dir: string) {
  return existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => join(dir, d.name))
    : []
}

function gradle() {
  if (process.env.SINEX_GRADLE) return process.env.SINEX_GRADLE
  for (const type of ['bin', 'all']) {
    const dist = join(gradleHome, 'wrapper/dists/gradle-8.14.3-' + type)
    for (const hash of directories(dist)) {
      const exe = join(hash, 'gradle-8.14.3/bin/gradle')
      if (existsSync(exe)) return exe
    }
  }
  return 'gradle'
}

function javaHome() {
  const configured = process.env.JAVA_HOME
  if (!configured || !existsSync(join(configured, 'release'))) return configured
  const version = Number(
    /JAVA_VERSION="(\d+)/.exec(readFileSync(join(configured, 'release'), 'utf8'))?.[1],
  )
  if (version >= 17 && version <= 24) return configured
  // Android Studio can point to a JDK newer than Gradle supports.
  for (const dir of directories(join(gradleHome, 'jdks'))) {
    if (!existsSync(join(dir, 'provisioned.ok'))) continue
    for (const child of directories(dir)) {
      const path = process.platform === 'darwin' ? join(child, 'Contents/Home') : child
      if (
        existsSync(join(path, 'release')) &&
        /JAVA_VERSION="(17|21)\./.test(readFileSync(join(path, 'release'), 'utf8'))
      )
        return path
    }
  }
  return configured
}

function rustEnv() {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SINEX_FONTS: dirname(require.resolve('@expo-google-fonts/manrope/package.json')),
  }
  if (spawnSync('cargo', ['--version']).status !== 0) {
    const bin = dirname(capture('rustup', ['which', 'rustc']))
    env.PATH = bin + delimiter + process.env.PATH
  }
  return env
}
function androidNdk(env: NodeJS.ProcessEnv) {
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT
  return (
    [env.ANDROID_NDK_HOME, env.NDK_HOME].find((p) => p && existsSync(join(p, 'toolchains/llvm'))) ??
    (sdk &&
      directories(join(sdk, 'ndk')).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0])
  )
}

export function doctor() {
  console.log('Node ' + process.version + ' · ' + process.platform + ' ' + process.arch)
  function report(label: string, bin: string, args: string[], env = process.env, pattern?: RegExp) {
    const r = spawnSync(bin, args, { encoding: 'utf8', env, timeout: 10000 })
    const lines = (r.stdout || r.stderr || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const value = pattern ? lines.find((line) => pattern.test(line)) : lines[0]
    console.log(label + ' · ' + (r.status === 0 && value ? value : 'unavailable'))
  }
  try {
    const env = rustEnv()
    report('Rust', 'rustc', ['--version'], env)
    report('Cargo', 'cargo', ['--version'], env)
  } catch {
    console.log('Rust · install Rust and Cargo to build native targets')
  }
  if (process.platform === 'darwin') {
    report('Xcode', 'xcodebuild', ['-version'])
    report('XcodeGen', 'xcodegen', ['--version'])
  }
  const home = javaHome()
  const env = { ...process.env, JAVA_HOME: home }
  report('Android JDK', home ? join(home, 'bin/java') : 'java', ['-version'], env)
  report('adb', 'adb', ['version'])
  if (process.platform === 'win32')
    report('Gradle', 'cmd.exe', ['/d', '/c', 'gradle', '--version'], env, /^Gradle /)
  else report('Gradle', gradle(), ['--version'], env, /^Gradle /)
  console.log(
    'Android SDK · ' + (process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'not configured'),
  )
  console.log('Android NDK · ' + (androidNdk(process.env) ?? 'not configured'))
}
function mobileEnv(target: string, ios: boolean) {
  const env = rustEnv()
  const key = target.replaceAll('-', '_')
  if (process.platform === 'darwin')
    env.LIBCLANG_PATH ??= join(
      capture('xcode-select', ['-p']),
      'Toolchains/XcodeDefault.xctoolchain/usr/lib',
    )
  if (ios) {
    const sim = target.endsWith('sim') || target.startsWith('x86')
    const sdk = capture('xcrun', ['--sdk', sim ? 'iphonesimulator' : 'iphoneos', '--show-sdk-path'])
    env.IPHONEOS_DEPLOYMENT_TARGET = '16.0'
    env['BINDGEN_EXTRA_CLANG_ARGS_' + key] =
      '-isysroot "' +
      sdk +
      '" -target ' +
      (target.startsWith('x86') ? 'x86_64' : 'arm64') +
      '-apple-ios16.0' +
      (sim ? '-simulator' : '')
  } else {
    const ndk = androidNdk(env)
    if (!ndk) throw new Error('Install an Android NDK and set ANDROID_NDK_HOME')
    const host =
      process.platform === 'darwin'
        ? 'darwin-x86_64'
        : process.platform === 'win32'
          ? 'windows-x86_64'
          : 'linux-x86_64'
    const llvm = join(ndk, 'toolchains/llvm/prebuilt', host)
    const cc = join(llvm, 'bin', target + '28-clang' + (process.platform === 'win32' ? '.cmd' : ''))
    env['CC_' + key] = cc
    env['AR_' + key] = join(llvm, 'bin/llvm-ar')
    env['CARGO_TARGET_' + key.toUpperCase() + '_LINKER'] = cc
    env['CARGO_TARGET_' + key.toUpperCase() + '_RUSTFLAGS'] = '-C link-arg=-Wl,-z,max-page-size=16384'
    env['BINDGEN_EXTRA_CLANG_ARGS_' + key] =
      '--sysroot="' + join(llvm, 'sysroot') + '" --target=' + target + '28'
  }
  return env
}

function cargo(root: string, target: string | undefined, config: Config) {
  const mobile = target?.includes('ios') || target?.includes('android')
  const env = mobile && target ? mobileEnv(target, target.includes('ios')) : rustEnv()
  if (config.release) {
    env.SINEX_RELEASE_ID = config.release.id
    env.CARGO_PROFILE_RELEASE_DEBUG = '1'
    env.CARGO_PROFILE_RELEASE_STRIP = 'none'
    if (process.platform === 'darwin' && !target) env.CARGO_PROFILE_RELEASE_SPLIT_DEBUGINFO = 'packed'
    if (target?.includes('ios')) env.CARGO_PROFILE_RELEASE_SPLIT_DEBUGINFO = 'off'
  }
  const cache = resolve(
    root,
    process.env.SINEX_CARGO_TARGET_DIR ??
      (existsSync(join(native, 'target')) ? join(native, 'target') : join(root, '.sinex/cargo')),
  )
  const args = [
    mobile ? 'rustc' : 'build',
    '--locked',
    '--release',
    '--target-dir',
    cache,
    ...(mobile
      ? ['--lib', '--crate-type', target!.includes('ios') ? 'staticlib' : 'cdylib']
      : ['--bin', 'sinex-host']),
  ]
  if (target) args.push('--target', target)
  const features = []
  if (config.nativeHttp) features.push('http')
  if (mobile && config.fontPreset === 'zh-Hans') features.push('zh-hans')
  if (features.length) args.push('--features', features.join(','))
  command('cargo', args, native, env)
  return join(cache, target ?? '', 'release')
}

async function resources(root: string, out: string, dir: string, c: Config) {
  await mkdir(dir, { recursive: true })
  await copyAssets(root, c, dir)
  await copyFile(join(out, 'app.js'), join(dir, 'app.js'))
  await writeFile(join(dir, 'sinex.id'), c.id)
  if (c.fallbackFont) await copyFile(join(out, 'fallback.ttf'), join(dir, 'fallback.ttf'))
  else await rm(join(dir, 'fallback.ttf'), { force: true })
  await copyFile(join(templates, 'fonts/NotoEmoji-OFL.txt'), join(dir, 'NotoEmoji-OFL.txt'))
  await copyFile(join(out, 'Manrope-OFL.txt'), join(dir, 'Manrope-OFL.txt'))
  if (c.fallbackFontLicense)
    await copyFile(join(out, 'fallback-license.txt'), join(dir, 'fallback-license.txt'))
  else await rm(join(dir, 'fallback-license.txt'), { force: true })
}

async function android(root: string, c: Config, out: string, dir: string, release: boolean) {
  const lib = cargo(root, 'aarch64-linux-android', c)
  await cp(join(templates, 'android'), dir, { recursive: true })
  const main = join(dir, 'src/main')
  if (c.nativeScheme) {
    const path = join(main, 'AndroidManifest.xml')
    const filter = `<intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <category android:name="android.intent.category.BROWSABLE" />
        <data android:scheme="${c.nativeScheme}" />
      </intent-filter>`
    await writeFile(path, readFileSync(path, 'utf8').replace('</activity>', filter + '</activity>'))
  }
  if (c.nativeHttp) {
    const path = join(main, 'AndroidManifest.xml')
    await writeFile(
      path,
      readFileSync(path, 'utf8').replace(
        '<application',
        '<uses-permission android:name="android.permission.INTERNET" />\n  <application',
      ),
    )
  }
  const libs = join(main, 'jniLibs/arm64-v8a')
  await mkdir(libs, { recursive: true })
  await copyFile(join(lib, 'libsinex.so'), join(libs, 'libsinex.so'))
  if (c.release) await copyFile(join(lib, 'libsinex.so'), join(c.release.dir, 'libsinex.so'))
  await resources(root, out, join(main, 'assets'), mobileResources(c))
  await writeFile(
    join(dir, 'gradle.properties'),
    ['sinexId=' + c.id, 'sinexVersion=' + c.version, 'sinexBuild=' + c.buildNumber].join('\n') + '\n',
  )
  await writeFile(
    join(main, 'res/values/strings.xml'),
    '<resources><string name="app_name">' + c.name + '</string></resources>\n',
  )
  const format = c.release?.distribute ? (c.androidFormat ?? 'apk') : undefined
  return assembleAndroid(dir, out, release, format)
}

/** Internal build step also used by the Android comparison fixture. */
export async function assembleAndroid(
  dir: string,
  out: string,
  release: boolean,
  signed?: 'apk' | 'aab',
) {
  const bundle = signed === 'aab'
  const name = signed
    ? 'Sinex-release.' + signed
    : release
      ? 'Sinex-release-unsigned.apk'
      : 'Sinex-debug.apk'
  const archive = join(
    dir,
    'build/outputs',
    bundle ? 'bundle' : 'apk',
    release ? 'release' : 'debug',
    name,
  )
  // An incremental APK can retain large unused gaps after libsinex.so changes.
  // Reassemble the disposable Gradle archive, keeping compilation caches and the
  // last successful application in dist intact until the new build succeeds.
  await rm(archive, { force: true })
  const args = [
    '--console=plain',
    bundle ? 'bundleRelease' : release ? 'assembleRelease' : 'assembleDebug',
  ]
  if (process.env.SINEX_GRADLE_OFFLINE === '1') args.push('--offline')
  const env = {
    ...process.env,
    JAVA_HOME: javaHome(),
    SINEX_SIGN_ANDROID: signed ? '1' : '0',
    SINEX_KEYSTORE: signed ? resolve(process.env.SINEX_KEYSTORE!) : undefined,
  }
  if (process.platform === 'win32') command('cmd.exe', ['/d', '/c', 'gradle', ...args], dir, env)
  else command(gradle(), args, dir, env)
  await copyFile(archive, join(out, name))
  return join(out, name)
}

// Keep the license alongside a baked-in font. A user-supplied TTF remains
// a resource, as does the standalone payload produced by sinex sync.
function mobileResources(config: Config) {
  return config.fontPreset ? { ...config, fallbackFont: undefined } : config
}

async function ios(root: string, c: Config, out: string, dir: string, release: boolean) {
  const target = release
    ? 'aarch64-apple-ios'
    : process.arch === 'arm64'
      ? 'aarch64-apple-ios-sim'
      : 'x86_64-apple-ios'
  const sdk = release ? 'iphoneos' : 'iphonesimulator'
  const lib = cargo(root, target, c)
  const resourcesConfig = mobileResources(c)
  await resources(root, out, dir, resourcesConfig)
  await copyFile(join(lib, 'libsinex.a'), join(dir, 'libsinex.a'))
  await copyFile(join(templates, 'ios-main.m'), join(dir, 'main.m'))
  await copyFile(join(templates, 'ios-fields.m'), join(dir, 'fields.m'))
  await cp(join(templates, 'Assets.xcassets'), join(dir, 'Assets.xcassets'), { recursive: true })
  const spec = {
    name: 'Sinex',
    targets: {
      App: {
        type: 'application',
        platform: 'iOS',
        deploymentTarget: '16.0',
        info: {
          path: 'Info.plist',
          properties: {
            CADisableMinimumFrameDurationOnPhone: true,
            ...(c.nativeScheme
              ? { CFBundleURLTypes: [{ CFBundleURLSchemes: [c.nativeScheme] }] }
              : {}),
            UIApplicationSceneManifest: {
              UIApplicationSupportsMultipleScenes: false,
              UISceneConfigurations: {
                UIWindowSceneSessionRoleApplication: [
                  { UISceneConfigurationName: 'Sinex', UISceneDelegateClassName: 'SinexSceneDelegate' },
                ],
              },
            },
          },
        },
        sources: [
          'main.m',
          'fields.m',
          'Assets.xcassets',
          ...(Object.keys(c.assets ?? {}).length ? [{ path: 'sinex-assets', type: 'folder' }] : []),
          'app.js',
          'sinex.id',
          'Manrope-OFL.txt',
          'NotoEmoji-OFL.txt',
          ...(resourcesConfig.fallbackFont ? ['fallback.ttf'] : []),
          ...(c.fallbackFontLicense ? ['fallback-license.txt'] : []),
        ],
        dependencies: [{ framework: 'libsinex.a', embed: false }],
        settings: {
          base: {
            CLANG_ENABLE_OBJC_ARC: 'YES',
            ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
            INFOPLIST_KEY_UISupportedInterfaceOrientations:
              'UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight UIInterfaceOrientationPortraitUpsideDown',
            GENERATE_INFOPLIST_FILE: 'YES',
            INFOPLIST_KEY_CFBundleDisplayName: c.name,
            PRODUCT_NAME: 'App',
            PRODUCT_BUNDLE_IDENTIFIER: c.id,
            MARKETING_VERSION: c.version,
            CURRENT_PROJECT_VERSION: String(c.buildNumber),
            TARGETED_DEVICE_FAMILY: '1,2',
            INFOPLIST_KEY_UILaunchScreen_Generation: 'YES',
            LIBRARY_SEARCH_PATHS: '$(inherited) $(PROJECT_DIR)',
            OTHER_LDFLAGS:
              '-lc++ -framework UIKit -framework CoreGraphics -framework Foundation -framework Metal -framework QuartzCore -framework GameController -framework Security',
          },
        },
      },
    },
  }
  await writeFile(join(dir, 'project.json'), JSON.stringify(spec, null, 2))
  command('xcodegen', ['generate', '--spec', 'project.json'], dir)
  const signed = c.release?.distribute
  if (signed) {
    const plist = resolve(root, process.env.SINEX_EXPORT_OPTIONS!)
    const options = JSON.parse(capture('plutil', ['-convert', 'json', '-o', '-', plist]))
    if (options.destination && options.destination !== 'export')
      throw new Error('Expected local export destination')
  }
  const archive = join(c.release?.dir ?? dir, 'App.xcarchive')
  command(
    'xcodebuild',
    [
      '-project',
      'Sinex.xcodeproj',
      '-scheme',
      'App',
      '-configuration',
      'Release',
      '-sdk',
      sdk,
      '-destination',
      release ? 'generic/platform=iOS' : 'generic/platform=iOS Simulator',
      'ARCHS=' + (target.startsWith('x86') ? 'x86_64' : 'arm64'),
      '-derivedDataPath',
      'build',
      '-quiet',
      'DEBUG_INFORMATION_FORMAT=dwarf-with-dsym',
      ...(signed
        ? ['-xcconfig', resolve(root, process.env.SINEX_XCCONFIG!), '-archivePath', archive, 'archive']
        : ['CODE_SIGNING_ALLOWED=NO', 'build']),
    ],
    dir,
  )
  if (signed) {
    const dest = join(out, 'export')
    command(
      'xcodebuild',
      [
        '-exportArchive',
        '-archivePath',
        archive,
        '-exportOptionsPlist',
        resolve(root, process.env.SINEX_EXPORT_OPTIONS!),
        '-exportPath',
        dest,
      ],
      dir,
    )
    const ipa = readdirSync(dest).find((file) => file.endsWith('.ipa'))
    if (!ipa) throw new Error('Expected an exported IPA. Set destination to export.')
    return join(dest, ipa)
  }
  if (c.release)
    await cp(
      join(dir, 'build/Build/Products/Release-' + sdk + '/App.app.dSYM'),
      join(c.release.dir, 'App.app.dSYM'),
      { recursive: true },
    )
  const app = join(dir, 'build/Build/Products/Release-' + sdk + '/App.app')
  const dest = join(out, release ? 'App-device.app' : 'App.app')
  await rm(dest, { recursive: true, force: true })
  await cp(app, dest, { recursive: true })
  return dest
}

export async function compile(
  root: string,
  c: Config,
  target: NativeTarget,
  out: string,
  release: boolean,
) {
  const dir = join(
    root,
    '.sinex',
    'gpu',
    target,
    target === 'ios' ? (release ? 'device' : 'simulator') : '',
  )
  await mkdir(dir, { recursive: true })
  if (target === 'android') return android(root, c, out, dir, release)
  if (target === 'ios') return ios(root, c, out, dir, release)
  const host =
    process.platform === 'darwin'
      ? 'macos'
      : process.platform === 'win32'
        ? 'windows'
        : process.platform
  if (host !== target && !process.env.SINEX_RUST_TARGET)
    throw new Error(
      'Build on ' +
        target +
        ' or configure a cross linker and SINEX_RUST_TARGET. Use sync ' +
        target +
        ' for a portable JS bundle.',
    )
  if (c.release?.distribute && (host !== target || process.env.SINEX_RUST_TARGET))
    throw new Error('Sign desktop installers on the target host without cross compilation')
  const build = cargo(root, process.env.SINEX_RUST_TARGET, c)
  if (target === 'macos') {
    const app = join(out, c.name + '.app')
    const contents = join(app, 'Contents')
    await mkdir(join(contents, 'MacOS'), { recursive: true })
    await resources(root, out, join(contents, 'Resources'), c)
    await copyFile(join(build, 'sinex-host'), join(contents, 'MacOS/Sinex'))
    await writeFile(
      join(contents, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Sinex</string><key>CFBundleName</key><string>${c.name}</string>
<key>CFBundleIdentifier</key><string>${c.id}</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${c.version}</string><key>CFBundleVersion</key><string>${c.buildNumber}</string>
<key>NSHighResolutionCapable</key><true/></dict></plist>`,
    )
    if (c.release) {
      const exe = join(contents, 'MacOS/Sinex')
      // rustc runs dsymutil before removing its temporary LTO object files.
      await cp(join(build, 'sinex-host.dSYM'), join(c.release.dir, 'sinex-host.dSYM'), {
        recursive: true,
      })
      command('strip', ['-S', exe], dir)
      if (c.release.distribute) return macInstaller(c, app, out, command)
    }
    command('codesign', ['--force', '--sign', '-', app], dir)
    return app
  }
  const exe = target === 'windows' ? 'sinex-host.exe' : 'sinex-host'
  const payload = c.release?.distribute ? join(out, 'app') : out
  if (payload !== out) await resources(root, out, payload, c)
  const binary = join(payload, exe)
  await copyFile(join(build, exe), binary)
  if (c.release && target === 'windows') {
    await copyFile(join(build, 'sinex_host.pdb'), join(c.release.dir, 'sinex_host.pdb'))
    if (c.release.distribute) return windowsInstaller(c, payload, out, command)
  } else if (c.release) {
    await copyFile(join(build, exe), join(c.release.dir, exe))
    command(process.env.SINEX_STRIP ?? 'strip', ['--strip-debug', binary], dir)
    if (c.release.distribute) return linuxInstaller(c, payload, out, command)
  }
  return out
}
