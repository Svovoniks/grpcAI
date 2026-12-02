// Renders build/icon.svg into the icon files electron-builder and the dev app use.
// Run with: npm run icon (it needs Electron, so it runs as an Electron main script).
// Outputs: build/icon.png (1024 px, Linux, Windows and dev dock) and build/icon.icns (macOS).
const { app, BrowserWindow } = require('electron')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const root = path.join(__dirname, '..')
const svg = fs.readFileSync(path.join(root, 'build/icon.svg'), 'utf8')
const SIZE = 1024

async function render() {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    frame: false,
    transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true }
  })
  const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  // Give the compositor a frame to paint.
  await new Promise((r) => setTimeout(r, 300))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE })
  const png = image.resize({ width: SIZE, height: SIZE, quality: 'best' }).toPNG()
  fs.writeFileSync(path.join(root, 'build/icon.png'), png)
  win.destroy()
}

function makeIcns() {
  if (process.platform !== 'darwin') return console.log('skipping icon.icns: iconutil is macOS only')
  const set = fs.mkdtempSync(path.join(os.tmpdir(), 'grpcai-icon-')) + '/icon.iconset'
  fs.mkdirSync(set)
  const src = path.join(root, 'build/icon.png')
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale
      const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`
      execFileSync('sips', ['-z', String(px), String(px), src, '--out', path.join(set, name)], { stdio: 'ignore' })
    }
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(root, 'build/icon.icns')])
  fs.rmSync(path.dirname(set), { recursive: true, force: true })
}

app.dock?.hide()
app.whenReady().then(async () => {
  try {
    await render()
    makeIcns()
    console.log('wrote build/icon.png and build/icon.icns')
    app.exit(0)
  } catch (err) {
    console.error(err)
    app.exit(1)
  }
})
