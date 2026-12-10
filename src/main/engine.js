'use strict';
/**
 * Download engine: manages the yt-dlp binary, ffmpeg location,
 * metadata lookups and the command-line arguments for downloads.
 */
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const crypto = require('crypto');
const http = require('./http');

const RELEASE_ASSET = {
  win32: 'yt-dlp.exe',
  darwin: 'yt-dlp_macos',
  linux: 'yt-dlp_linux',
};

const QUALITY_LADDER = [2160, 1440, 1080, 720, 480, 360];

/*
 * Lookup results are kept on disk for a while so the download can start from them
 * (--load-info-json) instead of asking the site again, which saves a few seconds per download.
 * Media links in them expire after several hours, so they are only reused for a short time.
 */
const INFO_TTL = 60 * 60 * 1000;
const infoCache = new Map(); // page url -> { file, at }

function infoDir() {
  return path.join(os.tmpdir(), 'stashr', 'info');
}

function rememberInfo(urls, json) {
  try {
    const dir = infoDir();
    fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    for (const name of fs.readdirSync(dir)) {
      const f = path.join(dir, name);
      try {
        if (now - fs.statSync(f).mtimeMs > INFO_TTL) fs.rmSync(f, { force: true });
      } catch {
        /* ignore */
      }
    }
    const file = path.join(dir, `${crypto.createHash('sha1').update(urls[0]).digest('hex')}.json`);
    fs.writeFileSync(file, json);
    for (const u of urls) if (u) infoCache.set(u, { file, at: now });
    return file;
  } catch {
    return null;
  }
}

/** The saved lookup for `url`, if it is recent enough to download from. */
function cachedInfoFile(url) {
  const hit = infoCache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.at > INFO_TTL || !fs.existsSync(hit.file)) {
    infoCache.delete(url);
    return null;
  }
  return hit.file;
}

/*
 * Format choice. The same rules pick the format for a download and for the size shown before it,
 * so the size in the quality menu is the size of what actually gets downloaded.
 */
function videoSpec(quality) {
  const q = parseInt(quality, 10);
  return Number.isFinite(q) ? `bv*[height<=${q}]+ba/b[height<=${q}]/bv*+ba/b` : 'bv*+ba/b';
}

function videoSort(settings, container) {
  const s = ['res'];
  if (container === 'mp4') {
    // Efficient keeps yt-dlp's codec order (AV1 > VP9 > H.264): same quality, far smaller files.
    if (settings.videoCodec === 'compatible') s.push('vcodec:h264');
    s.push('acodec:m4a');
  }
  return s.join(',');
}

/** m4a and opus are saved as the site sends them (no re-encoding), so pick that track when it exists. */
function audioSpec(format) {
  if (format === 'm4a') return 'ba[ext=m4a]/ba/b';
  if (format === 'opus') return 'ba[acodec=opus]/ba/b';
  return 'ba/b';
}

// Average MP3 bitrate (kbps) for each VBR quality setting, 0 = best.
const MP3_KBPS = [245, 225, 190, 175, 165, 130, 115, 100, 85, 65];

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

/**
 * Environment for yt-dlp. Stashr's own runtime doubles as the JavaScript engine YouTube
 * now requires (ELECTRON_RUN_AS_NODE makes the app binary behave like Node.js).
 */
function engineEnv() {
  return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ELECTRON_RUN_AS_NODE: '1' };
}

function jsRuntimeArgs() {
  return process.versions.electron ? ['--js-runtimes', `node:${process.execPath}`] : [];
}

/** Arguments every yt-dlp call gets: patient networking and the JS runtime. */
function baseArgs() {
  return [
    '--encoding', 'utf-8', '--no-colors',
    '--retries', '10', '--extractor-retries', '3', '--fragment-retries', '10',
    '--file-access-retries', '10', '--socket-timeout', '30',
    ...jsRuntimeArgs(),
  ];
}

function run(bin, args, { timeout = 120000, maxBuffer = 256 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer, windowsHide: true, env: engineEnv() }, (err, stdout, stderr) => {
      if (err) {
        const msg = extractError(stderr) || (err.killed ? 'The site took too long to respond.' : err.message);
        const e = new Error(msg);
        e.stderr = stderr;
        e.kind = classifyError(`${stderr}\n${err.message}`);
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

/**
 * Sorts a failure into what to do next:
 *  ratelimit  – the site answered 429 / Too Many Requests: stop, retrying only makes it worse
 *  botcheck   – "Sign in to confirm you're not a bot": try one other client, then stop
 *  cookies    – reading browser cookies failed (retry without them)
 *  permission – the save folder can't be written (use another folder)
 *  fatal      – nothing will help (private, removed, unsupported, DRM…)
 *  network    – no connection
 *  retry      – anything else: try another method
 */
function classifyError(text = '') {
  const t = String(text);
  if (/Could not copy .*cookie|cookies? database|Failed to decrypt|keyring|DPAPI|Full Disk Access|cookies from browser/i.test(t)) return 'cookies';
  if (/Operation not permitted|Permission denied|Errno 13|WinError 5\b|Access is denied|EPERM|EACCES|Read-only file system/i.test(t)) return 'permission';
  if (/Unsupported URL|Private video|has been removed|account .*terminated|This video is DRM|DRM protected|members-only|Join this channel|not available in your country|geo.?restrict|This live event will begin/i.test(t)) return 'fatal';
  if (/getaddrinfo|Name or service not known|No address associated|Network is unreachable|nodename nor servname/i.test(t)) return 'network';
  if (/HTTP Error 429|Too Many Requests/i.test(t)) return 'ratelimit';
  if (/Sign in to confirm you.re not a bot/i.test(t)) return 'botcheck';
  return 'retry';
}

function humanizeError(line) {
  const msg = String(line).replace(/^ERROR:\s*/, '').replace(/^\[[^\]]+\]\s*[\w-]+:\s*/, '');
  if (/Unsupported URL/i.test(msg)) return 'This link isn’t supported. Try a direct link to a video or playlist.';
  if (/Sign in to confirm your age|age-restricted|inappropriate for some users/i.test(msg))
    return 'This video is age-restricted, so the site requires a signed-in account.';
  if (/Private video/i.test(msg)) return 'This video is private.';
  if (/members-only|Join this channel/i.test(msg)) return 'This video is for channel members only.';
  if (/DRM/i.test(msg)) return 'This video is copy-protected (DRM) and can’t be downloaded.';
  if (/not available in your country|geo.?restrict/i.test(msg)) return 'This video isn’t available in your country.';
  if (/This live event will begin|Premieres in/i.test(msg)) return 'This live stream or premiere hasn’t started yet.';
  if (/Video unavailable|has been removed|terminated/i.test(msg)) return 'This video is unavailable or was removed.';
  if (/HTTP Error 429|Too Many Requests/i.test(msg))
    return 'The site is limiting requests from your connection right now. Wait several minutes before trying again, or switch networks.';
  if (/Sign in to confirm you.re not a bot/i.test(msg))
    return 'YouTube wants proof you’re not a bot, which often happens on VPNs and shared networks. Switch VPN server or network, or turn on Settings → Network → Use cookies from browser.';
  if (/HTTP Error 403|Forbidden/i.test(msg)) return 'The site refused the download after several attempts. Try again later.';
  if (/Requested format is not available/i.test(msg)) return 'That quality isn’t available for this video.';
  if (/Could not copy .*cookie|cookies? database|Failed to decrypt|keyring|DPAPI/i.test(msg)) return 'Couldn’t read cookies from your browser.';
  if (/only works when logged-in|login required|logged in|account credentials|requires authentication/i.test(msg))
    return 'This video needs a signed-in account on the site, so it can’t be downloaded anonymously.';
  if (/Operation not permitted|Permission denied|Access is denied|WinError 5\b|EPERM|EACCES/i.test(msg))
    return 'Stashr isn’t allowed to save to that folder. Pick another folder in Settings → Downloads.';
  if (/Unable to download webpage|getaddrinfo|timed out|Connection reset|Network is unreachable/i.test(msg))
    return 'Couldn’t reach the site. Check your internet connection.';
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}

const RELEASE_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

/** Finds the SHA-256 listed for `name` in a GNU-style SHA2-256SUMS file. */
function parseSha256Sums(text, name) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+?)\s*$/.exec(line);
    if (m && m[2] === name) return m[1].toLowerCase();
  }
  return null;
}

/**
 * Downloads the latest official yt-dlp release into the app's data folder and checks its
 * SHA-256 against the checksum file published with the release before keeping it.
 */
async function install(onProgress, { baseUrl = RELEASE_BASE } = {}) {
  const asset = RELEASE_ASSET[process.platform];
  if (!asset) throw new Error(`Unsupported platform: ${process.platform}`);
  const dest = managedPath();
  const tmp = `${dest}.download`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const sumsRes = await http.fetch(`${baseUrl}/SHA2-256SUMS`, { redirect: 'follow' });
  if (!sumsRes.ok) throw new Error(`Couldn’t fetch the engine checksum (HTTP ${sumsRes.status}). Try again in a moment.`);
  const expected = parseSha256Sums(await sumsRes.text(), asset);
  if (!expected) throw new Error('The release did not list a checksum for this engine, so it was not installed.');

  const res = await http.fetch(`${baseUrl}/${asset}`, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Engine download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(tmp);
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      hash.update(value);
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      if (onProgress) onProgress({ received, total });
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  if (hash.digest('hex') !== expected) {
    fs.rmSync(tmp, { force: true });
    throw new Error('The downloaded engine failed its integrity check, so it was not installed. Try again.');
  }
  if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755);
  if (process.platform === 'darwin') prepareMacBinary(tmp);
  fs.renameSync(tmp, dest);
  return dest;
}

/** Makes sure macOS will run the downloaded engine: no quarantine flag and a valid signature. */
function prepareMacBinary(file) {
  const { execFileSync } = require('child_process');
  try {
    execFileSync('/usr/bin/xattr', ['-c', file], { stdio: 'ignore' });
  } catch {
    /* no attributes */
  }
  try {
    execFileSync('/usr/bin/codesign', ['--verify', file], { stdio: 'ignore' });
  } catch {
    try {
      execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', file], { stdio: 'ignore' });
    } catch {
      /* best effort */
    }
  }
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

const usesCookies = (settings) => !!settings.cookiesBrowser && settings.cookiesBrowser !== 'none';
function networkArgs(settings, { cookies = true } = {}) {
  const a = [];
  if (settings.proxy && settings.proxy.trim()) a.push('--proxy', settings.proxy.trim());
  if (cookies && usesCookies(settings)) a.push('--cookies-from-browser', settings.cookiesBrowser);
  return a;
}

// Other YouTube clients to try when the default one is refused.
const ALT_CLIENTS = 'youtube:player_client=default,tv,web_safari,mweb';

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

/** Sizes of the converted audio formats, worked out from the length (MP3, FLAC and WAV are re-encoded). */
function convertedAudioSizes(settings, duration, sourceAsr) {
  if (!duration) return {};
  const q = Math.min(9, Math.max(0, parseInt(settings.audioQuality, 10) || 0));
  const cover = settings.embedThumbnail ? 60 * 1024 : 0;
  const wav = Math.round(duration * (sourceAsr || 48000) * 2 * 2) + 44;
  return {
    mp3: { bytes: Math.round((duration * MP3_KBPS[q] * 1000) / 8) + cover, exact: false },
    flac: { bytes: Math.round(wav * 0.55) + cover, exact: false },
    wav: { bytes: wav, exact: false },
  };
}

/**
 * Rough sizes straight from the format list, used only when yt-dlp's own selection (exactSizes)
 * can't run. Shape: { mp4: { best, 1080, … }, other: { … }, audio: { m4a, opus, mp3, flac, wav } }.
 */
function estimateSizes(formats = [], duration = 0, settings = {}) {
  const guess = (f) => sizeOf(f) || (f && f.tbr && duration ? (f.tbr * 1000 * duration) / 8 : 0);
  const videos = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height);
  const audios = formats.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'));
  const byRate = (a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
  const bestAudio = [...audios].sort(byRate)[0];
  const m4a = audios.filter((f) => f.ext === 'm4a').sort(byRate)[0] || bestAudio;
  const opus = audios.filter((f) => f.acodec === 'opus').sort(byRate)[0] || bestAudio;

  const table = (audio) => {
    const out = {};
    for (const h of [Infinity, ...QUALITY_LADDER]) {
      const v = videos.filter((f) => f.height <= h).sort((a, b) => b.height - a.height || (b.tbr || 0) - (a.tbr || 0))[0];
      const vs = guess(v);
      const bytes = vs ? vs + (v.acodec && v.acodec !== 'none' ? 0 : guess(audio)) : 0;
      out[h === Infinity ? 'best' : String(h)] = bytes ? { bytes: Math.round(bytes), exact: false } : null;
    }
    return out;
  };
  const audio = convertedAudioSizes(settings, duration, bestAudio && bestAudio.asr);
  if (guess(m4a)) audio.m4a = { bytes: Math.round(guess(m4a)), exact: false };
  if (guess(opus)) audio.opus = { bytes: Math.round(guess(opus)), exact: false };
  return { mp4: table(m4a), other: table(opus), audio };
}

const SIZE_PREFIX = 'STASHR_SIZE|';

/**
 * Exact sizes: asks yt-dlp which formats it would download for each choice (offline, from the
 * saved lookup) and adds up their byte counts. Takes about a second.
 */
async function exactSizes(settings, file, info) {
  const keys = ['best', ...info.qualities.map(String)];
  const print = `${SIZE_PREFIX}%(filesize)s|%(filesize_approx)s|%(requested_formats.0.filesize)s|%(requested_formats.1.filesize)s`;
  const ask = async (spec, sort) => {
    const args = ['--load-info-json', file, '--no-warnings', ...baseArgs(), '-f', spec, '--print', print];
    if (sort) args.push('-S', sort);
    const { stdout } = await run(binaryPath(settings), args, { timeout: 45000 });
    return stdout
      .split(/\r?\n/)
      .filter((l) => l.startsWith(SIZE_PREFIX))
      .map((l) => {
        const [size, approx, a, b] = l.slice(SIZE_PREFIX.length).split('|').map(num);
        const bytes = size || approx;
        return bytes ? { bytes, exact: !!size || (a != null && b != null) } : null;
      });
  };
  const videoKeys = info.hasVideo ? keys : [];
  const spec = videoKeys.map(videoSpec).join(',');
  const [mp4, other, audio] = await Promise.all([
    spec ? ask(spec, videoSort(settings, 'mp4')) : [],
    spec ? ask(spec, videoSort(settings, 'webm')) : [],
    ask([audioSpec('m4a'), audioSpec('opus')].join(',')),
  ]);
  const table = (list) => {
    if (list.length !== videoKeys.length) throw new Error('size check incomplete');
    return Object.fromEntries(videoKeys.map((k, i) => [k, list[i]]));
  };
  const coverless = { ...(audio[0] ? { m4a: audio[0] } : {}), ...(audio[1] ? { opus: audio[1] } : {}) };
  return {
    mp4: table(mp4),
    other: table(other),
    audio: { ...convertedAudioSizes(settings, info.duration, null), ...coverless },
  };
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizeInfo(info, sourceUrl, settings = {}) {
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
    sizes: estimateSizes(formats, info.duration || 0, settings),
  };
}

/**
 * Looks up a link, retrying without browser cookies and with other site clients
 * before giving up, so a broken cookie setting never blocks a download.
 */
async function getInfo(settings, url) {
  const attempts = [{ cookies: true }, { cookies: false }, { cookies: false, alt: true }];
  const other = alternateUrl(url);
  if (other) attempts.push({ cookies: false, url: other });
  let lastErr;
  for (const at of attempts) {
    if (at.cookies && !usesCookies(settings)) continue;
    try {
      return await getInfoOnce(settings, at.url || url, at);
    } catch (err) {
      lastErr = err;
      if (err.kind === 'network' || err.kind === 'ratelimit' || (err.kind === 'fatal' && !other)) break;
    }
  }
  throw lastErr;
}

/** Another address for the same video that some sites still serve without an account. */
function alternateUrl(url) {
  const vimeo = /^https?:\/\/(?:www\.)?vimeo\.com\/(?:channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d+)(?:\/([0-9a-f]+))?/i.exec(url);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}${vimeo[2] ? `?h=${vimeo[2]}` : ''}`;
  return null;
}

async function getInfoOnce(settings, url, { cookies, alt }) {
  const args = ['-J', '--flat-playlist', '--no-playlist', '--no-warnings', ...baseArgs(), ...networkArgs(settings, { cookies })];
  if (alt) args.push('--extractor-args', ALT_CLIENTS);
  args.push('--', url);
  const { stdout } = await run(binaryPath(settings), args, { timeout: 120000 });
  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    throw new Error('Couldn’t read information for this link.');
  }
  const result = normalizeInfo(info, url, settings);
  if (result.type !== 'video' || result.isLive) return result;
  // Keep the lookup so the download can start from it, and get exact sizes from it.
  const file = rememberInfo([result.url, url], stdout);
  if (file) {
    try {
      result.sizes = await exactSizes(settings, file, result);
    } catch {
      /* keep the estimates */
    }
  }
  return result;
}

const PROGRESS_PREFIX = 'FETCHLY|';
const FILE_PREFIX = 'FETCHLY_FILE|';
const META_PREFIX = 'FETCHLY_META|';
const PLAN_PREFIX = 'STASHR_PLAN|';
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
  const args = ['--skip-download', '--no-playlist', '--no-warnings', '--print', META_TEMPLATE, ...baseArgs(), ...networkArgs(settings, { cookies: false }), '--', url];
  const { stdout } = await run(binaryPath(settings), args, { timeout: 90000 });
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith(META_PREFIX));
  const meta = line && parseMetaLine(line);
  if (!meta) throw new Error('Couldn’t load details for this video.');
  return meta;
}

/**
 * yt-dlp arguments for a download. `strategy` loosens things step by step when an attempt fails:
 *  cookies: use browser cookies · alt: other site clients · simple: accept any working format
 */
function downloadArgs(job, settings, strategy = {}) {
  const { cookies = true, alt = false, simple = false, infoFile = null } = strategy;
  const a = [
    '--newline',
    ...baseArgs(),
    '--progress',
    '--no-playlist',
    '--concurrent-fragments', '4',
    '--http-chunk-size', '10M', // avoids per-connection throttling on YouTube
    '--no-simulate',
    '--no-mtime',
    '--trim-filenames', '180',
    '--progress-template',
    `download:${PROGRESS_PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.vcodec)s|%(info.format_id)s`,
    // What will be downloaded and how big each part is, so progress covers the whole file.
    '--print', 'before_dl:' + PLAN_PREFIX + '%(requested_formats.0.format_id)s=%(requested_formats.0.filesize,requested_formats.0.filesize_approx)s|%(requested_formats.1.format_id)s=%(requested_formats.1.filesize,requested_formats.1.filesize_approx)s|%(format_id)s=%(filesize,filesize_approx)s',
    '--print', `after_move:${FILE_PREFIX}%(filepath)s`,
    '--print', `after_move:${META_TEMPLATE}`,
    '-P', job.dir,
    '-P', `temp:${job.tempDir}`,
    '-o', settings.filenameTemplate || '%(title)s [%(id)s].%(ext)s',
    ...networkArgs(settings, { cookies }),
  ];
  if (alt) a.push('--extractor-args', ALT_CLIENTS);

  const ffmpeg = ffmpegPath(settings);
  if (ffmpeg) a.push('--ffmpeg-location', ffmpeg);
  if (settings.rateLimit && settings.rateLimit.trim()) a.push('-r', settings.rateLimit.trim());

  if (job.mode === 'audio') {
    a.push('-f', simple ? 'ba/b/bv*+ba' : audioSpec(job.audioFormat), '-x', '--audio-format', job.audioFormat || 'mp3', '--audio-quality', String(settings.audioQuality ?? '0'));
    if (settings.embedThumbnail && !simple && !['wav'].includes(job.audioFormat)) a.push('--embed-thumbnail');
  } else {
    const container = job.container || 'mp4';
    if (simple) {
      a.push('-f', 'bv*+ba/b/bv*/w');
      if (job.quality && job.quality !== 'best') a.push('-S', `res:${job.quality}`);
    } else {
      a.push('-f', videoSpec(job.quality), '-S', videoSort(settings, container));
    }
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
    if (container !== 'webm' && settings.subtitles && !simple) {
      a.push('--write-subs', '--embed-subs', '--sub-langs', settings.subLangs || 'en');
    }
  }
  if (settings.embedMetadata) a.push('--embed-metadata');
  if (settings.sponsorblock && !simple) a.push('--sponsorblock-remove', 'sponsor,selfpromo,interaction');

  // Start from the lookup the user just did when there is one: skips asking the site a second time.
  if (infoFile) a.push('--load-info-json', infoFile);
  else a.push('--', job.url);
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
  classifyError,
  parseSha256Sums,
  alternateUrl,
  engineEnv,
  usesCookies,
  PROGRESS_PREFIX,
  PLAN_PREFIX,
  cachedInfoFile,
  videoSpec,
  videoSort,
  audioSpec,
  estimateSizes,
  FILE_PREFIX,
};
