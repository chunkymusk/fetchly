# Stashr 1.4.1 — work in progress (branch wip-1.4.1)

## Done (code written, NOT yet tested in the app)
- engine.js: exact sizes in the quality menu. After a lookup, yt-dlp picks formats offline
  (`--load-info-json`) with the same rules the download uses (`videoSpec`/`videoSort`/`audioSpec`)
  and reports byte counts. Fallback: `estimateSizes` (new shape `{mp4:{}, other:{}, audio:{}}`,
  values `{bytes, exact}`).
- engine.js: lookups saved to `%TEMP%/stashr/info` for 1 h (`rememberInfo` / `cachedInfoFile`);
  the first download attempt uses `--load-info-json` instead of asking the site again (~3 s faster).
- engine.js: `before_dl` PLAN print + `info.format_id` in progress template.
- downloads.js: one progress bar for video+audio ("X MB of Y MB"), ETA from the whole file;
  if the saved lookup fails, the first retry looks the link up fresh (`freshLookup`).
- app.js: picker shows exact sizes (no "~" when exact), per container; re-renders on container change;
  job row shows "X of Y". mock-api.js updated.
- `npm test`: 31/36 pass (the 5 failures are the Linux-only fake-yt-dlp tests, same as before).

## To do next
1. Real test on Windows (scratchpad real-e2e.js): picker size vs saved file size, smooth progress,
   time per download, audio m4a/mp3, retry when the saved lookup is stale.
2. Rename leftovers from Fetchly to Stashr:
   - engine.js prefixes `FETCHLY|`, `FETCHLY_FILE|`, `FETCHLY_META|` → `STASHR_…`
   - package.json `"name": "fetchly"` → `stashr` (careful: changes the Windows install folder
     `Programs/Fetchly`; installer must still replace the old one — test the upgrade). Keep appId
     `app.fetchly.desktop` (changing it breaks upgrades, shortcuts and notifications) — internal only.
   - Keep `migrateFromFetchly` (moves old users' data).
   - GitHub repo name `chunkymusk/fetchly`: rename on github.com (Settings → rename to `stashr`);
     GitHub redirects old links. Then update package.json publish repo, updates.js, README, notices, tests.
3. One-line update commands that delete the old app (keep library/settings) and install the latest:
   - `install.sh` (Mac): arm64 check, quit app, detach old volumes, remove old Stashr/Fetchly apps and
     old .dmg files (Downloads/Documents/Desktop), remove Fetchly leftovers if Stashr data exists,
     fetch latest `*-mac-arm64.dmg` via GitHub API, ditto into /Applications, `xattr -cr`, open.
     Run: `curl -fsSL https://raw.githubusercontent.com/chunkymusk/<repo>/main/install.sh | bash`
   - `install.ps1` (Windows): stop Stashr, download latest Setup .exe, run `/S`, delete old
     Stashr/Fetchly installers in Downloads, launch. Run: `irm https://raw.githubusercontent.com/chunkymusk/<repo>/main/install.ps1 | iex`
   - README section + optional "Update now" button in Settings → About that runs the same command.
4. Bump to 1.4.1, CHANGELOG, build, install on this PC, tag, push, check one release has all 5 files.
