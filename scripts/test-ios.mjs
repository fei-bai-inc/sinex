import { execFileSync } from 'node:child_process'
import { readFileSync, copyFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'

const udid = process.env.SINEX_IOS_SIMULATOR
if (!udid || !/^([0-9A-F-]{36})$/i.test(udid))
  throw new Error('Set SINEX_IOS_SIMULATOR to your test simulator UUID')
const stride = process.argv.includes('--restyle')
const workflow = process.argv.includes('--workflow')
const app = workflow ? 'workflow' : stride ? 'restyle' : 'studio'
const cwd = resolve(workflow ? 'test-results' : 'examples', app, '.sinex/gpu/ios/simulator')
const output = resolve('test-results', workflow || stride ? app : 'native')
mkdirSync(output, { recursive: true })
const tmp = mkdtempSync(join(output, 'xctest-'))
const result = join(tmp, 'Studio.xcresult')
const spec = JSON.parse(readFileSync(join(cwd, 'project.json'), 'utf8'))
spec.name = 'SinexUITests'
spec.targets.StudioUITests = {
  type: 'bundle.ui-testing',
  platform: 'iOS',
  deploymentTarget: workflow ? '16.4' : '16.0',
  sources: ['StudioUITests.swift'],
  dependencies: [{ target: 'App' }],
  settings: {
    base: {
      GENERATE_INFOPLIST_FILE: 'YES',
      SWIFT_VERSION: '5.0',
      PRODUCT_BUNDLE_IDENTIFIER: 'dev.sinex.' + (stride ? 'stride' : app) + '.uitests',
      TEST_TARGET_NAME: 'App',
    },
  },
}
spec.schemes = {
  StudioUITests: {
    build: { targets: { App: 'all', StudioUITests: ['test'] } },
    test: { targets: ['StudioUITests'] },
  },
}
copyFileSync(
  workflow
    ? 'tests/native/WorkflowUITests.swift'
    : stride
      ? 'tests/native/StrideUITests.swift'
      : 'tests/native/StudioUITests.swift',
  join(cwd, 'StudioUITests.swift'),
)
writeFileSync(join(cwd, 'ui.json'), JSON.stringify(spec, null, 2))
execFileSync('xcodegen', ['generate', '--spec', 'ui.json'], { cwd, stdio: 'inherit' })
execFileSync(
  'xcodebuild',
  [
    '-project',
    'SinexUITests.xcodeproj',
    '-scheme',
    'StudioUITests',
    '-configuration',
    'Release',
    '-destination',
    'platform=iOS Simulator,id=' + udid,
    'ARCHS=' + (process.arch === 'arm64' ? 'arm64' : 'x86_64'),
    '-parallel-testing-enabled',
    'NO',
    '-derivedDataPath',
    'ui-build',
    '-collect-test-diagnostics',
    'never',
    '-resultBundlePath',
    result,
    '-quiet',
    'test',
  ],
  { cwd, stdio: 'inherit', timeout: 240000 },
)
const files = join(tmp, 'files')
execFileSync(
  'xcrun',
  ['xcresulttool', 'export', 'attachments', '--path', result, '--output-path', files],
  { stdio: 'inherit' },
)
const images = JSON.parse(readFileSync(join(files, 'manifest.json'), 'utf8')).flatMap(
  (test) => test.attachments,
)
for (const [key, name] of workflow
  ? [['workflow-restored', 'ios-restored.png']]
  : stride
    ? [
        ['stride-home', 'ios-home.png'],
        ['stride-units', 'ios-units.png'],
        ['stride-filter', 'ios-filter.png'],
      ]
    : [
        ['sinex-english', 'ios.png'],
        ['sinex-chinese', 'ios-zh.png'],
        ['sinex-dark', 'ios-dark.png'],
        ['sinex-list', 'ios-list.png'],
        ['sinex-scroll', 'ios-scroll.png'],
        ['sinex-edit', 'ios-edit.png'],
        ['sinex-wrap', 'ios-wrap.png'],
      ]) {
  const image = images.find((file) => file.suggestedHumanReadableName.includes(key))
  if (!image) throw new Error('Missing screenshot ' + key + ' in ' + files)
  copyFileSync(join(files, image.exportedFileName), join(output, name))
}
rmSync(tmp, { recursive: true, force: true })
console.log('iOS UI tests and screenshots passed · ' + app)
