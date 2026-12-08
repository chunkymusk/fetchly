// Developer ID build for macOS: signed with an Apple Developer ID certificate and notarized by Apple,
// so Gatekeeper opens it without the "unidentified developer" approval step.
//
//   Needs (as environment variables):
//     CSC_LINK, CSC_KEY_PASSWORD                       the Developer ID Application certificate (.p12) and its password
//     APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID   for notarization (or an App Store Connect API key)
//   Run:  npm run dist:mac:signed
//
// The regular `npm run dist:mac` keeps producing the ad-hoc signed build.
const pkg = require('./package.json');

module.exports = {
  ...pkg.build,
  mac: {
    ...pkg.build.mac,
    identity: undefined, // find the Developer ID certificate from CSC_LINK
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: true,
  },
};
