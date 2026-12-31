const Metro = require('metro')
const { getDefaultConfig } = require('@react-native/metro-config')

async function build() {
  const grid = process.argv.includes('--touch')
  const config = getDefaultConfig(__dirname)
  config.watchFolders = [__dirname]
  config.maxWorkers = 4
  config.resolver.useWatchman = false
  const { code } = await Metro.runBuild(config, {
    entry: grid ? 'grid.js' : 'index.js',
    platform: 'android',
    dev: false,
    minify: true,
    sourceMap: false,
    customTransformOptions: { hermes: 'true' },
  })
  require('node:fs').writeFileSync(grid ? 'release-touch.js' : 'release.js', code)
}
build().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
