import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'

const work = resolve('test-results/peers')
const grid = process.argv.includes('--touch')
const suffix = grid ? '-touch' : ''
const app = resolve(work, 'apk' + suffix)
const source = resolve('tests/peers')
const fixtures = join(source, 'android')
const generated = join(work, 'sinex' + suffix, '.sinex/gpu/android/src/main')
const copy = (from, to) => cpSync(from, to, { recursive: true })
const read = (path) => readFileSync(path, 'utf8')
function write(path, content) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
function replace(path, from, to) {
  const original = read(path)
  assert.ok(original.includes(from), 'Fixture input changed: ' + path)
  write(path, original.replace(from, to))
}

for (const file of ['settings.gradle', 'build.gradle', 'gradle.properties', 'peers.pro']) {
  copy(join(fixtures, file), join(app, file))
}
const classes = {
  sinex: 'dev.sinex.MainActivity',
  nativeview: grid ? 'dev.sinex.GridActivity' : 'dev.sinex.ListActivity',
  reactnative: grid ? 'dev.sinex.ReactGridActivity' : 'dev.sinex.ReactListActivity',
  flutter: 'io.flutter.embedding.android.FlutterActivity',
}
for (const [name, activity] of Object.entries(classes)) {
  const main = join(app, name, 'src/main')
  const java = join(main, 'java/dev/sinex')
  const assets = join(main, 'assets')
  const manifest = join(main, 'AndroidManifest.xml')
  mkdirSync(java, { recursive: true })
  mkdirSync(assets, { recursive: true })
  function probe() {
    copy(join(fixtures, 'PeerProbe.java'), join(java, 'PeerProbe.java'))
    const runner =
      '<instrumentation android:name="dev.sinex.PeerProbe" android:targetPackage="dev.sinex.peer.' +
      name +
      '.touch" />'
    replace(manifest, '</manifest>', runner + '\n</manifest>')
  }
  if (name === 'sinex') {
    copy(generated, main)
    if (grid) {
      probe()
      continue
    }
    copy(join(fixtures, 'Completion.java'), join(java, 'Completion.java'))
    replace(
      join(java, 'MainActivity.java'),
      'super.onCreate(savedInstanceState);',
      'super.onCreate(savedInstanceState);\n        Completion.watch(this);',
    )
    continue
  }
  copy(join(generated, 'res'), join(main, 'res'))
  copy(join(generated, 'assets/Manrope-OFL.txt'), join(assets, 'Manrope-OFL.txt'))
  const rn = name === 'reactnative'
  const fl = name === 'flutter'
  const application = rn ? 'android:name="dev.sinex.PeerApplication"' : ''
  write(
    manifest,
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application ${application} android:allowBackup="false" android:label="${name} List"
      android:theme="@style/Theme.Sinex" android:icon="@drawable/icon" android:hardwareAccelerated="true">
    ${fl ? '<meta-data android:name="flutterEmbedding" android:value="2" />' : ''}
    <activity android:name="${activity}" android:exported="true"
        android:configChanges="orientation|screenSize|smallestScreenSize|keyboardHidden|uiMode">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
</manifest>\n`,
  )
  if (grid) probe()
  if (fl) {
    const release = join(work, 'flutter-app/release' + suffix)
    copy(
      join(source, 'flutter/GeneratedPluginRegistrant.java'),
      join(main, 'java/io/flutter/plugins/GeneratedPluginRegistrant.java'),
    )
    copy(join(release, 'arm64-v8a/app.so'), join(main, 'jniLibs/arm64-v8a/libapp.so'))
    copy(join(release, 'flutter_assets'), join(assets, 'flutter_assets'))
    continue
  }
  for (const weight of ['400Regular', '700Bold']) {
    const file = 'Manrope_' + weight + '.ttf'
    const target = rn ? 'fonts/Manrope' + (weight === '700Bold' ? 'Bold' : '') + '.ttf' : file
    copy(join('node_modules/@expo-google-fonts/manrope', weight, file), join(assets, target))
  }
  if (rn) {
    for (const file of ['CMakeLists.txt', 'autolinking.h']) {
      copy(join(source, 'rn', file), join(app, name, file))
    }
    replace(
      join(main, 'res/values/styles.xml'),
      'android:style/Theme.Material.Light.NoActionBar',
      'Theme.AppCompat.Light.NoActionBar',
    )
    copy(join(work, 'rn/index' + suffix + '.android.bundle'), join(assets, 'index.android.bundle'))
    for (const file of [
      'PeerApplication.java',
      grid ? 'ReactGridActivity.java' : 'ReactListActivity.java',
    ]) {
      copy(join(source, 'rn', file), join(java, file))
    }
  } else if (grid) {
    copy(join(fixtures, 'GridActivity.java'), join(java, 'GridActivity.java'))
  } else {
    const path = join(java, 'ListActivity.java')
    copy('tests/native/ListActivity.java', path)
    replace(
      path,
      'try (FileOutputStream file',
      'android.util.Log.i("Peer", "PeerDone " + report);\n        try (FileOutputStream file',
    )
  }
}
