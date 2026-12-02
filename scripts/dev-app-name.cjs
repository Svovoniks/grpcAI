// Names the Electron binary used by npm run dev "grpcAI" on macOS.
// The Dock and the app switcher read the name from the bundle's Info.plist, which the
// running app cannot change, so dev runs would otherwise show up as "Electron".
// Packaged builds are unaffected: electron-builder writes its own Info.plist.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const NAME = 'grpcAI'

if (process.platform !== 'darwin') process.exit(0)

const bundle = path.join(path.dirname(require.resolve('electron/package.json')), 'dist/Electron.app')
const plist = path.join(bundle, 'Contents/Info.plist')
if (!fs.existsSync(plist)) {
  console.log('dev app name: Electron.app not found, skipping')
  process.exit(0)
}

const read = (key) => {
  try {
    return execFileSync('plutil', ['-extract', key, 'raw', plist], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

if (read('CFBundleName') === NAME && read('CFBundleDisplayName') === NAME) process.exit(0)

for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
  execFileSync('plutil', ['-replace', key, '-string', NAME, plist])
}
// Editing Info.plist breaks the bundle's ad hoc signature, so sign it again.
execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore' })
console.log(`dev app name: Electron.app now shows as ${NAME}`)
