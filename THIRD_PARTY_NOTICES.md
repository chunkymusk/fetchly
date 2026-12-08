# Third-party notices

Stashr's own code is released under the [MIT license](LICENSE). It also uses, or runs, the following
software, each under its own license. This file is a plain-language summary, not legal advice.

| Component | What it does in Stashr | License | Where to get the source |
| --- | --- | --- | --- |
| [Electron](https://www.electronjs.org/) (includes Chromium and Node.js) | The app shell | MIT; Chromium and its dependencies carry their own licenses, listed in `LICENSES.chromium.html` inside every Stashr download | https://github.com/electron/electron |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Finds and downloads media. Downloaded on first launch, not shipped in the installer | The Unlicense. Its standalone program bundles other components; the licenses are listed on each yt-dlp release page | https://github.com/yt-dlp/yt-dlp |
| [FFmpeg](https://ffmpeg.org/) via [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) 5.3.0 | Merges, converts and embeds media | **GPL-3.0-or-later** (the license file is bundled with the app, in `ffmpeg-static`) | https://ffmpeg.org/download.html#get-sources, and the build scripts at https://github.com/eugeneware/ffmpeg-static |

## About FFmpeg and the GPL

The FFmpeg program inside Stashr is a separate executable that Stashr starts as its own process, the same
way a command line would. Stashr does not link FFmpeg into its own code. The FFmpeg build is licensed under
the GPL (version 3 or later). If you receive Stashr and want the corresponding FFmpeg source code, it is
available from the links above; open an issue at https://github.com/chunkymusk/fetchly/issues if you need help
finding the exact version.

Anyone who wants to avoid GPL-licensed components in their own build can remove the `ffmpeg-static`
dependency and supply a different FFmpeg.
