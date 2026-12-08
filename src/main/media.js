'use strict';
/**
 * Local media helpers: thumbnail caching (so the library looks right offline),
 * probing files that were not downloaded by the app, and frame extraction.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const http = require('./http');

const VIDEO_EXT = ['mp4', 'mkv', 'webm', 'mov', 'm4v', 'avi', 'wmv', 'flv', 'ts', 'mts', 'm2ts', 'mpg', 'mpeg', '3gp'];
const AUDIO_EXT = ['mp3', 'm4a', 'opus', 'flac', 'wav', 'ogg', 'aac', 'wma', 'aiff', 'alac', 'mka'];
const MEDIA_EXT = new Set([...VIDEO_EXT, ...AUDIO_EXT]);

function run(bin, args, timeout = 60000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') })
    );
  });
}

/** Downloads a remote thumbnail into the cache. Returns the local path or null. */
async function cacheRemoteThumb(url, destNoExt) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await http.fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    if (Number(res.headers.get('content-length')) > 8 * 1024 * 1024) return null; // thumbnails are small
    const type = res.headers.get('content-type') || '';
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 200) return null;
    const dest = `${destNoExt}.${ext}`;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    return dest;
  } catch {
    return null;
  }
}

/** Reads duration and whether the file has a real video track (cover art doesn't count). */
async function probe(ffmpeg, file) {
  const { stderr } = await run(ffmpeg, ['-hide_banner', '-i', file], 30000);
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const duration = m ? Math.round(+m[1] * 3600 + +m[2] * 60 + +m[3]) : null;
  const videoLines = stderr.split(/\r?\n/).filter((l) => /Stream #.*Video:/.test(l));
  const hasVideo = videoLines.some((l) => !/attached pic/.test(l));
  const hasCover = videoLines.some((l) => /attached pic/.test(l));
  const main = videoLines.find((l) => !/attached pic/.test(l)) || '';
  const res = /,\s*(\d{2,5})x(\d{2,5})/.exec(main);
  const fps = /([\d.]+)\s*fps/.exec(main);
  const audio = stderr.split(/\r?\n/).find((l) => /Stream #.*Audio:/.test(l)) || '';
  const codec = (l, kind) => ((new RegExp(kind + String.raw`:\s*([a-z0-9_]+)`, 'i').exec(l) || [])[1] || '').toLowerCase();
  const br = /bitrate:\s*(\d+)\s*kb\/s/.exec(stderr);
  return {
    duration, hasVideo, hasCover,
    width: res ? +res[1] : null,
    height: res ? +res[2] : null,
    fps: fps ? Math.round(+fps[1] * 100) / 100 : null,
    vcodec: hasVideo ? codec(main, 'Video') : '',
    acodec: codec(audio, 'Audio'),
    bitrate: br ? +br[1] : null,
  };
}

/** Grabs a frame (video) or the embedded cover (audio) as a small JPEG. */
async function extractThumb(ffmpeg, file, destNoExt, { duration, hasVideo, hasCover }) {
  if (!ffmpeg || (!hasVideo && !hasCover)) return null;
  const dest = `${destNoExt}.jpg`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  if (hasVideo && duration) args.push('-ss', String(Math.min(30, Math.max(1, duration * 0.1))));
  args.push('-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '3', dest);
  const r = await run(ffmpeg, args, 60000);
  return r.ok && fs.existsSync(dest) ? dest : null;
}

/** One small JPEG frame at `t` seconds, as a data URL (for the seek bar preview). */
function frameAt(ffmpeg, file, t, width = 320) {
  const args = ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, t || 0)), '-i', file, '-map', '0:v:0', '-frames:v', '1',
    '-vf', `scale=${width}:-2`, '-q:v', '5', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'];
  return new Promise((resolve) => {
    execFile(ffmpeg, args, { encoding: 'buffer', timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) =>
      resolve(!err && out && out.length ? `data:image/jpeg;base64,${out.toString('base64')}` : null)
    );
  });
}

/** Lists media files in a folder and one level of sub-folders. */
function listMediaFiles(dir) {
  const out = [];
  const walk = (d, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 1 && !e.name.startsWith('.')) walk(p, depth + 1);
      } else if (MEDIA_EXT.has(path.extname(e.name).slice(1).toLowerCase()) && !e.name.endsWith('.part')) {
        out.push(p);
      }
    }
  };
  walk(dir, 0);
  return out;
}

module.exports = { cacheRemoteThumb, probe, extractThumb, frameAt, listMediaFiles, VIDEO_EXT, AUDIO_EXT };
