'use strict';
/**
 * Compatibility playback. The built-in player handles MP4/WebM/MKV with H.264, VP9, AV1,
 * AAC, Opus, MP3 and FLAC directly. Anything else (AVI, WMV, AC-3/DTS audio, old codecs)
 * is converted on the fly by ffmpeg into a streamable MP4, so every file plays in Stashr.
 */
const { spawn } = require('child_process');

const SCHEME = 'stashr-stream';
const DIRECT_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav']);
const DIRECT_VIDEO = new Set(['', 'h264', 'vp8', 'vp9', 'av1', 'hevc']);
const DIRECT_AUDIO = new Set(['', 'aac', 'mp3', 'opus', 'vorbis', 'flac']);

/** Whether Chromium is expected to play the file without help. */
function canPlayDirect(ext, tech) {
  if (!DIRECT_EXT.has(String(ext || '').toLowerCase())) return false;
  if (!tech) return true;
  const v = String(tech.vcodec || '').toLowerCase();
  const a = String(tech.acodec || '').toLowerCase();
  return DIRECT_VIDEO.has(v) && (DIRECT_AUDIO.has(a) || a.startsWith('pcm_'));
}

const active = new Set();
function stopAll() {
  for (const p of active) {
    try {
      p.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
  active.clear();
}

/**
 * Builds the ffmpeg arguments for a stream that starts at `start` seconds.
 * Video is re-encoded only when it has to be (H.264 is copied as is).
 */
function streamArgs(file, { start = 0, audioOnly = false, vcodec = '', reencode = false }) {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (start > 0) args.push('-ss', start.toFixed(2));
  args.push('-i', file);
  if (audioOnly) {
    args.push('-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '256k', '-ac', '2');
  } else {
    args.push('-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn');
    if (vcodec === 'h264' && !reencode) args.push('-c:v', 'copy');
    else {
      args.push(
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-vf', "scale='min(1920,iw)':-2", '-g', '60'
      );
    }
    args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
  }
  args.push('-movflags', 'empty_moov+default_base_moof+frag_keyframe', '-frag_duration', '1000000', '-f', 'mp4', 'pipe:1');
  return args;
}

/**
 * Registers the stashr-stream:// protocol. URL shape: stashr-stream://media/<id>?t=<seconds>[&enc=1]
 * (enc=1 re-encodes video even when it could be copied, for streams the decoder rejected).
 * `lookup(id)` returns { filePath, type, tech } or null; `ffmpegPath()` returns the binary.
 */
function register(protocol, { lookup, ffmpegPath }) {
  protocol.handle(SCHEME, (req) => {
    const url = new URL(req.url);
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const item = lookup(id);
    const ffmpeg = ffmpegPath();
    if (!item || !ffmpeg) return new Response('Not found', { status: 404 });
    // One stream at a time: a new request (seek or next video) replaces the old one.
    stopAll();
    const start = Math.max(0, parseFloat(url.searchParams.get('t')) || 0);
    const audioOnly = item.type === 'audio';
    const proc = spawn(ffmpeg, streamArgs(item.filePath, { start, audioOnly, vcodec: item.tech?.vcodec || '', reencode: url.searchParams.get('enc') === '1' }), {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    active.add(proc);
    proc.on('exit', () => active.delete(proc));
    const body = new ReadableStream({
      start(ctrl) {
        proc.stdout.on('data', (chunk) => {
          try {
            ctrl.enqueue(new Uint8Array(chunk));
            if (ctrl.desiredSize <= 0) proc.stdout.pause();
          } catch {
            proc.kill('SIGKILL');
          }
        });
        proc.stdout.on('end', () => {
          try {
            ctrl.close();
          } catch {
            /* canceled */
          }
        });
        proc.on('error', (err) => {
          try {
            ctrl.error(err);
          } catch {
            /* canceled */
          }
        });
      },
      pull() {
        proc.stdout.resume();
      },
      cancel() {
        proc.kill('SIGKILL');
      },
    }, { highWaterMark: 8 * 1024 * 1024, size: (c) => c.byteLength });
    return new Response(body, {
      headers: { 'content-type': audioOnly ? 'audio/mp4' : 'video/mp4', 'cache-control': 'no-store' },
    });
  });
}

module.exports = { SCHEME, canPlayDirect, register, stopAll };
