<p align="center">
  <img src="build/icon.png" width="96" alt="Fetchly icon">
</p>

<h1 align="center">Fetchly</h1>

<p align="center">
  A clean, customizable video &amp; audio downloader for the desktop.<br>
  Paste a link, pick a quality, done.
</p>

<p align="center">
  <a href="../../releases/latest"><b>⬇ Download for Windows</b></a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

---

> **Beta.** Fetchly works, but expect rough edges. The UI will keep improving.

## Features

- **Paste and go.** Works with YouTube, Vimeo, TikTok, SoundCloud, X, Twitch and [1,000+ sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).
- **Video or audio.** 4K/1440p/1080p/720p… in MP4, MKV or WebM, or audio-only in MP3, M4A, Opus, FLAC or WAV. Shows estimated file sizes.
- **Playlists.** Pick which items to download.
- **Download queue.** Parallel downloads, live speed and ETA, cancel and retry, plus taskbar progress.
- **Library.** Every finished download in a searchable grid or list. Filter by video or audio, sort, play, show in folder, or move to the trash.
- **Customizable.** Light, dark or system theme, accent colors, compact mode, file-name patterns, subtitles, embedded thumbnails and metadata, SponsorBlock, speed limit, proxy and browser cookies.
- **Clipboard detection.** Copy a link, switch to Fetchly, and it offers to fetch it. You can also drag a link onto the window.
- **Self-updating engine.** Uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), which it downloads and keeps up to date. FFmpeg is bundled.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+L` | Focus the link box |
| `Ctrl+V` | Paste and fetch (on the Download page) |
| `Ctrl+1` / `2` / `3` | Download / Library / Settings |
| `Ctrl+F` | Search the library |

## Install (Windows)

1. Go to [**Releases**](../../releases/latest) and download `Fetchly-Setup-x.y.z.exe`, or the no-install `Fetchly-Portable-x.y.z.exe`.
2. Run it. The app isn't code-signed yet, so Windows SmartScreen may warn you. Click **More info → Run anyway**.
3. On first launch, Fetchly downloads the yt-dlp engine (about 18 MB). This takes a few seconds.

## Build from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm start            # run in development
npm run dist:win     # build installer + portable .exe into dist/
npm run dist:mac     # build .dmg (run on a Mac)
```

Run `npx electron scripts/smoke-test.js` to check the download engine end to end without the UI.

### Releasing

Push a version tag. GitHub Actions builds Windows and macOS and attaches the files to a GitHub Release:

```bash
npm version patch
git push --follow-tags
```

### Project page

The landing page lives in [`docs/`](docs/index.html). To turn it on, go to **Settings → Pages → Deploy from branch → `main` / `docs`**.

## Project structure

```
src/
  main/        Electron main process (engine, queue, library, settings, IPC)
  preload.js   Secure bridge exposed to the UI as window.api
  renderer/    UI (plain HTML/CSS/JS, no build step)
docs/          GitHub Pages landing page
scripts/       Icon generator and engine smoke test
```

## Roadmap

- [x] Windows app
- [ ] UI polish pass
- [ ] macOS build (signed and notarized)
- [ ] Linux AppImage
- [ ] Mobile app (Android first)
- [ ] Browser extension: "Send to Fetchly"
- [ ] Scheduled and channel-subscription downloads

## Responsible use

Fetchly is a front end for yt-dlp. Only download content you own or have permission to save, and follow each website's terms of service and your local copyright laws.

## License

[MIT](LICENSE)
