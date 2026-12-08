# Changelog

## 1.4.0

A reliability and safety overhaul, based on a full code review. No change to how downloads look or work
when everything is fine; the difference shows when something goes wrong.

### Fixed
- **Rate limits and "confirm you're not a bot" no longer make things worse.** A 429 now stops after one attempt
  and a bot check after the cookie step, instead of 6+ launches that hit the site harder. The two problems now
  have separate, honest messages, and the cookie setting explains it is the usual fix on a VPN.
- **A damaged `library.json` no longer wipes your library.** Stashr keeps a backup copy, restores from it on
  the next launch, and keeps the damaged file next to it (`.corrupt-…`) instead of overwriting it.
- **The Proxy setting now covers everything.** The engine download, update check and thumbnail fetches go
  through it too, not just yt-dlp.
- **A second copy of Stashr no longer half-starts.** It stops immediately and brings the first one forward.

### Security
- **The yt-dlp download is verified** against the SHA-256 checksums published with each release, and is
  refused if the checksum is missing or does not match.
- **Settings are checked in the app, not trusted from the window.** Every value is validated; the yt-dlp and
  FFmpeg program paths can only be set with the Choose button (a native file dialog); file name patterns can
  no longer point outside the download folder.
- **"Open folder" only opens folders Stashr knows about** and no longer creates arbitrary folders.
- **Fewer powers in the app binary:** Node environment-variable and `--inspect` injection are switched off, and
  the app only loads code from its packed archive. (Run-as-Node stays on: yt-dlp's YouTube support needs it.)
- **The window is denied every permission it doesn't need** (location, camera, notifications from pages and
  so on). Full screen and copy-to-clipboard still work.
- **The demo backend (`mock-api.js`) is no longer shipped** in the app.

### Added
- **New-version notice.** Stashr checks GitHub once a day (turn it off in Settings → Behavior) and tells you
  when a newer version exists. It never installs anything by itself. Settings → About → Updates checks on demand.
- **`npm test`**: 36 automated tests for error handling, retry behaviour, checksum verification, settings
  validation, library storage and more, run on every push. `npm run test:e2e` drives the real app.
- **`npm run preview`**: a browser preview of the interface with demo data.
- **Developer ID signing and notarization support** (`npm run dist:mac:signed`), ready for when an Apple
  Developer certificate is available. See `electron-builder.signed.js`.
- `THIRD_PARTY_NOTICES.md` with the licenses of bundled components, including FFmpeg's GPL.

### Improved
- Library refreshes remember file checks for a few seconds, and playback positions are saved at most every
  five seconds instead of rewriting the whole library file each time.
- Custom yt-dlp path uses a Choose button, with "Use built-in" to go back.
- Build tooling dependencies updated; the app's own dependency audit is clean.
