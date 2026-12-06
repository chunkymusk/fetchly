// End-to-end check of the download engine without the UI.
// Run: npx electron scripts/smoke-test.js [url]
const { app } = require('electron');
const os = require('os');
const path = require('path');
const engine = require('../src/main/engine');
const { DownloadManager } = require('../src/main/downloads');

const url = process.argv.find((a) => /^https?:\/\//.test(a)) || 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const settings = {
  downloadDir: process.env.SMOKE_DIR || path.join(os.tmpdir(), 'stashr-smoke'), filenameTemplate: '%(title)s [%(id)s].%(ext)s',
  videoQuality: '360', videoContainer: 'mp4', audioFormat: 'mp3', audioQuality: '0', concurrency: 2,
  embedThumbnail: true, embedMetadata: true, embedChapters: true, subtitles: false, sponsorblock: false,
  ytdlpPath: '', ffmpegPath: '', proxy: '', rateLimit: '', cookiesBrowser: 'none',
};

app.whenReady().then(async () => {
  try {
    if (!engine.isInstalled(settings)) {
      console.log('Installing yt-dlp…');
      await engine.install();
    }
    console.log('yt-dlp', await engine.version(settings), '| ffmpeg', engine.ffmpegPath(settings) ? 'ok' : 'MISSING');
    const info = await engine.getInfo(settings, url);
    console.log('info:', info.type, '|', info.title, '|', info.duration, 's | qualities', info.qualities);

    const mgr = new DownloadManager(() => settings);
    let pending = 2;
    mgr.on('update', (j) => {
      if (['done', 'error'].includes(j.status)) {
        console.log(`[${j.mode}] ${j.status}`, j.filePath || j.error, j.total || '', j.filePath ? `exists=${require('fs').existsSync(j.filePath)}` : '');
        if (j.meta) console.log(`[${j.mode}] details: ${j.meta.uploadDate}, ${j.meta.viewCount} views, ${j.meta.description.length} chars of description`);
        if (--pending === 0) app.quit();
      }
    });
    mgr.add([{ url: info.url, title: info.title }], { mode: 'video', quality: '360', container: 'mp4' });
    mgr.add([{ url: info.url, title: info.title }], { mode: 'audio', audioFormat: 'mp3' });
  } catch (err) {
    console.error('FAILED:', err.message);
    app.exit(1);
  }
});
