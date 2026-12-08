'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAKE_YTDLP = path.join(__dirname, 'fixtures', 'fake-ytdlp.sh');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), `stashr-${prefix}-`));

/** A complete settings object pointing yt-dlp at the fake program. */
const settingsFor = (dir, extra = {}) => ({
  ytdlpPath: FAKE_YTDLP, ffmpegPath: '', downloadDir: dir, filenameTemplate: '%(title)s.%(ext)s',
  videoQuality: '1080', videoContainer: 'mp4', videoCodec: 'efficient', audioFormat: 'mp3', audioQuality: '0',
  concurrency: 2, embedThumbnail: true, embedMetadata: true, embedChapters: true, subtitles: false,
  sponsorblock: false, rateLimit: '', proxy: '', cookiesBrowser: 'none', ...extra,
});

const launches = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.startsWith('call:')).length : 0);

module.exports = { FAKE_YTDLP, tmp, settingsFor, launches };
