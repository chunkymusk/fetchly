// electron-builder afterPack hook. Runs once per platform build, in this order:
//   1. flip Electron "fuses" (switches that remove unneeded powers from the app binary)
//   2. macOS only: sign the app, so Apple Silicon Macs don't report a downloaded app as "damaged"
//      - with no Developer ID available, an ad-hoc signature (the user approves it once in
//        System Settings → Privacy & Security)
//      - in a Developer ID build (CSC_LINK / CSC_NAME set), electron-builder signs and notarizes by
//        itself afterwards, so nothing is done here.
// Fuses must be flipped BEFORE signing, because flipping changes the binary.
const { execFileSync } = require('child_process');
const path = require('path');

/**
 * What each fuse does for Stashr:
 *  - runAsNode stays ON: yt-dlp needs a JavaScript runtime for YouTube, and Stashr lends it its own
 *    binary via ELECTRON_RUN_AS_NODE (see engine.js). Turning this off would break YouTube downloads.
 *  - nodeOptions env var and --inspect flags OFF: they let another program inject code at launch.
 *  - onlyLoadAppFromAsar ON: the app only runs code from its packed app.asar, not a folder next to it.
 */
async function flipFuses(context) {
  const { FuseV1Options, FuseVersion } = require('@electron/fuses');
  const ext = { darwin: '.app', win32: '.exe', linux: '' }[context.electronPlatformName];
  const exeName = context.electronPlatformName === 'linux' ? context.packager.executableName : context.packager.appInfo.productFilename;
  const binary = path.join(context.appOutDir, `${exeName}${ext}`);
  await require('@electron/fuses').flipFuses(binary, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  console.log('  • electron fuses  set on', binary);
}

function adhocSign(context) {
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  console.log(`  • ad-hoc signing  ${app}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' });
}

exports.default = async function afterPack(context) {
  await flipFuses(context);
  if (context.electronPlatformName !== 'darwin') return;
  const developerId = process.env.CSC_LINK || process.env.CSC_NAME;
  if (developerId) {
    console.log('  • Developer ID build: electron-builder will sign and notarize');
    return;
  }
  adhocSign(context);
};
