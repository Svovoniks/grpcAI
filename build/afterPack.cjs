// Signs the macOS app after packaging and before the dmg and zip are made.
//
// electron-builder only signs with Apple certificate types, so releases sign here
// with the fixed self-signed certificate named in GRPCAI_MAC_SIGN_IDENTITY (see the
// release workflow). macOS installs an update only when it is signed by the same
// certificate as the running app, so that certificate must never change.
// Without the variable (local builds) the app gets a clean ad-hoc signature.

const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const identity = process.env.GRPCAI_MAC_SIGN_IDENTITY || '-'
  console.log(`  • signing ${path.basename(app)} with ${identity === '-' ? 'an ad-hoc signature' : `"${identity}"`}`)
  execFileSync('codesign', ['--force', '--deep', '--sign', identity, app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
