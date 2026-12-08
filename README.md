<p align="center">
  <img src="build/icon.png" width="112" alt="Stashr icon">
</p>

<h1 align="center">Stashr</h1>

<p align="center">
  Save videos and music from the web, then watch them anywhere — even offline.<br>
  A clean, customizable downloader with a built-in library and player.
</p>

<p align="center">
  <a href="../../releases/latest"><b>⬇ Download for Windows</b></a> ·
  <a href="../../releases/latest"><b>⬇ Download for Mac</b></a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

---

> **Version 1.3.1.** Stashr (formerly Fetchly). If you used Fetchly, your settings and library move over automatically.

## Features

**Download**
- **Paste and go.** Works with YouTube, Vimeo, TikTok, SoundCloud, X, Twitch and [1,000+ sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).
- **Video or audio.** 4K/1440p/1080p/720p… in MP4, MKV or WebM, or audio-only in MP3, M4A, Opus, FLAC or WAV. Shows estimated file sizes.
- **Playlists.** Pick which items to download.
- **Download queue.** Parallel downloads, live speed and ETA, cancel and retry, plus taskbar progress.
- **Self-healing downloads.** If an attempt fails, Stashr retries on its own: without browser cookies, with other site clients, with any working format, and finally with a freshly updated engine. If your download folder is blocked (for example by macOS privacy settings), it saves to Movies/Videos → Stashr instead and tells you.
- **Fast and small.** Parallel fragment downloads beat per-connection throttling, and "Smaller files" (on by default) picks AV1/VP9, about half the size of H.264 at the same quality.
- **Check downloads.** Settings → About runs a real test of the engine, video tools, your save folder and YouTube.

**Library and player**
- **Built-in player for everything.** Every video and song plays inside Stashr, never in another app. Formats the player can't read directly (AVI, WMV, AC-3/DTS audio, WMA and more) are converted on the fly.
- **Easy seeking.** Hover the seek bar to preview frames, drag to any spot, skip 10 seconds with the buttons, arrow keys or a double-click on either side of the picture, and pick from chapters.
- **Remembers your spot.** Every video and song resumes where you stopped, with a one-click "Start over". When something ends you get Replay and Up next, with optional autoplay.
- **Player extras.** Speed control, picture-in-picture, full screen, mouse-wheel volume, and media keys on your keyboard.
- **Details, even offline.** Each download saves its description, chapters, tags, views, likes and upload date. Open the details panel (I) to read them, click timestamps to jump, and see the file's resolution, frame rate and codecs.
- **Continue watching.** Videos you started sit at the top of the library, with how much time is left.
- **Works offline.** Thumbnails are saved locally, so your whole library looks and plays the same with no internet.
- **Organize.** Favorites, watched status and rename. Sort by date, title, length, size or channel. Filter by video, audio or favorites. Grid or list view with three card sizes.
- **Import your files.** "Scan folder" adds videos and music already in your download folder.
- **One-click folder.** Open your downloads folder straight from the library.

**Make it yours**
- Light, dark or system theme, accent colors, compact mode, file-name patterns, subtitles, embedded thumbnails and metadata, SponsorBlock, speed limit, proxy and browser cookies.
- **Clipboard detection.** Copy a link, switch to Stashr, and it offers to fetch it. You can also drag a link onto the window.
- **Self-updating engine.** Uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), which it downloads and keeps up to date. FFmpeg is bundled.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+L` | Focus the link box |
| `Ctrl+V` | Paste and fetch (on the Download page) |
| `Ctrl+1` / `2` / `3` | Download / Library / Settings |
| `Ctrl+F` | Search the library |
| `Space` or `K` | Player: play/pause |
| `←` `→` / `J` `L` | Player: back/forward 5 s / 10 s (hold Shift on arrows for 30 s) |
| `↑` `↓` / `M` | Player: volume / mute |
| `F` / `I` | Player: full screen / details panel |
| `N` / `P` | Player: next / previous |
| `<` `>` / `0`–`9` | Player: speed / jump to 0–90% |
| `Home` / `End` | Player: jump to start / end |
| `,` `.` | Player: step one frame (while paused) |
| Double-click left / right | Player: skip back / forward 10 s |
| `Esc` | Leave full screen, then close the player |

## Install

**Windows:** download `Stashr-Setup-x.y.z.exe` (or the no-install `Stashr-Portable-x.y.z.exe`) from [**Releases**](../../releases/latest). The app isn't code-signed yet, so SmartScreen may warn you. Click **More info → Run anyway**. Installing over Fetchly upgrades it in place.

**Mac (Apple Silicon):** download `Stashr-x.y.z-mac-arm64.dmg`, open it, and drag Stashr into Applications. Stashr isn't notarized by Apple yet, so approve it once:
1. Open Stashr. macOS says it can't verify the app. Click **Done**.
2. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to Stashr.
3. Open Stashr again and click **Open Anyway**. After that it opens normally.

On first launch Stashr downloads the yt-dlp engine (about 18 MB), which takes a few seconds. It updates itself daily, since sites change often.

## Uninstall

- **Any platform:** Settings → About → **Uninstall Stashr**. You can choose to also delete settings and the library list. Your downloaded videos and music are always kept.
- **Windows:** or use Settings → Apps → Installed apps → Stashr → Uninstall.
- **Mac:** or drag Stashr from Applications to the Trash.

## Build from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm start            # run in development
npm run dist:win     # build installer + portable .exe into dist/
npm run dist:mac     # build .dmg (run on a Mac)
```

Checks:
- `npx electron scripts/smoke-test.js` runs the download engine end to end without the UI.
- `npx electron scripts/library-test.js <folder>` tests folder import, thumbnails and library edits.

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
  main/        Electron main process (engine, queue, library, media, settings, IPC)
  preload.js   Secure bridge exposed to the UI as window.api
  renderer/    UI (plain HTML/CSS/JS, no build step)
docs/          GitHub Pages landing page
scripts/       Icon generator and tests
```

## Roadmap

- [x] Windows app
- [x] macOS build (Apple Silicon, unsigned)
- [x] In-app player and offline library
- [ ] Signed and notarized builds
- [ ] Linux AppImage
- [ ] Mobile app (Android first)
- [ ] Browser extension: "Send to Stashr"
- [ ] Scheduled and channel-subscription downloads

## Responsible use

Stashr is a front end for yt-dlp. Only download content you own or have permission to save, and follow each website's terms of service and your local copyright laws.

## License

[MIT](LICENSE)
