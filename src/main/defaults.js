'use strict';
const path = require('path');
const { app } = require('electron');

function defaultSettings() {
  return {
    // Appearance
    theme: 'system', // system | light | dark
    accent: '#10b981',
    density: 'comfortable', // comfortable | compact
    libraryView: 'grid', // grid | list
    cardSize: 'medium', // small | medium | large
    hardwareDecode: true,
    resumePlayback: true,
    autoplayNext: false,

    // Downloads
    downloadDir: path.join(app.getPath('downloads'), 'Stashr'),
    mode: 'video', // video | audio
    videoQuality: '1080', // best | 2160 | 1440 | 1080 | 720 | 480 | 360
    videoContainer: 'mp4', // mp4 | mkv | webm
    videoCodec: 'efficient', // efficient (AV1/VP9, smaller) | compatible (H.264)
    audioFormat: 'mp3', // mp3 | m4a | opus | flac | wav
    audioQuality: '0', // yt-dlp VBR scale, 0 = best
    filenameTemplate: '%(title)s [%(id)s].%(ext)s',
    concurrency: 2,

    // Processing
    embedThumbnail: true,
    embedMetadata: true,
    embedChapters: true,
    subtitles: false,
    subLangs: 'en',
    sponsorblock: false,

    // Network
    rateLimit: '',
    proxy: '',
    cookiesBrowser: 'none',

    // Behavior
    clipboardWatch: true,
    notifications: true,
    checkAppUpdates: true,
    lastAppUpdateCheck: 0,

    // Engine
    autoUpdateEngine: true,
    lastEngineCheck: 0,
    ytdlpPath: '',
    ffmpegPath: '',

    // Window
    windowBounds: null,

  };
}

module.exports = { defaultSettings };
