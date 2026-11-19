// Runs after electron-builder has laid out the app, before the installer is made.
// Flips Electron "fuses" - switches inside the app's own exe that remove ways to tamper with it:
//   - the exe can no longer be used as a plain Node.js (ELECTRON_RUN_AS_NODE) to run other code
//   - the NODE_OPTIONS environment variable is ignored
//   - --inspect / --inspect-brk debug switches are ignored
//   - the app is only loaded from its packed app.asar (a loose "app" folder next to it is ignored)
// (The "embedded ASAR integrity" fuse is deliberately NOT turned on: it can stop the app from starting.)
const path = require('node:path')
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  const exe = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.exe')
  await flipFuses(exe, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true
  })
  console.log('  • fuses set on', path.basename(exe))
}
