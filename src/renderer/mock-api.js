// Demo backend for the browser preview only (`npm run preview`, README screenshots).
// It is NOT part of the packaged app: index.html does not load it and electron-builder excludes it.
// The real app always provides window.api via preload.js.
(() => {
  if (window.api) return;

  const listeners = {};
  const emit = (ch, p) => (listeners[ch] || []).forEach((cb) => cb(p));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const id = () => Math.random().toString(36).slice(2);

  const art = (a, b, shape = 0) => {
    const shapes = [
      `<circle cx="300" cy="120" r="90" fill="${b}" opacity=".55"/><circle cx="120" cy="200" r="120" fill="#fff" opacity=".08"/>`,
      `<path d="M0 220 Q120 120 220 180 T480 140 V270 H0Z" fill="${b}" opacity=".6"/><circle cx="360" cy="70" r="34" fill="#fff" opacity=".7"/>`,
      `<rect x="70" y="60" width="160" height="160" rx="24" fill="${b}" opacity=".55" transform="rotate(-12 150 140)"/><rect x="230" y="40" width="160" height="160" rx="80" fill="#fff" opacity=".1"/>`,
      `<path d="M0 270 L160 80 L300 270Z" fill="${b}" opacity=".5"/><path d="M180 270 L340 40 L480 270Z" fill="#fff" opacity=".12"/>`,
    ];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 270"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="480" height="270" fill="url(#g)"/>${shapes[shape % shapes.length]}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  };

  let settings = {
    theme: 'dark', accent: '#10b981', density: 'comfortable', libraryView: 'grid', cardSize: 'medium', hardwareDecode: true, resumePlayback: true, autoplayNext: false,
    downloadDir: 'C:\\Users\\you\\Downloads\\Stashr', mode: 'video', videoQuality: '1080', videoContainer: 'mp4', videoCodec: 'efficient',
    audioFormat: 'mp3', audioQuality: '0', filenameTemplate: '%(title)s [%(id)s].%(ext)s', concurrency: 2,
    embedThumbnail: true, embedMetadata: true, embedChapters: true, subtitles: false, subLangs: 'en', sponsorblock: false,
    rateLimit: '', proxy: '', cookiesBrowser: 'none', clipboardWatch: true, notifications: true,
    autoUpdateEngine: true, lastEngineCheck: Date.now(), ytdlpPath: '', ffmpegPath: '',
  };
  const qp = new URLSearchParams(location.search);
  if (qp.get('theme')) settings.theme = qp.get('theme');
  if (qp.get('accent')) settings.accent = `#${qp.get('accent')}`;

  const now = Date.now();
  const H = 3600 * 1000;
  let library = [
    ['Golden hour drive — a 4K city timelapse', 'Northlight Films', 'Youtube', 'video', 'mp4', 642, 412e6, '#f97316', '#7c3aed', 0],
    ['Late night lo-fi session (1 hour mix)', 'Quiet Rooms', 'Youtube', 'audio', 'mp3', 3605, 86e6, '#0ea5e9', '#312e81', 1],
    ['How suspension bridges actually work', 'Structure Lab', 'Youtube', 'video', 'mp4', 1124, 296e6, '#10b981', '#0f172a', 2],
    ['Morning espresso routine, no talking', 'Small Kitchen', 'Vimeo', 'video', 'mp4', 384, 118e6, '#f59e0b', '#7f1d1d', 3],
    ['Ambient rain on a tin roof', 'Soft Weather', 'Soundcloud', 'audio', 'm4a', 2710, 52e6, '#64748b', '#0f172a', 1],
    ['Building a tiny cabin in 30 days', 'Wildwood Makers', 'Youtube', 'video', 'mkv', 1862, 1.42e9, '#84cc16', '#14532d', 3],
    ['Synthwave drive mix vol. 3', 'Neon Archive', 'Youtube', 'audio', 'mp3', 2433, 58e6, '#ec4899', '#1e1b4b', 0],
    ['Ocean drone footage — Faroe Islands', 'Skyline Studio', 'Youtube', 'video', 'mp4', 497, 368e6, '#06b6d4', '#164e63', 1],
  ].map(([title, uploader, extractor, type, ext, duration, size, a, b, s], i) => ({
    id: id(), title, uploader, extractor, type, ext, duration, size, url: `https://example.com/watch/${i}`,
    thumbnail: art(a, b, s), thumbUrl: art(a, b, s), fileUrl: '', favorite: i % 3 === 0, watched: i === 2, position: [300, 1500, 0, 0, 0, 900, 0, 0][i], lastPlayedAt: [now - H, now - 3 * H, 0, 0, 0, now - 5 * H, 0, 0][i],
    tech: type === 'video' ? { width: [3840, 0, 1920, 1280, 0, 2560, 0, 3840][i], height: [2160, 0, 1080, 720, 0, 1440, 0, 2160][i], fps: 30, vcodec: 'h264', acodec: 'aac', bitrate: 8200 } : { acodec: 'mp3', bitrate: 320 }, filePath: `C:\\Users\\you\\Downloads\\Stashr\\${title}.${ext}`, addedAt: now - i * 7 * H - 5 * 60000, missing: false,
  }));

  const jobs = new Map();
  const seedJob = (o) => {
    const j = { id: id(), status: 'queued', progress: 0, mode: 'video', quality: '1080', container: 'mp4', audioFormat: 'mp3', createdAt: Date.now(), ...o };
    jobs.set(j.id, j);
    return j;
  };
  seedJob({ title: 'Ocean drone footage — Faroe Islands', uploader: 'Skyline Studio', thumbnail: library[7].thumbnail, status: 'done', progress: 1, total: 368e6, createdAt: now - 60000 });
  seedJob({ title: 'Late night lo-fi session (1 hour mix)', uploader: 'Quiet Rooms', thumbnail: library[1].thumbnail, mode: 'audio', status: 'processing', progress: 1, createdAt: now - 30000 });
  seedJob({ title: 'Street food tour: 12 dishes in one night', uploader: 'Wander Plates', thumbnail: art('#ef4444', '#7c2d12', 2), status: 'downloading', progress: 0.62, phase: 'video', speed: 8.4e6, eta: 23, quality: '2160', createdAt: now - 10000 });

  const tick = () => {
    for (const j of jobs.values()) {
      if (j.status !== 'downloading') continue;
      j.progress = Math.min(1, j.progress + 0.004);
      j.eta = Math.max(1, (1 - j.progress) * 60);
      if (j.progress >= 1) {
        j.status = 'done';
        j.total = 512e6;
      }
      emit('downloads:update', { ...j });
    }
  };
  setInterval(tick, 400);

  const demoUrl = 'https://www.youtube.com/watch?v=dQw-demo-01';

  window.api = {
    isMock: true,
    demoUrl,
    appInfo: async () => ({ version: '1.0.0', platform: 'win32', dataDir: '' }),
    getSettings: async () => ({ ...settings }),
    setSettings: async (p) => (settings = { ...settings, ...p }),
    resetSettings: async () => settings,
    chooseFolder: async () => null,
    chooseFile: async () => null,
    setTitleBarOverlay: async () => {},
    relaunch: async () => location.reload(),
    diagnose: async () => { await wait(1200); return [{ id: 'engine', label: 'Download engine', ok: true, detail: '2026.12.06' }, { id: 'ffmpeg', label: 'Video tools (FFmpeg)', ok: true, detail: 'Ready' }, { id: 'folder', label: 'Save folder', ok: true, detail: settings.downloadDir }, { id: 'site', label: 'Reach YouTube', ok: true, detail: 'Found “Me at the zoo” (up to 240p)' }]; },
    uninstall: async () => ({ ok: false, message: 'Uninstall works in the installed app only.' }),
    checkAppUpdate: async () => { await wait(600); return { available: false, current: '1.4.0' }; },
    readClipboard: async () => '',
    openExternal: async (u) => window.open(u, '_blank'),
    openFolder: async () => {},
    openDataFolder: async () => {},
    engineStatus: async () => ({ installed: true, version: '2026.11.27', custom: false, ffmpeg: 'bundled', busy: false }),
    installEngine: async () => {
      for (let r = 0; r <= 10; r++) {
        emit('engine:progress', { state: 'downloading', received: r * 1.8e6, total: 18e6 });
        await wait(120);
      }
      const status = await window.api.engineStatus();
      emit('engine:progress', { state: 'done', status });
      return status;
    },
    fetchInfo: async (url) => {
      await wait(900);
      if (/list=/.test(url)) {
        const entries = Array.from({ length: 8 }, (_, i) => ({
          id: `e${i}`, url: `https://example.com/v/${i}`, title: `Field recording no. ${i + 1}`, duration: 180 + i * 37,
          thumbnail: art(['#6366f1', '#0ea5e9', '#10b981', '#f59e0b'][i % 4], '#111827', i), uploader: 'Soft Weather',
        }));
        return { type: 'playlist', url, title: 'Field recordings — complete collection', uploader: 'Soft Weather', extractor: 'YoutubeTab', thumbnail: entries[0].thumbnail, entries };
      }
      return {
        type: 'video', url, id: 'demo', title: 'Exploring the northern lights — a night in Tromsø (4K)', uploader: 'Northlight Films',
        extractor: 'Youtube', duration: 1338, thumbnail: art('#22d3ee', '#4c1d95', 1), isLive: false, hasVideo: true, maxHeight: 2160,
        qualities: [2160, 1440, 1080, 720, 480, 360],
        sizes: { mp4: { '360': { bytes: 74e6, exact: true }, '480': { bytes: 121e6, exact: true }, '720': { bytes: 248e6, exact: true }, '1080': { bytes: 512e6, exact: true }, '1440': { bytes: 980e6, exact: true }, '2160': { bytes: 2.1e9, exact: true }, best: { bytes: 2.1e9, exact: true } }, other: { '360': { bytes: 74e6, exact: true }, '480': { bytes: 121e6, exact: true }, '720': { bytes: 248e6, exact: true }, '1080': { bytes: 512e6, exact: true }, '1440': { bytes: 980e6, exact: true }, '2160': { bytes: 2.1e9, exact: true }, best: { bytes: 2.1e9, exact: true } }, audio: { m4a: { bytes: 21e6, exact: true }, opus: { bytes: 19e6, exact: true }, mp3: { bytes: 26e6, exact: false }, flac: { bytes: 98e6, exact: false }, wav: { bytes: 178e6, exact: false } } },
      };
    },
    listDownloads: async () => [...jobs.values()].map((j) => ({ ...j })),
    addDownloads: async (items, opts) => {
      for (const it of items) {
        const j = seedJob({ ...it, ...opts, status: 'downloading', progress: 0.02, speed: 6.2e6, eta: 60, phase: 'video' });
        emit('downloads:update', { ...j });
      }
    },
    cancelDownload: async (jid) => {
      const j = jobs.get(jid);
      if (j) {
        j.status = 'canceled';
        emit('downloads:update', { ...j });
      }
    },
    retryDownload: async (jid) => {
      const j = jobs.get(jid);
      if (j) {
        Object.assign(j, { status: 'downloading', progress: 0.01 });
        emit('downloads:update', { ...j });
      }
    },
    removeDownload: async (jid) => {
      jobs.delete(jid);
      emit('downloads:removed', jid);
    },
    clearFinished: async () => {
      for (const j of [...jobs.values()]) if (['done', 'error', 'canceled'].includes(j.status)) window.api.removeDownload(j.id);
    },
    openDownload: async () => {},
    revealDownload: async () => {},
    listLibrary: async () => library.map((i) => ({ ...i })),
    openItem: async () => {},
    revealItem: async () => {},
    removeItem: async (lid) => {
      library = library.filter((i) => i.id !== lid);
      emit('library:changed');
    },
    trashItem: async (lid) => window.api.removeItem(lid),
    removeMissing: async () => {},
    updateItem: async (lid, patch) => {
      library = library.map((i) => (i.id === lid ? { ...i, ...patch } : i));
      if ('title' in patch || 'favorite' in patch || 'watched' in patch) emit('library:changed');
    },
    itemDetails: async (lid) => {
      await wait(500);
      const it = library.find((i) => i.id === lid) || {};
      return {
        tech: it.tech || null,
        meta: {
          description: [
            'Shot over three evenings from the rooftops downtown. Music by Quiet Rooms.',
            '',
            'Gear: mirrorless body, 24–70mm, ND filters.',
            'Full playlist: https://example.com/playlist/golden-hour',
            '',
            '0:00 Intro',
            '1:24 The bridge',
            '4:10 Rush hour',
            '8:02 Night falls',
          ].join('\n'),
          uploadDate: '2026-10-14', viewCount: 1284000, likeCount: 48200, channel: it.uploader || 'Northlight Films', followers: 312000,
          tags: ['timelapse', '4k', 'city', 'golden hour', 'cinematic'],
          chapters: [{ start: 0, title: 'Intro' }, { start: 84, title: 'The bridge' }, { start: 250, title: 'Rush hour' }, { start: 482, title: 'Night falls' }],
          pageUrl: it.url,
        },
        error: '',
      };
    },
    prepareMedia: async (lid) => ({ direct: true, canConvert: true, duration: (library.find((i) => i.id === lid) || {}).duration || 0, streamUrl: '' }),
    stopStream: async () => {},
    previewFrame: async (lid) => (library.find((i) => i.id === lid) || {}).thumbUrl || null,
    scanFolder: async () => {
      for (let n = 0; n < 3; n++) {
        emit('library:scan', { done: n, total: 3 });
        await wait(300);
      }
      return 0;
    },
    on(ch, cb) {
      (listeners[ch] = listeners[ch] || []).push(cb);
      return () => (listeners[ch] = listeners[ch].filter((x) => x !== cb));
    },
  };
})();
