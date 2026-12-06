'use strict';
/**
 * Download engine: manages the yt-dlp binary, ffmpeg location,
 * metadata lookups and the command-line arguments for downloads.
 */
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const RELEASE_ASSET = {
  win32: 'yt-dlp.exe',
  darwin: 'yt-dlp_macos',
  linux: 'yt-dlp_linux',
};

const QUALITY_LADDER = [2160, 1440, 1080, 720, 480, 360];

function managedPath() {
  const name = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  return path.join(app.getPath('userData'), 'bin', name);
}

function binaryPath(settings) {
  const custom = (settings.ytdlpPath || '').trim();
  return custom || managedPath();
}

function isInstalled(settings) {
  try {
    return fs.statSync(binaryPath(settings)).isFile();
  } catch {
    return false;
  }
}

function ffmpegPath(settings) {
  const custom = (settings.ffmpegPath || '').trim();
  if (custom) return custom;
  try {
    let p = require('ffmpeg-static');
    if (p) p = p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    if (p && fs.existsSync(p)) return p;
  } catch {
    /* not bundled */
  }
  return null;
}

function run(bin, args, { timeout = 120000, maxBuffer = 256 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const msg = extractError(stderr) || err.message;
        const e = new Error(msg);
        e.stderr = stderr;
        return reject(e);
      }
      resolve({ stdout, stderr });
    });
  });
}

function extractError(stderr = '') {
  const lines = String(stderr).split(/\r?\n/).filter(Boolean);
  const errLine = [...lines].reverse().find((l) => l.startsWith('ERROR:'));
  if (!errLine) return '';
  return humanizeError(errLine);
}

function humanizeError(line) {
  let msg = line.replace(/^ERROR:\s*/, '').replace(/^\[[^\]]+\]\s*[\w-]+:\s*/, '');
  if (/Unsupported URL/i.test(msg)) return 'This link isn’t supported. Try a direct link to a video or playlist.';
  if (/Sign in to confirm your age|age-restricted/i.test(msg))
    return 'This video is age-restricted. Set “Use cookies from browser” in Settings → Network.';
  if (/Private video/i.test(msg)) return 'This video is private.';
  if (/Video unavailable/i.test(msg)) return 'This video is unavailable.';
  if (/Sign in to confirm you.re not a bot/i.test(msg))
    return 'The site asked to verify you’re not a bot. Set “Use cookies from browser” in Settings → Network.';
  if (/Unable to download webpage|getaddrinfo|timed out/i.test(msg))
    return 'Couldn’t reach the site. Check your internet connection.';
  return msg;
}

/** Downloads the latest official yt-dlp release into the app's data folder. */
async function install(onProgress) {
  const asset = RELEASE_ASSET[process.platform];
  if (!asset) throw new Error(`Unsupported platform: ${process.platform}`);
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  const dest = managedPath();
  const tmp = `${dest}.download`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Engine download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const out = fs.createWriteStream(tmp);
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      if (onProgress) onProgress({ received, total });
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, dest);
  return dest;
}

async function version(settings) {
  if (!isInstalled(settings)) return null;
  try {
    const { stdout } = await run(binaryPath(settings), ['--version'], { timeout: 30000 });
    return stdout.trim();
  } catch {
    return null;
  }
}

function networkArgs(settings) {
  const a = [];
  if (settings.proxy && settings.proxy.trim()) a.push('--proxy', settings.proxy.trim());
  if (settings.cookiesBrowser && settings.cookiesBrowser !== 'none') a.push('--cookies-from-browser', settings.cookiesBrowser);
  return a;
}

function pickThumb(e) {
  if (e.thumbnail) return e.thumbnail;
  const list = (e.thumbnails || []).filter((t) => t && t.url);
  if (!list.length) return '';
  // Prefer a medium-sized image (~ 480px wide) for crisp but light thumbnails
  const sized = list.filter((t) => t.width);
  if (sized.length) {
    sized.sort((a, b) => Math.abs(a.width - 480) - Math.abs(b.width - 480));
    return sized[0].url;
  }
  return list[list.length - 1].url;
}

function sizeOf(f) {
  return f.filesize || f.filesize_approx || 0;
}

function estimateSizes(formats = [], duration = 0) {
  const videos = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height);
  const audios = formats.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'));
  const bestAudio = audios.sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  const audioSize = bestAudio ? sizeOf(bestAudio) || (bestAudio.abr && duration ? (bestAudio.abr * 1000 * duration) / 8 : 0) : 0;

  const sizes = { audio: audioSize || null };
  const pickVideo = (maxH) => {
    const c = videos.filter((f) => f.height <= maxH).sort((a, b) => b.height - a.height || (b.tbr || 0) - (a.tbr || 0));
    return c[0];
  };
  for (const h of [Infinity, ...QUALITY_LADDER]) {
    const v = pickVideo(h);
    const key = h === Infinity ? 'best' : String(h);
    let vs = v ? sizeOf(v) || (v.tbr && duration ? (v.tbr * 1000 * duration) / 8 : 0) : 0;
    sizes[key] = vs ? vs + (v.acodec && v.acodec !== 'none' ? 0 : audioSize) : null;
  }
  return sizes;
}

function normalizeInfo(info, sourceUrl) {
  if (info._type === 'playlist' || Array.isArray(info.entries)) {
    const entries = (info.entries || [])
      .filter(Boolean)
      .map((e) => ({
        id: e.id,
        url: e.webpage_url || e.url || e.original_url,
        title: e.title || e.id || 'Untitled',
        duration: e.duration || null,
        thumbnail: pickThumb(e),
        uploader: e.uploader || e.channel || info.uploader || info.channel || '',
        extractor: e.ie_key || info.extractor_key || '',
      }))
      .filter((e) => e.url && /^https?:\/\//i.test(e.url));
    return {
      type: 'playlist',
      id: info.id,
      url: info.webpage_url || sourceUrl,
      title: info.title || 'Playlist',
      uploader: info.uploader || info.channel || '',
      extractor: info.extractor_key || info.extractor || '',
      thumbnail: pickThumb(info) || (entries[0] && entries[0].thumbnail) || '',
      entries,
    };
  }

  const formats = info.formats || [];
  const heights = [...new Set(formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height).map((f) => f.height))];
  const maxHeight = heights.length ? Math.max(...heights) : info.height || 0;
  const hasVideo = maxHeight > 0 || formats.some((f) => f.vcodec && f.vcodec !== 'none');
  return {
    type: 'video',
    id: info.id,
    url: info.webpage_url || sourceUrl,
    title: info.title || 'Untitled',
    uploader: info.uploader || info.channel || info.creator || '',
    extractor: info.extractor_key || info.extractor || '',
    duration: info.duration || null,
    thumbnail: pickThumb(info),
    isLive: !!info.is_live,
    hasVideo,
    maxHeight,
    qualities: QUALITY_LADDER.filter((h) => h <= Math.max(maxHeight, 360)),
    sizes: estimateSizes(formats, info.duration || 0),
  };
}

async function getInfo(settings, url) {
  const args = ['-J', '--encoding', 'utf-8', '--flat-playlist', '--no-playlist', '--no-warnings', '--no-colors', ...networkArgs(settings), '--', url];
  const { stdout } = await run(binaryPath(settings), args, { timeout: 90000 });
  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    throw new Error('Couldn’t read information for this link.');
  }
  return normalizeInfo(info, url);
}

const PROGRESS_PREFIX = 'FETCHLY|';
const FILE_PREFIX = 'FETCHLY_FILE|';
const META_PREFIX = 'FETCHLY_META|';
// Everything the library keeps for offline viewing, printed as one JSON line.
const META_TEMPLATE = `${META_PREFIX}%(.{description,upload_date,view_count,like_count,comment_count,channel,uploader,channel_url,uploader_url,channel_follower_count,tags,categories,chapters,webpage_url,width,height,fps})j`;

/** Picks the useful details out of yt-dlp's metadata. */
function normalizeMeta(m) {
  if (!m || typeof m !== 'object') return null;
  const n = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(String(m.upload_date || ''));
  return {
    description: str(m.description, 20000),
    uploadDate: d ? `${d[1]}-${d[2]}-${d[3]}` : '',
    viewCount: n(m.view_count),
    likeCount: n(m.like_count),
    commentCount: n(m.comment_count),
    channel: str(m.channel || m.uploader, 200),
    channelUrl: str(m.channel_url || m.uploader_url, 500),
    followers: n(m.channel_follower_count),
    tags: Array.isArray(m.tags) ? m.tags.filter((t) => typeof t === 'string').slice(0, 30) : [],
    categories: Array.isArray(m.categories) ? m.categories.filter((t) => typeof t === 'string').slice(0, 5) : [],
    chapters: Array.isArray(m.chapters)
      ? m.chapters.filter((c) => c && Number.isFinite(c.start_time)).slice(0, 200).map((c) => ({ start: c.start_time, title: str(c.title, 200) }))
      : [],
    pageUrl: str(m.webpage_url, 1000),
  };
}

function parseMetaLine(line) {
  try {
    return normalizeMeta(JSON.parse(line.slice(META_PREFIX.length)));
  } catch {
    return null;
  }
}

/** Looks up the details of a link without downloading it. */
async function getDetails(settings, url) {
  const args = ['--skip-download', '--no-playlist', '--encoding', 'utf-8', '--no-warnings', '--no-colors', '--print', META_TEMPLATE, ...networkArgs(settings), '--', url];
  const { stdout } = await run(binaryPath(settings), args, { timeout: 90000 });
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith(META_PREFIX));
  const meta = line && parseMetaLine(line);
  if (!meta) throw new Error('Couldn’t load details for this video.');
  return meta;
}

function downloadArgs(job, settings) {
  const a = [
    '--newline',
    '--encoding', 'utf-8',
    '--progress',
    '--no-colors',
    '--no-playlist',
    '--no-simulate',
    '--no-mtime',
    '--trim-filenames', '180',
    '--progress-template',
    `download:${PROGRESS_PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.vcodec)s`,
    '--print', `after_move:${FILE_PREFIX}%(filepath)s`,
    '--print', `after_move:${META_TEMPLATE}`,
    '-P', job.dir,
    '-P', `temp:${job.tempDir}`,
    '-o', settings.filenameTemplate || '%(title)s [%(id)s].%(ext)s',
    ...networkArgs(settings),
  ];

  const ffmpeg = ffmpegPath(settings);
  if (ffmpeg) a.push('--ffmpeg-location', ffmpeg);
  if (settings.rateLimit && settings.rateLimit.trim()) a.push('-r', settings.rateLimit.trim());

  if (job.mode === 'audio') {
    a.push('-f', 'ba/b', '-x', '--audio-format', job.audioFormat || 'mp3', '--audio-quality', String(settings.audioQuality ?? '0'));
    if (settings.embedThumbnail && !['wav'].includes(job.audioFormat)) a.push('--embed-thumbnail');
  } else {
    const container = job.container || 'mp4';
    const sort = [];
    if (job.quality && job.quality !== 'best') sort.push(`res:${job.quality}`);
    if (container === 'mp4') sort.push('vcodec:h264', 'acodec:m4a');
    a.push('-f', 'bv*+ba/b');
    if (sort.length) a.push('-S', sort.join(','));
    a.push('--merge-output-format', container);
    // MP4 stays plain (one video + one audio track) so every Windows player
    // plays it with sound: an embedded cover image becomes a second video
    // track and chapters become a text track, which some players mishandle.
    if (container === 'mkv') {
      if (settings.embedThumbnail) a.push('--embed-thumbnail');
      if (settings.embedChapters) a.push('--embed-chapters');
    } else {
      a.push('--no-embed-chapters', '--no-embed-thumbnail');
    }
    if (container !== 'webm' && settings.subtitles) {
      a.push('--write-subs', '--embed-subs', '--sub-langs', settings.subLangs || 'en');
    }
  }
  if (settings.embedMetadata) a.push('--embed-metadata');
  if (settings.sponsorblock) a.push('--sponsorblock-remove', 'sponsor,selfpromo,interaction');

  a.push('--', job.url);
  return a;
}

module.exports = {
  managedPath,
  binaryPath,
  isInstalled,
  ffmpegPath,
  install,
  version,
  getInfo,
  getDetails,
  parseMetaLine,
  META_PREFIX,
  downloadArgs,
  humanizeError,
  PROGRESS_PREFIX,
  FILE_PREFIX,
};
