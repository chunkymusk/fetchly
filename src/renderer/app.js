(() => {
  'use strict';

  const api = window.api;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  /* ================================================================
     Helpers
     ================================================================ */
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const icon = (name, cls = '') =>
    `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${window.ICONS[name] || ''}</svg>`;
  const hydrateIcons = (root = document) =>
    $$('[data-icon]', root).forEach((el) => {
      if (!el.querySelector('svg')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    });

  // Broken remote thumbnails fall back to the placeholder icon underneath
  document.addEventListener('error', (e) => e.target.tagName === 'IMG' && e.target.remove(), true);

  const isUrl = (s) => {
    try {
      const u = new URL(String(s).trim());
      return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.');
    } catch {
      return false;
    }
  };
  const cleanErr = (e) =>
    String((e && e.message) || e || 'Something went wrong')
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^Error:\s*/, '');

  function fmtBytes(n) {
    if (!n || n <= 0) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    const v = n / 1024 ** i;
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
  }
  function fmtDuration(sec) {
    if (!sec && sec !== 0) return '';
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function fmtEta(sec) {
    if (sec == null || !isFinite(sec)) return '';
    if (sec < 60) return `${Math.max(1, Math.round(sec))}s left`;
    if (sec < 3600) return `${Math.round(sec / 60)} min left`;
    return `${(sec / 3600).toFixed(1)} h left`;
  }
  function timeAgo(ts) {
    const d = (Date.now() - ts) / 1000;
    if (d < 60) return 'just now';
    if (d < 3600) return `${Math.floor(d / 60)} min ago`;
    if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
    if (d < 86400 * 7) return `${Math.floor(d / 86400)} d ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function siteName(extractor, url) {
    const map = { Youtube: 'YouTube', YoutubeTab: 'YouTube', Vimeo: 'Vimeo', TikTok: 'TikTok', Twitter: 'X', Soundcloud: 'SoundCloud', Twitch: 'Twitch', Instagram: 'Instagram', Reddit: 'Reddit', Facebook: 'Facebook', Dailymotion: 'Dailymotion', BiliBili: 'Bilibili' };
    if (extractor) {
      const key = Object.keys(map).find((k) => extractor.toLowerCase().startsWith(k.toLowerCase()));
      if (key) return map[key];
    }
    try {
      return new URL(url).hostname.replace(/^www\.|^m\./, '');
    } catch {
      return extractor || '';
    }
  }
  function thumbHtml(src, { duration, type, fallback = 'film' } = {}) {
    const img = src
      ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : '';
    return `<div class="thumb">${icon(fallback)}${img}${
      type ? `<span class="badge-type">${icon(type === 'audio' ? 'music' : 'film')}${type === 'audio' ? 'Audio' : 'Video'}</span>` : ''
    }${duration ? `<span class="badge-time">${fmtDuration(duration)}</span>` : ''}</div>`;
  }

  const QUALITY_LABELS = {
    best: 'Best available',
    2160: '2160p · 4K',
    1440: '1440p · 2K',
    1080: '1080p · Full HD',
    720: '720p · HD',
    480: '480p',
    360: '360p',
  };
  const AUDIO_FORMATS = [['mp3', 'MP3'], ['m4a', 'M4A'], ['opus', 'Opus'], ['flac', 'FLAC'], ['wav', 'WAV']];
  const CONTAINERS = [['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM']];

  /* ================================================================
     State
     ================================================================ */
  const state = {
    settings: null,
    appInfo: null,
    view: 'download',
    info: null,
    fetching: false,
    pick: null,
    selected: new Set(),
    jobs: new Map(),
    library: [],
    lib: { q: '', filter: 'all', sort: 'newest' },
    engine: null,
    engineProgress: null,
    lastClip: '',
  };

  /* ================================================================
     Toasts & menus
     ================================================================ */
  function toast(message, type = 'info', ms = 3600, action = null) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const ic = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
    el.innerHTML = `${icon(ic)}<span>${esc(message)}</span>`;
    if (action) {
      const b = document.createElement('button');
      b.className = 'toast-action';
      b.textContent = action.label;
      b.addEventListener('click', () => action.action());
      el.appendChild(b);
    }
    $('#toasts').appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 220);
    }, ms);
  }

  function openMenu(anchor, items) {
    const menu = $('#menu');
    menu.innerHTML = items
      .map((it, i) =>
        it === '-' ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${icon(it.icon)}<span>${esc(it.label)}</span></button>`
      )
      .join('');
    menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = r.right - mw;
    let top = r.bottom + 6;
    if (left < 8) left = 8;
    if (top + mh > window.innerHeight - 8) top = r.top - mh - 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.onclick = (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      closeMenu();
      items[Number(b.dataset.i)].action();
    };
  }
  function closeMenu() {
    $('#menu').hidden = true;
  }
  document.addEventListener('mousedown', (e) => {
    if (!$('#menu').hidden && !e.target.closest('#menu')) closeMenu();
  });
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);

  /* ================================================================
     Appearance
     ================================================================ */
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function contrastText(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#ffffff';
    const n = parseInt(m[1], 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return L > 0.45 ? '#111216' : '#ffffff';
  }

  function applyAppearance() {
    const s = state.settings;
    const root = document.documentElement;
    const theme = s.theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : s.theme;
    root.dataset.theme = theme;
    root.dataset.density = s.density;
    root.style.setProperty('--accent', s.accent);
    root.style.setProperty('--accent-fg', contrastText(s.accent));
    const cs = getComputedStyle(root);
    api.setTitleBarOverlay({ color: cs.getPropertyValue('--bg').trim(), symbolColor: cs.getPropertyValue('--text-2').trim() }).catch(() => {});
  }
  darkQuery.addEventListener('change', () => state.settings && applyAppearance());

  /** Saves settings. The app checks every value; a refused one is explained and the old value kept (returns null). */
  async function saveSetting(patch) {
    try {
      state.settings = await api.setSettings(patch);
    } catch (err) {
      toast(cleanErr(err), 'error', 5000);
      try {
        state.settings = await api.getSettings();
      } catch {
        /* keep what we have */
      }
      applyAppearance();
      return null;
    }
    applyAppearance();
    return state.settings;
  }

  /* ================================================================
     Navigation
     ================================================================ */
  const VIEW_TITLES = { download: 'Download', library: 'Library', settings: 'Settings' };
  function setView(view) {
    if (!VIEW_TITLES[view]) return;
    state.view = view;
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
    $('#topbar-title').textContent = VIEW_TITLES[view];
    closeMenu();
    if (view === 'library') loadLibrary();
    if (view === 'settings') renderSettings();
    if (view === 'download') checkClipboard();
  }
  $$('.nav-item').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  /* ================================================================
     Engine status
     ================================================================ */
  async function refreshEngine() {
    try {
      state.engine = await api.engineStatus();
    } catch {
      state.engine = null;
    }
    renderEnginePill();
    if (state.view === 'settings') renderSettings();
  }

  function renderEnginePill() {
    const pill = $('#engine-pill');
    const text = $('.engine-text', pill);
    pill.classList.remove('ok', 'busy', 'bad');
    const p = state.engineProgress;
    if (p && p.state === 'downloading') {
      pill.classList.add('busy');
      const pct = p.total ? ` ${Math.round((p.received / p.total) * 100)}%` : '';
      text.textContent = `${state.engine && state.engine.installed ? 'Updating' : 'Installing'} engine…${pct}`;
    } else if (state.engine && state.engine.installed) {
      pill.classList.add('ok');
      text.textContent = state.engine.version ? `Engine ready · ${state.engine.version}` : 'Engine ready';
    } else {
      pill.classList.add('bad');
      text.textContent = 'Engine not installed';
    }
  }
  $('#engine-pill').addEventListener('click', () => {
    setView('settings');
    setTimeout(() => $('#settings-engine') && $('#settings-engine').scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  });

  /* Update notice (the app only tells you; installing is a download from the releases page) */
  function updateNote() {
    const u = state.update;
    return u
      ? `Stashr ${esc(u.latest)} is available. <a href="#" id="open-release">See what’s new</a>`
      : 'Stashr checks GitHub for new versions once a day. Mac builds aren’t updated automatically: download the new version and drag it over the old one.';
  }
  function announceUpdate(info) {
    state.update = info;
    toast(`Stashr ${info.latest} is available`, 'info', 12000, { label: 'Download', action: () => api.openExternal(info.url) });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('#open-release');
    if (!a) return;
    e.preventDefault();
    if (state.update) api.openExternal(state.update.url);
  });
  api.on('app:update', (info) => info && info.available && announceUpdate(info));

  api.on('engine:progress', async (p) => {
    state.engineProgress = p;
    if (p.state === 'done') {
      state.engineProgress = null;
      state.engine = p.status;
      if (!p.silent) toast(`Download engine ready (${p.status.version || 'latest'})`, 'success');
    } else if (p.state === 'error') {
      state.engineProgress = null;
      if (!p.silent) toast(`Engine setup failed: ${p.message}`, 'error', 6000);
    }
    renderEnginePill();
    if (state.view === 'settings') renderEngineSection();
  });

  /* ================================================================
     Download view — URL input & preview
     ================================================================ */
  const urlInput = $('#url-input');
  const fetchBtn = $('#fetch-btn');

  $('#url-form').addEventListener('submit', (e) => {
    e.preventDefault();
    fetchInfo(urlInput.value);
  });

  $('#paste-btn').addEventListener('click', async () => {
    const text = await api.readClipboard();
    if (!text) return toast('Your clipboard is empty', 'info');
    urlInput.value = text;
    if (isUrl(text)) fetchInfo(text);
    else toast('The clipboard doesn’t contain a link', 'error');
  });

  async function fetchInfo(raw) {
    const url = String(raw || '').trim();
    if (!url) return urlInput.focus();
    if (!isUrl(url)) return toast('That doesn’t look like a valid link', 'error');
    hideClip();
    state.fetching = true;
    state.info = null;
    fetchBtn.disabled = true;
    fetchBtn.classList.add('loading');
    renderPreview();
    try {
      const info = await api.fetchInfo(url);
      state.info = info;
      const s = state.settings;
      const qualities = info.type === 'video' ? info.qualities : [2160, 1440, 1080, 720, 480, 360];
      let quality = s.videoQuality;
      if (quality !== 'best' && !qualities.includes(Number(quality))) {
        const lower = qualities.filter((q) => q <= Number(quality));
        quality = lower.length ? String(lower[0]) : 'best';
      }
      state.pick = {
        mode: info.type === 'video' && !info.hasVideo ? 'audio' : s.mode,
        quality,
        container: s.videoContainer,
        audioFormat: s.audioFormat,
      };
      if (info.type === 'playlist') state.selected = new Set(info.entries.map((_, i) => i));
    } catch (err) {
      toast(cleanErr(err), 'error', 6000);
    } finally {
      state.fetching = false;
      fetchBtn.disabled = false;
      fetchBtn.classList.remove('loading');
      renderPreview();
    }
  }

  function optionsHtml() {
    const p = state.pick;
    const info = state.info;
    const qualities = info.type === 'video' ? info.qualities : [2160, 1440, 1080, 720, 480, 360];
    // Sizes come from the same format rules the download uses; "~" marks the ones that are worked out
    // (converted audio, or sites that don't publish exact sizes).
    const sizeText = (s) => (s && s.bytes ? ` — ${s.exact ? '' : '~'}${fmtBytes(s.bytes)}` : '');
    const videoSizes = (info.sizes && info.sizes[p.container === 'mp4' ? 'mp4' : 'other']) || {};
    const audioSizes = (info.sizes && info.sizes.audio) || {};
    const sizeFor = (key) => sizeText(videoSizes[key]);
    const canVideo = info.type === 'playlist' || info.hasVideo;
    return `
      <div class="field">
        <label>Format</label>
        <div class="segmented" data-pick="mode">
          <button type="button" data-value="video" class="${p.mode === 'video' ? 'active' : ''}" ${canVideo ? '' : 'disabled'}>${icon('film')}Video</button>
          <button type="button" data-value="audio" class="${p.mode === 'audio' ? 'active' : ''}">${icon('music')}Audio</button>
        </div>
      </div>
      ${
        p.mode === 'video'
          ? `<div class="field"><label>Quality</label><div class="select-wrap"><select data-pick="quality">
              ${['best', ...qualities.map(String)]
                .map((q) => `<option value="${q}" ${q === p.quality ? 'selected' : ''}>${QUALITY_LABELS[q] || `${q}p`}${sizeFor(q)}</option>`)
                .join('')}
            </select></div></div>
            <div class="field"><label>Container</label><div class="select-wrap"><select data-pick="container">
              ${CONTAINERS.map(([v, l]) => `<option value="${v}" ${v === p.container ? 'selected' : ''}>${l}</option>`).join('')}
            </select></div></div>`
          : `<div class="field"><label>Audio format</label><div class="select-wrap"><select data-pick="audioFormat">
              ${AUDIO_FORMATS.map(([v, l]) => `<option value="${v}" ${v === p.audioFormat ? 'selected' : ''}>${l}${sizeText(audioSizes[v])}</option>`).join('')}
            </select></div></div>`
      }
      <div class="spacer"></div>`;
  }

  function renderPreview() {
    const root = $('#preview');
    if (state.fetching) {
      root.innerHTML = `
        <div class="preview preview-skeleton">
          <div class="preview-main">
            <div class="thumb"></div>
            <div class="preview-body" style="gap:10px">
              <div class="sk" style="width:85%;height:18px"></div>
              <div class="sk" style="width:55%;height:18px"></div>
              <div class="sk" style="width:35%;margin-top:6px"></div>
              <div style="flex:1"></div>
              <div style="display:flex;gap:10px"><div class="sk" style="width:150px;height:36px"></div><div class="sk" style="width:150px;height:36px"></div></div>
            </div>
          </div>
        </div>`;
      return;
    }
    const info = state.info;
    if (!info) {
      root.innerHTML = '';
      return;
    }

    const site = siteName(info.extractor, info.url);
    if (info.type === 'video') {
      root.innerHTML = `
        <div class="preview">
          <div class="preview-main">
            ${thumbHtml(info.thumbnail, { duration: info.duration })}
            <div class="preview-body">
              <div class="preview-title" title="${esc(info.title)}">${esc(info.title)}</div>
              <div class="meta">
                ${site ? `<span class="site-tag">${esc(site)}</span>` : ''}
                ${info.uploader ? `<span>${esc(info.uploader)}</span>` : ''}
                ${info.maxHeight ? `<span class="sep"></span><span>Up to ${info.maxHeight}p</span>` : ''}
              </div>
              <div class="options">${optionsHtml()}
                <button class="icon-btn" id="preview-close" title="Clear">${icon('x')}</button>
                <button class="btn btn-primary btn-lg" id="download-btn">${icon('download')}Download</button>
              </div>
            </div>
          </div>
          ${info.isLive ? `<div class="notice">${icon('alert')}This is a live stream — it will record until the stream ends or you cancel.</div>` : ''}
        </div>`;
    } else {
      const n = state.selected.size;
      root.innerHTML = `
        <div class="preview">
          <div class="preview-main">
            ${thumbHtml(info.thumbnail, { fallback: 'listMusic' })}
            <div class="preview-body">
              <div class="preview-title">${esc(info.title)}</div>
              <div class="meta">
                ${site ? `<span class="site-tag">${esc(site)}</span>` : ''}
                ${info.uploader ? `<span>${esc(info.uploader)}</span><span class="sep"></span>` : ''}
                <span>${info.entries.length} items</span>
              </div>
              <div class="options">${optionsHtml()}
                <button class="icon-btn" id="preview-close" title="Clear">${icon('x')}</button>
                <button class="btn btn-primary btn-lg" id="download-btn" ${n ? '' : 'disabled'}>${icon('download')}Download ${n}</button>
              </div>
            </div>
          </div>
          <div class="pl-head">
            <label><input type="checkbox" class="checkbox" id="pl-all" ${n === info.entries.length ? 'checked' : ''}> Select all</label>
            <span>${n} of ${info.entries.length} selected</span>
          </div>
          <div class="pl-list">
            ${info.entries
              .map(
                (e, i) => `
              <label class="pl-item">
                <input type="checkbox" class="checkbox" data-idx="${i}" ${state.selected.has(i) ? 'checked' : ''}>
                <span class="pl-idx">${i + 1}</span>
                <span class="pl-thumb">${e.thumbnail ? `<img src="${esc(e.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>
                <span class="pl-title" title="${esc(e.title)}">${esc(e.title)}</span>
                <span class="pl-dur">${fmtDuration(e.duration)}</span>
              </label>`
              )
              .join('')}
          </div>
        </div>`;
    }
    bindPreview(root);
  }

  function bindPreview(root) {
    $$('[data-pick="mode"] button', root).forEach((b) =>
      b.addEventListener('click', () => {
        state.pick.mode = b.dataset.value;
        renderPreview();
      })
    );
    $$('select[data-pick]', root).forEach((sel) =>
      sel.addEventListener('change', () => {
        state.pick[sel.dataset.pick] = sel.value;
        // The sizes shown depend on the container (MP4 uses AAC audio, MKV/WebM use Opus)
        if (sel.dataset.pick === 'container') renderPreview();
      })
    );
    $('#preview-close', root).addEventListener('click', () => {
      state.info = null;
      renderPreview();
      urlInput.focus();
    });
    $('#download-btn', root).addEventListener('click', startDownload);

    const all = $('#pl-all', root);
    if (all) {
      all.addEventListener('change', () => {
        state.selected = all.checked ? new Set(state.info.entries.map((_, i) => i)) : new Set();
        renderPreview();
      });
      $$('input[data-idx]', root).forEach((cb) =>
        cb.addEventListener('change', () => {
          const i = Number(cb.dataset.idx);
          if (cb.checked) state.selected.add(i);
          else state.selected.delete(i);
          const n = state.selected.size;
          $('#download-btn', root).innerHTML = `${icon('download')}Download ${n}`;
          $('#download-btn', root).disabled = !n;
          all.checked = n === state.info.entries.length;
          $('.pl-head span', root).textContent = `${n} of ${state.info.entries.length} selected`;
        })
      );
    }
  }

  async function startDownload() {
    const info = state.info;
    if (!info) return;
    const items =
      info.type === 'video'
        ? [{ url: info.url, title: info.title, thumbnail: info.thumbnail, uploader: info.uploader, duration: info.duration, extractor: info.extractor }]
        : info.entries.filter((_, i) => state.selected.has(i));
    if (!items.length) return;
    try {
      await api.addDownloads(items, state.pick);
      toast(items.length > 1 ? `Added ${items.length} items to downloads` : 'Download started', 'success', 2200);
      state.info = null;
      urlInput.value = '';
      renderPreview();
      urlInput.focus();
    } catch (err) {
      toast(cleanErr(err), 'error');
    }
  }

  /* ---------------- Clipboard detection ---------------- */
  async function checkClipboard() {
    if (!state.settings || !state.settings.clipboardWatch || state.view !== 'download') return;
    let text = '';
    try {
      text = await api.readClipboard();
    } catch {
      return;
    }
    if (!isUrl(text) || text === state.lastClip || text === urlInput.value.trim() || state.fetching) return;
    state.lastClip = text;
    $('#clip-url').textContent = text;
    $('#clip-chip').hidden = false;
  }
  function hideClip() {
    $('#clip-chip').hidden = true;
  }
  $('#clip-use').addEventListener('click', () => {
    urlInput.value = state.lastClip;
    fetchInfo(state.lastClip);
  });
  $('#clip-dismiss').addEventListener('click', hideClip);
  window.addEventListener('focus', checkClipboard);

  /* ---------------- Drag & drop links ---------------- */
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    $('#drop-overlay').hidden = false;
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('#drop-overlay').hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop-overlay').hidden = true;
    const text = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '').split(/\r?\n/)[0].trim();
    if (isUrl(text)) {
      setView('download');
      urlInput.value = text;
      fetchInfo(text);
    } else {
      toast('Drop a link from your browser’s address bar', 'info');
    }
  });

  /* ================================================================
     Download queue
     ================================================================ */
  const STATUS = {
    queued: ['Queued', 'inbox'],
    starting: ['Starting', 'refresh'],
    downloading: ['Downloading', 'download'],
    processing: ['Processing', 'wand'],
    done: ['Completed', 'check'],
    error: ['Failed', 'alert'],
    canceled: ['Canceled', 'x'],
  };

  function jobMeta(job) {
    const [label, ic] = STATUS[job.status] || ['', 'info'];
    const fmt = job.mode === 'audio' ? (job.audioFormat || '').toUpperCase() : `${job.quality === 'best' ? 'Best' : `${job.quality}p`} ${(job.container || '').toUpperCase()}`;
    const parts = [`<span class="status">${icon(ic, job.status === 'starting' ? 'spin' : '')}${label}${
      job.status === 'downloading' ? ` ${Math.round(job.progress * 100)}%` : ''
    }</span>`];
    if (job.status === 'downloading') {
      if (job.total) parts.push(`<span>${fmtBytes(job.downloaded || 0)} of ${fmtBytes(job.total)}</span>`);
      if (job.speed) parts.push(`<span>${fmtBytes(job.speed)}/s</span>`);
      if (job.eta != null) parts.push(`<span>${fmtEta(job.eta)}</span>`);
    } else if (job.status === 'done') {
      if (job.total) parts.push(`<span>${fmtBytes(job.total)}</span>`);
    }
    parts.push(`<span>${esc(fmt)}</span>`);
    return parts.join('<span class="sep"></span>');
  }

  function jobActions(job) {
    const b = (act, ic, title, cls = '') => `<button class="icon-btn ${cls}" data-act="${act}" title="${title}">${icon(ic)}</button>`;
    switch (job.status) {
      case 'queued':
      case 'starting':
      case 'downloading':
      case 'processing':
        return b('cancel', 'x', 'Cancel', 'danger');
      case 'done':
        return b('open', 'play', 'Play') + b('reveal', 'folder', 'Show in folder') + b('remove', 'x', 'Remove from list');
      default:
        return b('retry', 'refresh', 'Retry') + b('remove', 'x', 'Remove from list');
    }
  }

  function renderJob(job) {
    state.jobs.set(job.id, job);
    const list = $('#queue-list');
    let el = list.querySelector(`[data-id="${CSS.escape(job.id)}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = 'job';
      el.dataset.id = job.id;
      el.innerHTML = `
        ${thumbHtml(job.thumbnail, { fallback: job.mode === 'audio' ? 'music' : 'film' })}
        <div class="job-body">
          <div class="job-title"></div>
          <div class="job-meta"></div>
          <div class="job-note" hidden></div>
          <div class="job-error" hidden><span class="job-error-text"></span><span class="job-error-actions"></span></div>
          <div class="progress"><div></div></div>
        </div>
        <div class="job-actions"></div>`;
      el.querySelector('.job-error-actions').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (btn) onJobAction(job.id, btn.dataset.act);
      });
      el.querySelector('.job-actions').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (btn) onJobAction(job.id, btn.dataset.act);
      });
      el.querySelector('.thumb').addEventListener('click', () => {
        if (state.jobs.get(job.id)?.status === 'done') playDownload(job.id);
      });
      list.prepend(el);
    }
    const prevStatus = el.dataset.status;
    el.dataset.status = job.status;
    const title = $('.job-title', el);
    title.textContent = job.title;
    title.title = job.title;
    $('.job-meta', el).innerHTML = jobMeta(job);
    const err = $('.job-error', el);
    err.hidden = job.status !== 'error';
    $('.job-error-text', el).textContent = job.error || '';
    err.title = job.details || job.error || '';
    if (job.status === 'error' && prevStatus !== 'error') {
      $('.job-error-actions', el).innerHTML =
        (job.fix === 'folder' ? '<button class="link-btn" data-act="folder">Choose folder</button>' : '') +
        (job.details ? '<button class="link-btn" data-act="copy">Copy details</button>' : '');
    }
    const note = $('.job-note', el);
    note.hidden = !job.note || job.status === 'error';
    note.textContent = job.note || '';
    $('.progress > div', el).style.width = `${Math.round((job.progress || 0) * 100)}%`;
    if (prevStatus !== job.status) $('.job-actions', el).innerHTML = jobActions(job);
    el.classList.toggle('is-done', job.status === 'done');
    updateQueueChrome();
  }

  // Finished downloads play in Stashr's own player (the library entry shares the job's id).
  async function playDownload(id) {
    let item = state.library.find((i) => i.id === id);
    if (!item) {
      state.library = await api.listLibrary();
      item = state.library.find((i) => i.id === id);
    }
    if (item && !item.missing) openPlayer(item);
    else toast('That file is no longer in your library', 'error');
  }
  api.on('app:play', (id) => playDownload(id));

  async function onJobAction(id, act) {
    try {
      if (act === 'cancel') await api.cancelDownload(id);
      else if (act === 'retry') await api.retryDownload(id);
      else if (act === 'remove') await api.removeDownload(id);
      else if (act === 'open') await playDownload(id);
      else if (act === 'reveal') await api.revealDownload(id);
      else if (act === 'copy') {
        const j = state.jobs.get(id);
        await navigator.clipboard.writeText(`${j?.error || ''}\n\n${j?.details || ''}\n\nLink: ${j?.url || ''}`);
        toast('Error details copied', 'success', 1800);
      } else if (act === 'folder') {
        const dir = await api.chooseFolder(state.settings.downloadDir);
        if (dir) {
          await saveSetting({ downloadDir: dir });
          await api.retryDownload(id);
        }
      }
    } catch (err) {
      toast(cleanErr(err), 'error');
    }
  }

  function updateQueueChrome() {
    const jobs = [...state.jobs.values()];
    const active = jobs.filter((j) => ['queued', 'starting', 'downloading', 'processing'].includes(j.status)).length;
    const finished = jobs.length - active;
    $('#queue-empty').hidden = jobs.length > 0;
    $('#clear-finished-btn').hidden = finished === 0;
    $('#queue-count').textContent = jobs.length ? (active ? `${active} active` : `${jobs.length}`) : '';
    const badge = $('#badge-active');
    badge.hidden = active === 0;
    badge.textContent = active;
  }

  api.on('downloads:update', (job) => {
    const prev = state.jobs.get(job.id);
    renderJob(job);
    if (job.status === 'done' && prev && prev.status !== 'done') {
      toast(`Saved “${job.title}”`, 'success');
    } else if (job.status === 'error' && prev && prev.status !== 'error') {
      toast(`Failed: ${job.error}`, 'error', 6000);
    }
  });
  api.on('downloads:removed', (id) => {
    state.jobs.delete(id);
    const el = $(`#queue-list [data-id="${CSS.escape(id)}"]`);
    if (el) el.remove();
    updateQueueChrome();
  });
  $('#clear-finished-btn').addEventListener('click', () => api.clearFinished());
  $('#open-folder-btn').addEventListener('click', () => api.openFolder());

  /* ================================================================
     Library
     ================================================================ */
  async function loadLibrary() {
    try {
      state.library = await api.listLibrary();
    } catch (err) {
      state.library = [];
      toast(cleanErr(err), 'error');
    }
    $('#badge-library').textContent = state.library.length || '';
    if (state.view === 'library') renderLibrary();
  }
  api.on('library:changed', loadLibrary);

  function filteredLibrary() {
    const { q, filter, sort } = state.lib;
    const needle = q.trim().toLowerCase();
    let items = state.library.filter((i) =>
      filter === 'all' ? true : filter === 'favorites' ? i.favorite : i.type === filter
    );
    if (needle) {
      items = items.filter((i) =>
        [i.title, i.uploader, siteName(i.extractor, i.url), i.ext].some((v) => String(v || '').toLowerCase().includes(needle))
      );
    }
    const by = {
      newest: (a, b) => b.addedAt - a.addedAt,
      oldest: (a, b) => a.addedAt - b.addedAt,
      title: (a, b) => a.title.localeCompare(b.title),
      size: (a, b) => (b.size || 0) - (a.size || 0),
      duration: (a, b) => (b.duration || 0) - (a.duration || 0),
      channel: (a, b) => (a.uploader || '~').localeCompare(b.uploader || '~') || a.title.localeCompare(b.title),
      recent: (a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) || b.addedAt - a.addedAt,
    }[sort] || ((a, b) => b.addedAt - a.addedAt);
    return items.sort(by);
  }

  function resBadge(i) {
    const h = i.tech?.height || (i.type === 'video' && /^d+$/.test(String(i.quality)) ? Number(i.quality) : 0);
    if (!h || i.type === 'audio') return '';
    const label = h >= 2000 ? '4K' : h >= 1400 ? '1440p' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : '';
    return label ? `<span class="badge-res">${label}</span>` : '';
  }
  const isNew = (i) => !i.lastPlayedAt && !i.watched && !i.position && Date.now() - i.addedAt < 3 * 86400000;

  function continueRow() {
    const { q, filter } = state.lib;
    if (q.trim() || (filter !== 'all' && filter !== 'video')) return '';
    const items = state.library
      .filter((i) => !i.missing && !i.watched && i.position > 5 && i.duration && i.position < i.duration - 10 && (filter === 'all' || i.type === filter))
      .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
      .slice(0, 8);
    if (!items.length) return '';
    return `<section class="continue"><div class="continue-head"><h2>Continue watching</h2><span>${items.length} in progress</span></div>
      <div class="continue-row">${items
        .map((i) => {
          const pct = Math.min(100, Math.round((i.position / i.duration) * 100));
          const left = Math.max(0, i.duration - i.position);
          return `<button class="cw" data-id="${esc(i.id)}" data-play title="${esc(i.title)}">${icon(i.type === 'audio' ? 'music' : 'film')}${
            i.thumbUrl ? `<img src="${esc(i.thumbUrl)}" alt="" loading="lazy">` : ''
          }<div class="cw-body"><span class="cw-play">${icon('play')}</span><div class="cw-text"><div class="cw-title">${esc(i.title)}</div><div class="cw-sub">${fmtDuration(left)} left${
            i.uploader ? ` · ${esc(i.uploader)}` : ''
          }</div></div></div><div class="cw-bar"><div style="width:${pct}%"></div></div></button>`;
        })
        .join('')}</div></section>`;
  }

  function watchOverlay(i) {
    if (isNew(i)) return '<span class="badge-new">NEW</span>';
    if (i.watched) return `<span class="badge-watched">${icon('check')}Watched</span>`;
    if (i.position > 5 && i.duration) {
      return `<div class="watch-bar"><div style="width:${Math.min(100, Math.round((i.position / i.duration) * 100))}%"></div></div>`;
    }
    return '';
  }

  function renderLibrary() {
    const all = state.library;
    const items = filteredLibrary();
    state.visible = items;
    const totalSize = all.reduce((s, i) => s + (i.missing ? 0 : i.size || 0), 0);
    const missing = all.filter((i) => i.missing).length;
    const favs = all.filter((i) => i.favorite).length;
    $('#library-stats').innerHTML = all.length
      ? `${all.length} item${all.length === 1 ? '' : 's'} · ${fmtBytes(totalSize) || '0 B'}${favs ? ` · ${favs} favorite${favs === 1 ? '' : 's'}` : ''}${
          missing ? ` · <a href="#" id="clean-missing" style="color:var(--warning)">${missing} missing — clean up</a>` : ''
        }`
      : 'Everything you’ve downloaded, playable offline.';
    const cm = $('#clean-missing');
    if (cm)
      cm.addEventListener('click', async (e) => {
        e.preventDefault();
        await api.removeMissing();
        toast('Removed missing files from the library', 'success');
      });

    const s = state.settings;
    $$('#lib-view button').forEach((b) => b.classList.toggle('active', b.dataset.value === s.libraryView));
    $$('#lib-size button').forEach((b) => b.classList.toggle('active', b.dataset.value === s.cardSize));
    $('#lib-size').hidden = s.libraryView !== 'grid';
    $$('#lib-filter button').forEach((b) => b.classList.toggle('active', b.dataset.value === state.lib.filter));

    const root = $('#library-items');
    const empty = $('#library-empty');
    if (!items.length) {
      root.innerHTML = '';
      empty.hidden = false;
      const fav = state.lib.filter === 'favorites';
      $('#library-empty-title').textContent = all.length ? (fav ? 'No favorites yet' : 'No matches') : 'Your library is empty';
      $('#library-empty-text').textContent = all.length
        ? fav ? 'Tap the star on any video to keep it here.' : 'Try a different search or filter.'
        : 'Finished downloads show up here. Already have videos in your folder? Use Scan folder.';
      return;
    }
    empty.hidden = true;

    const thumbOpts = (i) => ({ fallback: i.type === 'audio' ? 'music' : 'film' });
    if (s.libraryView === 'list') {
      root.innerHTML = `${continueRow()}<div class="lib-list">${items
        .map(
          (i) => `
        <div class="row ${i.missing ? 'missing' : ''}" data-id="${esc(i.id)}">
          <div style="position:relative" data-play>${thumbHtml(i.thumbUrl, thumbOpts(i))}</div>
          <div style="min-width:0">
            <div class="row-title" title="${esc(i.title)}">${i.favorite ? `<span class="fav-mark">${icon('star')}</span>` : ''}${esc(i.title)}</div>
            <div class="row-sub">${i.missing ? '<span class="missing-tag">File missing</span> · ' : ''}${esc(
              [i.uploader, siteName(i.extractor, i.url), i.watched ? 'Watched' : ''].filter(Boolean).join(' · ')
            )}</div>
          </div>
          <div class="row-cell ext">${esc(i.ext)}</div>
          <div class="row-cell hide-sm">${fmtDuration(i.duration)}</div>
          <div class="row-cell hide-sm">${fmtBytes(i.size)}</div>
          <button class="icon-btn" data-more title="More">${icon('more')}</button>
        </div>`
        )
        .join('')}</div>`;
    } else {
      root.innerHTML = `${continueRow()}<div class="lib-grid size-${esc(s.cardSize)}">${items
        .map(
          (i) => `
        <div class="card ${i.missing ? 'missing' : ''}" data-id="${esc(i.id)}">
          <div style="position:relative">
            ${thumbHtml(i.thumbUrl, { ...thumbOpts(i), duration: i.duration, type: i.type === 'audio' ? 'audio' : '' })}
            ${watchOverlay(i)}
            ${resBadge(i)}
            ${i.missing ? '' : `<button class="play" data-play title="Play"><span>${icon('play')}</span></button>`}
            <button class="fav ${i.favorite ? 'on' : ''}" data-fav title="${i.favorite ? 'Remove from favorites' : 'Add to favorites'}">${icon('star')}</button>
          </div>
          <div class="card-body">
            <div class="card-text">
              <div class="card-title" title="${esc(i.title)}">${esc(i.title)}</div>
              <div class="card-sub">${
                i.missing ? '<span class="missing-tag">File missing</span>' : esc([i.uploader || siteName(i.extractor, i.url), fmtBytes(i.size), timeAgo(i.addedAt)].filter(Boolean).join(' · '))
              }</div>
            </div>
            <button class="icon-btn sm" data-more title="More">${icon('more')}</button>
          </div>
        </div>`
        )
        .join('')}</div>`;
    }
  }

  function findItem(el) {
    const host = el.closest('[data-id]');
    return host && state.library.find((i) => i.id === host.dataset.id);
  }

  async function toggleFavorite(item) {
    item.favorite = !item.favorite;
    await api.updateItem(item.id, { favorite: item.favorite });
    if (player.item && player.item.id === item.id) $('#player-fav').classList.toggle('on', item.favorite);
  }

  function playItem(item) {
    if (!item || item.missing) return;
    openPlayer(item);
  }

  $('#library-items').addEventListener('click', (e) => {
    const item = findItem(e.target);
    if (!item) return;
    if (e.target.closest('[data-fav]')) return toggleFavorite(item);
    if (e.target.closest('[data-play]')) return playItem(item);
    const more = e.target.closest('[data-more]');
    if (more) libraryMenu(more, item);
  });
  $('#library-items').addEventListener('dblclick', (e) => {
    const item = findItem(e.target);
    if (item && !e.target.closest('button')) playItem(item);
  });
  $('#library-items').addEventListener('contextmenu', (e) => {
    const item = findItem(e.target);
    if (!item) return;
    e.preventDefault();
    const anchor = { getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX + 210, top: e.clientY, bottom: e.clientY }) };
    libraryMenu(anchor, item);
  });

  function libraryMenu(anchor, item) {
    const items = [];
    if (!item.missing) {
      items.push({ label: 'Play', icon: 'play', action: () => openPlayer(item) });
      items.push({ label: 'Details', icon: 'info', action: () => openPlayer(item, { details: true }) });
      items.push({ label: 'Show in folder', icon: 'folder', action: () => api.revealItem(item.id) });
      items.push('-');
    }
    items.push({ label: item.favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', action: () => toggleFavorite(item) });
    items.push({
      label: item.watched ? 'Mark as unwatched' : 'Mark as watched',
      icon: item.watched ? 'eyeOff' : 'eye',
      action: () => api.updateItem(item.id, { watched: !item.watched, position: 0 }),
    });
    items.push({
      label: 'Rename',
      icon: 'edit',
      action: async () => {
        const title = await askText('Rename', item.title);
        if (title && title !== item.title) await api.updateItem(item.id, { title });
      },
    });
    if (item.url) {
      items.push('-');
      items.push({
        label: 'Copy link',
        icon: 'copy',
        action: async () => {
          await navigator.clipboard.writeText(item.url);
          state.lastClip = item.url;
          toast('Link copied', 'success', 1800);
        },
      });
      items.push({ label: 'Open original page', icon: 'globe', action: () => api.openExternal(item.url) });
      items.push({
        label: 'Download again',
        icon: 'refresh',
        action: () => {
          setView('download');
          urlInput.value = item.url;
          fetchInfo(item.url);
        },
      });
    }
    items.push('-');
    items.push({
      label: 'Remove from library',
      icon: 'x',
      action: async () => {
        await api.removeItem(item.id);
        toast('Removed from library (file kept)', 'info', 2200);
      },
    });
    if (!item.missing)
      items.push({
        label: 'Move file to trash',
        icon: 'trash',
        danger: true,
        action: async () => {
          try {
            await api.trashItem(item.id);
            toast('File moved to the Recycle Bin', 'success', 2400);
          } catch (err) {
            toast(cleanErr(err), 'error');
          }
        },
      });
    openMenu(anchor, items);
  }

  let searchTimer;
  $('#lib-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.lib.q = e.target.value;
      renderLibrary();
    }, 120);
  });
  $('#lib-filter').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.lib.filter = b.dataset.value;
    renderLibrary();
  });
  $('#lib-sort').addEventListener('change', (e) => {
    state.lib.sort = e.target.value;
    renderLibrary();
  });
  $('#lib-view').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    await saveSetting({ libraryView: b.dataset.value });
    renderLibrary();
  });
  $('#lib-size').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    await saveSetting({ cardSize: b.dataset.value });
    renderLibrary();
  });
  $('#lib-open-folder').addEventListener('click', () => api.openFolder());

  const scanBtn = $('#lib-scan');
  scanBtn.addEventListener('click', async () => {
    scanBtn.disabled = true;
    $('.lbl', scanBtn).textContent = 'Scanning…';
    try {
      const added = await api.scanFolder();
      toast(added ? `Added ${added} file${added === 1 ? '' : 's'} from your folder` : 'No new files found in your folder', added ? 'success' : 'info');
    } catch (err) {
      toast(cleanErr(err), 'error');
    } finally {
      scanBtn.disabled = false;
      $('.lbl', scanBtn).textContent = 'Scan folder';
    }
  });
  api.on('library:scan', ({ done, total }) => {
    $('.lbl', scanBtn).textContent = `Scanning ${done + 1}/${total}…`;
  });

  /* ---------------- Confirm dialog ---------------- */
  function confirmDialog({ title, text, checkbox = '', ok = 'OK', danger = false }) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'dialog-backdrop';
      wrap.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">
        <h3>${esc(title)}</h3><p class="dialog-text">${esc(text)}</p>
        ${checkbox ? `<label class="dialog-check"><input type="checkbox"> ${esc(checkbox)}</label>` : ''}
        <div class="dialog-actions"><button class="btn btn-ghost" data-r="0">Cancel</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${esc(ok)}</button></div></div>`;
      document.body.appendChild(wrap);
      const done = (yes) => {
        const cb = $('input[type=checkbox]', wrap);
        wrap.remove();
        document.removeEventListener('keydown', onKey, true);
        resolve(yes ? { checked: !!(cb && cb.checked) } : null);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          done(false);
        }
      };
      document.addEventListener('keydown', onKey, true);
      wrap.addEventListener('mousedown', (e) => e.target === wrap && done(false));
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-r]');
        if (b) done(b.dataset.r === '1');
      });
      setTimeout(() => $('[data-r="1"]', wrap).focus(), 0);
    });
  }

  /* ---------------- Text dialog (rename) ---------------- */
  function askText(title, value) {
    return new Promise((resolve) => {
      const dlg = $('#dialog');
      const input = $('#dialog-input');
      $('#dialog-title').textContent = title;
      input.value = value || '';
      dlg.hidden = false;
      setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
      const close = (result) => {
        dlg.hidden = true;
        $('#dialog-form').onsubmit = null;
        $('#dialog-cancel').onclick = null;
        dlg.onmousedown = null;
        resolve(result);
      };
      $('#dialog-form').onsubmit = (e) => {
        e.preventDefault();
        close(input.value.trim());
      };
      $('#dialog-cancel').onclick = () => close(null);
      dlg.onmousedown = (e) => e.target === dlg && close(null);
      input.onkeydown = (e) => e.key === 'Escape' && close(null);
    });
  }

  /* ================================================================
     Player
     ================================================================ */
  const player = { item: null, el: null, lastSave: 0, idle: null, seeking: false, details: null, token: 0, compat: false, offset: 0 };
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const store = {
    get: (k, d) => {
      try {
        const v = localStorage.getItem(`stashr.${k}`);
        return v == null ? d : v;
      } catch {
        return d;
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(`stashr.${k}`, String(v));
      } catch {
        /* ignore */
      }
    },
  };
  const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  const fmtClock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const resLabel = (h) => (!h ? '' : h >= 2000 ? '4K' : h >= 1400 ? '1440p' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : `${h}p`);

  function playlist() {
    return (state.visible && state.visible.length ? state.visible : state.library).filter((i) => !i.missing);
  }
  function neighbor(dir) {
    if (!player.item) return null;
    const list = playlist();
    const idx = list.findIndex((i) => i.id === player.item.id);
    return idx < 0 ? null : list[idx + dir] || null;
  }

  function setIcon(btn, name) {
    const span = $('span', btn) || btn;
    span.innerHTML = icon(name);
  }

  /* ---- time: in conversion mode the stream starts at player.offset ---- */
  function curTime() {
    const el = player.el;
    if (!el) return 0;
    if (player.seekTarget != null) return player.seekTarget;
    return (player.compat ? player.offset : 0) + (el.currentTime || 0);
  }
  function curDur() {
    const el = player.el;
    if (!el) return 0;
    if (!player.compat && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    return player.duration || player.item?.duration || 0;
  }

  function seekTo(t, { play = null } = {}) {
    const el = player.el;
    const d = curDur();
    if (!el || !d) return;
    t = Math.min(Math.max(0, t), Math.max(0, d - 0.3));
    hideEnd();
    if (player.compat) {
      const resume = play ?? !el.paused;
      player.offset = t;
      player.seekTarget = t;
      setSpinner(true);
      el.src = streamSrc(t);
      if (resume) el.play().catch(() => {});
    } else {
      el.currentTime = t;
      if (play) el.play().catch(() => {});
    }
    syncTime();
  }

  const streamSrc = (t) => `${player.streamUrl}?t=${t.toFixed(2)}${player.reencode ? '&enc=1' : ''}`;
  function startCompat(at) {
    const el = player.el;
    if (!el || !player.streamUrl) return false;
    player.compat = true;
    player.offset = Math.max(0, at || 0);
    setSpinner(true);
    el.src = streamSrc(player.offset);
    if (player.autoplay) el.play().catch(() => {});
    return true;
  }

  function showPlayError(decode = false) {
    const item = player.item;
    setSpinner(false);
    const hw = decode && state.settings.hardwareDecode !== false && item?.type !== 'audio';
    $('#player-media').innerHTML = hw
      ? `<div class="player-error">${icon('alert')}<b>Your graphics driver couldn’t play this video</b>
      <div>Software decoding plays it reliably. Stashr will restart and remember your place.</div>
      <div class="pe-btns"><button class="btn btn-primary" id="player-err-sw">Use software decoding</button>
      <button class="btn btn-outline" id="player-err-reveal">${icon('folder')}Show in folder</button></div></div>`
      : `<div class="player-error">${icon('alert')}<b>This file can’t be played</b>
      <div>The file may be damaged or still downloading (${esc((item?.ext || '').toUpperCase())}).</div>
      <button class="btn btn-outline" id="player-err-reveal">${icon('folder')}Show in folder</button></div>`;
    $('#player-err-reveal').addEventListener('click', () => item && api.revealItem(item.id));
    const sw = $('#player-err-sw');
    if (sw) {
      sw.addEventListener('click', async () => {
        sw.disabled = true;
        await saveSetting({ hardwareDecode: false });
        await api.relaunch();
      });
    }
  }

  async function openPlayer(item, { details = false } = {}) {
    closeMenu();
    if (player.el) {
      savePosition();
      teardownMedia();
    }
    const token = ++player.token;
    player.item = item;
    player.details = null;
    player.compat = false;
    player.reencode = false;
    player.resumed = false;
    player.offset = 0;
    player.seekTarget = null;
    player.duration = item.duration || 0;
    player.autoplay = !details;
    hideEnd();
    $('#player-prev').disabled = !neighbor(-1);
    $('#player-next').disabled = !neighbor(1);
    $('#player-title').textContent = item.title;
    $('#player-sub').textContent = [item.uploader || siteName(item.extractor, item.url), fmtDuration(item.duration), resLabel(item.tech?.height)]
      .filter(Boolean)
      .join(' · ');
    $('#player-fav').classList.toggle('on', !!item.favorite);
    $('#pc-marks').innerHTML = '';
    $('#pc-chapter').textContent = '';
    $('#player-resume').hidden = true;

    const media = $('#player-media');
    const isAudio = item.type === 'audio';
    $('#player').classList.toggle('is-audio', isAudio);
    media.innerHTML = isAudio
      ? `<div class="audio-stage">${item.thumbUrl ? `<div class="audio-bg" style="background-image:url('${esc(item.thumbUrl)}')"></div>` : ''}
          <div class="cover">${icon('music')}${item.thumbUrl ? `<img src="${esc(item.thumbUrl)}" alt="">` : ''}</div>
          <div class="audio-meta"><div class="t">${esc(item.title)}</div><div class="s">${esc(item.uploader || siteName(item.extractor, item.url) || '')}</div></div>
          <audio preload="auto"></audio></div>`
      : `<video preload="auto" playsinline ${item.thumbUrl ? `poster="${esc(item.thumbUrl)}"` : ''}></video>`;
    const el = $(isAudio ? 'audio' : 'video', media);
    player.el = el;
    el.volume = Number(store.get('volume', 1));
    el.muted = store.get('muted', '0') === '1';
    el.defaultPlaybackRate = el.playbackRate = Number(store.get('speed', 1)) || 1;
    $('#pc-pip').hidden = isAudio || !document.pictureInPictureEnabled;
    wireMedia(el, item, isAudio);

    if ($('#player').hidden) api.setTitleBarOverlay({ color: '#000000', symbolColor: '#d4d6dd' }).catch(() => {});
    $('#player').hidden = false;
    setSpinner(true);
    showChrome();
    syncControls();
    setInfoOpen(details || store.get('infoOpen', '0') === '1', false);
    api.updateItem(item.id, { lastPlayedAt: Date.now() });
    item.lastPlayedAt = Date.now();
    updateMediaSession(item);

    let prep = null;
    try {
      prep = api.prepareMedia ? await api.prepareMedia(item.id) : null;
    } catch {
      prep = null;
    }
    if (token !== player.token) return;
    if (prep?.duration) player.duration = prep.duration;
    player.streamUrl = prep?.streamUrl || '';
    player.canConvert = !!prep?.canConvert;

    const pos = item.position || 0;
    const d = player.duration;
    player.resumeAt = state.settings.resumePlayback && !item.watched && pos > 5 && (!d || pos < d - 10) ? pos : 0;
    if (prep && !prep.direct && prep.canConvert) {
      startCompat(player.resumeAt);
    } else {
      el.src = item.fileUrl;
      if (player.autoplay) el.play().catch(() => {});
    }
    if (player.resumeAt) showResume(player.resumeAt);
  }

  function wireMedia(el, item, isAudio) {
    el.addEventListener('loadedmetadata', () => {
      if (player.el !== el) return;
      // A video whose picture Chromium can't decode loads with no frames: convert it instead.
      if (!player.compat && !isAudio && el.videoWidth === 0 && player.canConvert && item.tech?.width) {
        startCompat(player.resumeAt || 0);
        return;
      }
      if (!player.compat && player.resumeAt && !player.resumed) {
        player.resumed = true;
        el.currentTime = player.resumeAt;
      }
      syncControls();
      renderChapterMarks();
    });
    el.addEventListener('timeupdate', () => {
      if (player.el !== el) return;
      if (player.seekTarget != null && el.currentTime > 0) player.seekTarget = null;
      syncTime();
      const now = Date.now();
      if (now - player.lastSave > 5000) {
        player.lastSave = now;
        savePosition();
      }
    });
    el.addEventListener('progress', syncTime);
    el.addEventListener('waiting', () => setSpinner(true));
    for (const ev of ['playing', 'canplay', 'seeked', 'pause']) el.addEventListener(ev, () => setSpinner(false));
    el.addEventListener('playing', () => {
      player.seekTarget = null;
      $('#player').classList.remove('is-paused');
    });
    el.addEventListener('play', () => {
      hideEnd();
      syncControls();
      poke();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    });
    el.addEventListener('pause', () => {
      syncControls();
      showChrome();
      savePosition();
      $('#player').classList.toggle('is-paused', !el.ended);
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    });
    el.addEventListener('ratechange', syncControls);
    el.addEventListener('volumechange', () => {
      store.set('volume', el.volume);
      store.set('muted', el.muted ? '1' : '0');
      syncControls();
    });
    el.addEventListener('ended', () => {
      if (player.el !== el) return;
      savePosition(true);
      showEnd();
    });
    el.addEventListener('error', () => {
      if (player.el !== el || !el.getAttribute('src')) return;
      console.warn('[player] media error', player.compat ? 'stream' : 'direct', el.error?.code, el.error?.message);
      if (player.compat && !player.reencode && !isAudio) {
        // The copied video stream was rejected too: re-encode it.
        player.reencode = true;
        startCompat(player.offset);
      } else if (!player.compat && player.canConvert && player.streamUrl) {
        startCompat(curTime() || player.resumeAt || 0);
      } else showPlayError(el.error?.code === 3);
    });
  }

  function teardownMedia() {
    const el = player.el;
    if (!el) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
    if (player.compat && api.stopStream) api.stopStream().catch(() => {});
    player.el = null;
    clearTimeout(player.endTimer);
    clearInterval(player.endTick);
    resetPreview();
  }

  /* ---- resume chip ---- */
  let resumeTimer;
  function showResume(at) {
    $('#player-resume-text').textContent = `Resumed at ${fmtClock(at)}`;
    const box = $('#player-resume');
    box.hidden = false;
    box.classList.remove('out');
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      box.classList.add('out');
      setTimeout(() => (box.hidden = true), 300);
    }, 6000);
  }
  $('#player-restart').addEventListener('click', () => {
    $('#player-resume').hidden = true;
    seekTo(0, { play: true });
    osd('Playing from the start');
  });

  /* ---- buffering spinner ---- */
  let spinTimer;
  function setSpinner(on) {
    clearTimeout(spinTimer);
    if (on) spinTimer = setTimeout(() => ($('#player-spin').hidden = false), 250);
    else $('#player-spin').hidden = true;
  }

  /* ---- end screen with up next ---- */
  function showEnd() {
    $('#player-resume').hidden = true;
    const next = neighbor(1);
    const end = $('#player-end');
    const auto = state.settings.autoplayNext && next;
    end.innerHTML = `<div class="pe-inner">
      <button class="pe-replay" data-end="replay">${icon('refresh')}<span>Replay</span></button>
      ${next ? `<div class="pe-next">
        <div class="pe-label">${auto ? 'Up next in <b id="pe-count">8</b>' : 'Up next'}</div>
        <button class="pe-card" data-end="next">
          <div class="pe-thumb">${next.thumbUrl ? `<img src="${esc(next.thumbUrl)}" alt="">` : icon(next.type === 'audio' ? 'music' : 'film')}<span>${icon('play')}</span></div>
          <div class="pe-text"><div class="pe-title">${esc(next.title)}</div><div class="pe-sub">${esc([next.uploader, fmtDuration(next.duration)].filter(Boolean).join(' · '))}</div></div>
        </button>
        ${auto ? '<button class="pe-cancel" data-end="cancel">Cancel</button>' : ''}
      </div>` : ''}
    </div>`;
    end.hidden = false;
    showChrome();
    if (auto) {
      let n = 8;
      player.endTick = setInterval(() => {
        n -= 1;
        const c = $('#pe-count');
        if (c) c.textContent = String(n);
        if (n <= 0) {
          clearInterval(player.endTick);
          stepPlayer(1);
        }
      }, 1000);
    }
  }
  function hideEnd() {
    clearInterval(player.endTick);
    $('#player-end').hidden = true;
  }
  $('#player-end').addEventListener('click', (e) => {
    const b = e.target.closest('[data-end]');
    if (!b) return;
    const act = b.dataset.end;
    if (act === 'replay') seekTo(0, { play: true });
    else if (act === 'next') stepPlayer(1);
    else if (act === 'cancel') {
      clearInterval(player.endTick);
      b.remove();
      const l = $('.pe-label', $('#player-end'));
      if (l) l.textContent = 'Up next';
    }
  });

  /* ---- system media controls (keyboard media keys, Windows/macOS overlays) ---- */
  function updateMediaSession(item) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: item.title,
        artist: item.uploader || '',
        album: 'Stashr',
        artwork: /^https?:/.test(item.thumbnail || '') ? [{ src: item.thumbnail }] : [],
      });
    } catch {
      /* unsupported */
    }
  }
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const set = (a, fn) => {
      try {
        ms.setActionHandler(a, fn);
      } catch {
        /* unsupported action */
      }
    };
    set('play', () => player.el?.play().catch(() => {}));
    set('pause', () => player.el?.pause());
    set('previoustrack', () => stepPlayer(-1));
    set('nexttrack', () => stepPlayer(1));
    set('seekbackward', () => seekBy(-10));
    set('seekforward', () => seekBy(10));
    set('seekto', (d) => d.seekTime != null && seekTo(d.seekTime));
  }

  /* ---- controls ---- */
  function syncControls() {
    const el = player.el;
    if (!el) return;
    setIcon($('#pc-play'), el.paused ? 'play' : 'pause');
    $('#pc-play').title = el.paused ? 'Play (Space)' : 'Pause (Space)';
    const vol = el.muted ? 0 : el.volume;
    setIcon($('#pc-mute'), vol === 0 ? 'volumeX' : vol < 0.5 ? 'volumeLow' : 'volume');
    $('#pc-volume').value = String(vol);
    $('#pc-volume').style.setProperty('--v', `${vol * 100}%`);
    $('#pc-speed').textContent = el.playbackRate === 1 ? '1×' : `${el.playbackRate}×`;
    $('#pc-speed').classList.toggle('on', el.playbackRate !== 1);
    setIcon($('#pc-full'), document.fullscreenElement ? 'minimize' : 'maximize');
    syncTime();
  }

  function syncTime() {
    const el = player.el;
    if (!el || player.seeking) return;
    const d = curDur();
    const t = Math.min(curTime(), d || Infinity);
    $('#pc-cur').textContent = fmtClock(t);
    $('#pc-dur').textContent = fmtClock(d);
    const pct = d ? (t / d) * 100 : 0;
    $('#pc-fill').style.width = `${pct}%`;
    $('#pc-knob').style.left = `${pct}%`;
    let buf = 0;
    const local = el.currentTime || 0;
    for (let i = 0; i < el.buffered.length; i++) if (el.buffered.start(i) <= local + 0.5) buf = Math.max(buf, el.buffered.end(i));
    if (player.compat) buf += player.offset;
    $('#pc-buffer').style.width = `${d ? Math.min(100, (buf / d) * 100) : 0}%`;
    const ch = currentChapter(t);
    $('#pc-chapter').textContent = ch ? ch.title : '';
    if ('mediaSession' in navigator && d && navigator.mediaSession.setPositionState) {
      try {
        navigator.mediaSession.setPositionState({ duration: d, position: Math.min(t, d), playbackRate: el.playbackRate || 1 });
      } catch {
        /* ignore */
      }
    }
  }

  function chapters() {
    const c = player.details?.meta?.chapters || player.item?.meta?.chapters || [];
    return c.length > 1 ? c : [];
  }
  function currentChapter(t) {
    let cur = null;
    for (const ch of chapters()) if (ch.start <= t + 0.25) cur = ch;
    return cur;
  }
  function renderChapterMarks() {
    const d = curDur();
    $('#pc-marks').innerHTML = d
      ? chapters()
          .filter((c) => c.start > 0)
          .map((c) => `<i style="left:${(c.start / d) * 100}%"></i>`)
          .join('')
      : '';
  }

  function togglePlay() {
    const el = player.el;
    if (!el) return;
    if (el.ended || !$('#player-end').hidden) return seekTo(0, { play: true });
    if (el.paused) el.play().catch(() => {});
    else el.pause();
    flash(el.paused ? 'pause' : 'play');
  }
  function flash(name) {
    const f = $('#player-flash');
    f.innerHTML = icon(name);
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
  }

  // Skipping shows a ripple on that side; repeated taps add up (10, 20, 30 seconds…).
  const skipState = { dir: 0, total: 0, timer: null };
  function seekBy(sec) {
    if (!player.el || !curDur()) return;
    const dir = Math.sign(sec);
    if (skipState.dir !== dir) skipState.total = 0;
    skipState.dir = dir;
    skipState.total += Math.abs(sec);
    const box = $(dir < 0 ? '#player-skip-l' : '#player-skip-r');
    $(dir < 0 ? '#player-skip-r' : '#player-skip-l').classList.remove('show');
    $('b', box).textContent = `${skipState.total} seconds`;
    box.classList.remove('show');
    void box.offsetWidth;
    box.classList.add('show');
    clearTimeout(skipState.timer);
    skipState.timer = setTimeout(() => {
      box.classList.remove('show');
      skipState.total = 0;
      skipState.dir = 0;
    }, 700);
    if (player.compat) {
      // Restarting the conversion stream on every tap would stutter: wait for the taps to stop.
      player.pendingSeek = (player.pendingSeek ?? curTime()) + sec;
      player.seekTarget = Math.min(Math.max(0, player.pendingSeek), curDur());
      syncTime();
      clearTimeout(player.compatSeek);
      player.compatSeek = setTimeout(() => {
        const t = player.pendingSeek;
        player.pendingSeek = null;
        seekTo(t);
      }, 450);
    } else seekTo(curTime() + sec);
    showChrome();
    poke();
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('#player').requestFullscreen().catch(() => {});
  }
  document.addEventListener('fullscreenchange', () => {
    $('#player').classList.toggle('is-full', !!document.fullscreenElement);
    syncControls();
  });

  // Click the picture to play or pause. Double-click the left or right side to skip 10 seconds,
  // the middle to go full screen.
  $('#player-media').addEventListener('click', (e) => {
    if (e.target.closest('button, a, .player-error')) return;
    togglePlay();
  });
  $('#player-media').addEventListener('dblclick', (e) => {
    if (e.target.closest('button, a, .player-error') || player.item?.type === 'audio') return;
    const r = $('#player-media').getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (x < 0.3 || x > 0.7) {
      togglePlay(); // undo the single click's toggle
      seekBy(x < 0.3 ? -10 : 10);
    } else {
      togglePlay();
      toggleFullscreen();
    }
  });
  $('#player-main').addEventListener(
    'wheel',
    (e) => {
      const el = player.el;
      if (!el || e.target.closest('.pc-pop, .player-end')) return;
      e.preventDefault();
      el.muted = false;
      el.volume = Math.min(1, Math.max(0, el.volume + (e.deltaY < 0 ? 0.05 : -0.05)));
      osd(`Volume ${Math.round(el.volume * 100)}%`);
      poke();
    },
    { passive: false }
  );

  // Controls fade away while a video plays and the mouse is still.
  function showChrome() {
    $('#player').classList.remove('idle');
  }
  function poke() {
    showChrome();
    clearTimeout(player.idle);
    player.idle = setTimeout(() => {
      const el = player.el;
      if (el && !el.paused && player.item?.type !== 'audio' && !player.seeking && !$('#pc').matches(':hover') && $('#pc-speed-menu').hidden) {
        $('#player').classList.add('idle');
      }
    }, 2600);
  }
  $('#player-main').addEventListener('mousemove', poke);
  $('#player-main').addEventListener('mouseleave', () => player.el && !player.el.paused && poke());

  /* ---- seek bar with frame preview ---- */
  const seekEl = $('#pc-seek');
  // Hover previews are small frames grabbed by ffmpeg, cached per slice of the timeline.
  const preview = { cache: new Map(), busy: false, want: null, id: null, shown: null };
  function resetPreview() {
    preview.cache = new Map();
    preview.busy = false;
    preview.want = null;
    preview.id = null;
    preview.shown = null;
  }
  function previewFrame(t) {
    const item = player.item;
    const img = $('#pc-thumb');
    const usable = item && item.type !== 'audio' && api.previewFrame;
    img.hidden = !usable;
    if (!usable) return;
    if (preview.id !== item.id) {
      resetPreview();
      preview.id = item.id;
    }
    const step = Math.max(2, curDur() / 150);
    const key = Math.round(t / step);
    const show = (src) => {
      if (src && preview.shown !== src) {
        img.src = src;
        preview.shown = src;
      }
      img.classList.toggle('ready', !!src);
    };
    if (preview.cache.has(key)) return show(preview.cache.get(key));
    // Keep the nearest cached frame up while the exact one loads.
    let near = null;
    for (let d = 1; d < 6 && !near; d++) near = preview.cache.get(key - d) || preview.cache.get(key + d);
    if (near) show(near);
    preview.want = key;
    if (preview.busy) return;
    const fetchNext = async () => {
      const k = preview.want;
      preview.want = null;
      preview.busy = true;
      const id = preview.id;
      let src = null;
      try {
        src = await api.previewFrame(id, k * step);
      } catch {
        src = null;
      }
      preview.busy = false;
      if (preview.id !== id) return;
      preview.cache.set(k, src);
      if (preview.want == null || preview.want === k) {
        if (!$('#pc-tip').hidden) show(src);
      }
      if (preview.want != null && !preview.cache.has(preview.want)) fetchNext();
      else if (preview.want != null) show(preview.cache.get(preview.want));
    };
    fetchNext();
  }

  const seekTime = (e) => {
    const r = seekEl.getBoundingClientRect();
    const d = curDur();
    return { t: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * d, x: e.clientX - r.left, w: r.width, d };
  };
  function showTip(e) {
    const { t, x, w, d } = seekTime(e);
    if (!d) return;
    const tip = $('#pc-tip');
    const ch = currentChapter(t);
    $('#pc-tip-ch').textContent = ch ? ch.title : '';
    $('#pc-tip-ch').hidden = !ch;
    $('#pc-tip-t').textContent = fmtClock(t);
    tip.hidden = false;
    previewFrame(t);
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(w - half, Math.max(half, x))}px`;
    $('#pc-hover').style.width = `${(t / d) * 100}%`;
  }
  seekEl.addEventListener('mousemove', showTip);
  seekEl.addEventListener('mouseleave', () => {
    if (player.seeking) return;
    $('#pc-tip').hidden = true;
    $('#pc-hover').style.width = '0';
  });
  seekEl.addEventListener('pointerdown', (e) => {
    if (!curDur() || e.button !== 0) return;
    player.seeking = true;
    seekEl.setPointerCapture(e.pointerId);
    seekEl.classList.add('drag');
    const move = (ev) => {
      const { t, d } = seekTime(ev);
      $('#pc-fill').style.width = `${(t / d) * 100}%`;
      $('#pc-knob').style.left = `${(t / d) * 100}%`;
      $('#pc-cur').textContent = fmtClock(t);
      player.pending = t;
      showTip(ev);
    };
    move(e);
    const up = () => {
      seekEl.removeEventListener('pointermove', move);
      seekEl.removeEventListener('pointerup', up);
      seekEl.removeEventListener('pointercancel', up);
      seekEl.classList.remove('drag');
      player.seeking = false;
      $('#pc-tip').hidden = !seekEl.matches(':hover');
      if (player.el && player.pending != null) seekTo(player.pending);
      player.pending = null;
      syncTime();
    };
    seekEl.addEventListener('pointermove', move);
    seekEl.addEventListener('pointerup', up);
    seekEl.addEventListener('pointercancel', up);
  });

  $('#pc-play').addEventListener('click', togglePlay);
  $('#pc-back').addEventListener('click', () => seekBy(-10));
  $('#pc-fwd').addEventListener('click', () => seekBy(10));
  $('#pc-mute').addEventListener('click', () => {
    const el = player.el;
    if (!el) return;
    if (el.muted || el.volume === 0) {
      el.muted = false;
      if (el.volume === 0) el.volume = 0.6;
    } else el.muted = true;
  });
  $('#pc-volume').addEventListener('input', (e) => {
    const el = player.el;
    if (!el) return;
    el.volume = Number(e.target.value);
    el.muted = el.volume === 0;
  });
  // Speed menu lives inside the player so it also works in full screen.
  const speedMenu = $('#pc-speed-menu');
  function setSpeed(s) {
    if (!player.el) return;
    player.el.playbackRate = s;
    player.el.defaultPlaybackRate = s;
    store.set('speed', s);
    osd(s === 1 ? 'Normal speed' : `Speed ${s}×`);
  }
  $('#pc-speed').addEventListener('click', (e) => {
    e.stopPropagation();
    const el = player.el;
    if (!el) return;
    if (!speedMenu.hidden) return (speedMenu.hidden = true);
    speedMenu.innerHTML =
      '<div class="pc-pop-h">Playback speed</div>' +
      SPEEDS.map((s) => `<button data-speed="${s}" class="${el.playbackRate === s ? 'on' : ''}">${icon('check')}${s === 1 ? 'Normal' : `${s}×`}</button>`).join('');
    speedMenu.hidden = false;
  });
  speedMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-speed]');
    if (!b) return;
    setSpeed(Number(b.dataset.speed));
    speedMenu.hidden = true;
  });
  document.addEventListener('click', (e) => {
    if (!speedMenu.hidden && !e.target.closest('#pc-speed-menu')) speedMenu.hidden = true;
  });
  let osdTimer;
  function osd(text) {
    const o = $('#player-osd');
    o.textContent = text;
    o.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => o.classList.remove('show'), 1200);
  }
  $('#pc-pip').addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (player.el && player.el.requestPictureInPicture) await player.el.requestPictureInPicture();
    } catch {
      /* not available */
    }
  });
  $('#pc-full').addEventListener('click', toggleFullscreen);

  /* ---- details panel ---- */
  function setInfoOpen(open, remember = true) {
    $('#player-info').hidden = !open;
    $('#player').classList.toggle('info-open', open);
    $('#player-info-btn').classList.toggle('on', open);
    if (remember) store.set('infoOpen', open ? '1' : '0');
    if (open) loadDetails();
  }

  async function loadDetails(refresh = false) {
    const item = player.item;
    if (!item) return;
    const body = $('#pi-body');
    if (!player.details || refresh) {
      renderDetails(item, player.details, true);
      let res = null;
      try {
        res = api.itemDetails ? await api.itemDetails(item.id, refresh) : null;
      } catch (err) {
        res = { error: cleanErr(err) };
      }
      if (player.item !== item) return;
      player.details = res || { meta: item.meta || null, tech: item.tech || null };
      if (player.details.meta) item.meta = player.details.meta;
      if (player.details.tech) item.tech = player.details.tech;
      renderChapterMarks();
    }
    renderDetails(item, player.details, false);
    body.scrollTop = refresh ? body.scrollTop : 0;
  }

  function linkify(text) {
    return esc(text)
      .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="#" data-ext="${u}">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`)
      .replace(/(^|[\s(])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=[\s).,]|$)/gm, (m, pre, ts) => {
        const sec = ts.split(':').reduce((a, n) => a * 60 + Number(n), 0);
        return `${pre}<a href="#" data-seek="${sec}">${ts}</a>`;
      });
  }

  function renderDetails(item, det, loading) {
    const meta = det?.meta || item.meta || null;
    const tech = det?.tech || item.tech || null;
    const stat = (ic, v) => (v ? `<span class="pi-stat">${icon(ic)}${esc(v)}</span>` : '');
    const date = meta?.uploadDate ? new Date(`${meta.uploadDate}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    const stats = meta
      ? [stat('eye', meta.viewCount != null ? `${compact.format(meta.viewCount)} views` : ''), stat('thumbUp', meta.likeCount != null ? compact.format(meta.likeCount) : ''), stat('calendar', date)].join('')
      : '';
    const channel = meta?.channel || item.uploader || '';
    const res = tech?.height ? `${tech.width}×${tech.height}${resLabel(tech.height) ? ` (${resLabel(tech.height)})` : ''}` : '';
    const rows = [
      ['Format', [(item.ext || '').toUpperCase(), item.type === 'audio' ? 'Audio' : 'Video'].filter(Boolean).join(' · ')],
      ['Resolution', res],
      ['Frame rate', tech?.fps ? `${tech.fps} fps` : ''],
      ['Codecs', [tech?.vcodec, tech?.acodec].filter(Boolean).join(' + ').toUpperCase()],
      ['Bitrate', tech?.bitrate ? `${tech.bitrate.toLocaleString()} kb/s` : ''],
      ['Size', fmtBytes(item.size)],
      ['Length', item.duration ? fmtClock(item.duration) : ''],
      ['Added', new Date(item.addedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })],
    ].filter(([, v]) => v);
    const chs = (meta?.chapters || []).length > 1 ? meta.chapters : [];
    let descBlock;
    if (meta?.description) {
      descBlock = `<div class="pi-desc" id="pi-desc">${linkify(meta.description)}</div>
        ${meta.description.length > 400 || meta.description.split('\n').length > 8 ? '<button class="pi-more" id="pi-more">Show more</button>' : ''}`;
    } else if (loading) {
      descBlock = '<div class="pi-skel"><i></i><i></i><i></i></div>';
    } else if (!item.url) {
      descBlock = '<p class="pi-empty">This file was added from your folder, so there’s no online description.</p>';
    } else if (!navigator.onLine) {
      descBlock = `<p class="pi-empty">${icon('wifiOff')}You’re offline. The description will be saved the next time you open this online.</p>`;
    } else if (meta) {
      descBlock = '<p class="pi-empty">No description.</p>';
    } else {
      descBlock = `<p class="pi-empty">${esc(det?.error || 'Couldn’t load the description.')}</p>`;
    }
    $('#pi-refresh').hidden = !item.url;
    $('#pi-body').innerHTML = `
      <h2 class="pi-title">${esc(item.title)}</h2>
      ${channel ? `<div class="pi-channel">${icon('user')}<span>${esc(channel)}</span>${meta?.followers ? `<em>${compact.format(meta.followers)} subscribers</em>` : ''}</div>` : ''}
      ${stats ? `<div class="pi-stats">${stats}</div>` : ''}
      <section class="pi-sec"><h4>Description</h4>${descBlock}</section>
      ${chs.length ? `<section class="pi-sec"><h4>Chapters</h4><div class="pi-chapters">${chs
        .map((c) => `<button data-seek="${c.start}"><span>${fmtClock(c.start)}</span>${esc(c.title)}</button>`)
        .join('')}</div></section>` : ''}
      ${meta?.tags?.length ? `<section class="pi-sec"><h4>Tags</h4><div class="pi-tags">${meta.tags.slice(0, 20).map((t) => `<span>${esc(t)}</span>`).join('')}</div></section>` : ''}
      <section class="pi-sec"><h4>File</h4><dl class="pi-file">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
        <div class="pi-path" title="${esc(item.filePath)}">${esc(item.filePath)}</div>
        <div class="pi-actions">
          <button class="btn btn-outline sm" data-act="reveal">${icon('folder')}Show in folder</button>
          ${item.url ? `<button class="btn btn-ghost sm" data-act="page">${icon('globe')}Original page</button>` : ''}
        </div>
      </section>`;
  }

  $('#pi-body').addEventListener('click', (e) => {
    const a = e.target.closest('a, button');
    if (!a || !player.item) return;
    if (a.dataset.ext) {
      e.preventDefault();
      api.openExternal(a.dataset.ext);
    } else if (a.dataset.seek != null) {
      e.preventDefault();
      if (player.el) seekTo(Number(a.dataset.seek), { play: true });
    } else if (a.id === 'pi-more') {
      const d = $('#pi-desc');
      d.classList.toggle('open');
      a.textContent = d.classList.contains('open') ? 'Show less' : 'Show more';
    } else if (a.dataset.act === 'reveal') api.revealItem(player.item.id);
    else if (a.dataset.act === 'page') api.openExternal(player.item.url);
  });
  $('#player-info-btn').addEventListener('click', () => setInfoOpen($('#player-info').hidden));
  $('#pi-close').addEventListener('click', () => setInfoOpen(false));
  $('#pi-refresh').addEventListener('click', async () => {
    const b = $('#pi-refresh');
    b.classList.add('spin');
    await loadDetails(true);
    b.classList.remove('spin');
  });

  function savePosition(ended = false) {
    const { item, el } = player;
    const d = curDur();
    if (!item || !el || !d) return;
    const t = curTime();
    if (!ended && t < 1 && !item.position) return;
    const done = ended || t / d > 0.95 || d - t < 15;
    const patch = done ? { watched: true, position: 0 } : { position: Math.floor(t) };
    if (done && !item.watched) {
      item.watched = true;
      item.position = 0;
      api.updateItem(item.id, patch);
    } else if (!done) {
      item.position = patch.position;
      api.updateItem(item.id, patch);
    }
  }

  function closePlayer() {
    if ($('#player').hidden) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    savePosition();
    clearTimeout(player.idle);
    player.token += 1;
    teardownMedia();
    hideEnd();
    setSpinner(false);
    $('#player-media').innerHTML = '';
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    $('#player').hidden = true;
    $('#player').classList.remove('idle');
    player.item = null;
    player.el = null;
    player.details = null;
    applyAppearance();
    if (state.view === 'library') renderLibrary();
  }

  function stepPlayer(dir) {
    if (!player.item) return;
    const next = neighbor(dir);
    if (!next) return;
    savePosition();
    openPlayer(next);
  }

  $('#player-close').addEventListener('click', closePlayer);
  $('#player-prev').addEventListener('click', () => stepPlayer(-1));
  $('#player-next').addEventListener('click', () => stepPlayer(1));
  $('#player-fav').addEventListener('click', () => player.item && toggleFavorite(player.item));
  $('#player-reveal').addEventListener('click', () => player.item && api.revealItem(player.item.id));
  document.addEventListener('keydown', (e) => {
    if ($('#player').hidden || e.target.closest?.('input:not([type=range]), textarea') || !$('#dialog').hidden) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = player.el;
    const k = e.key.toLowerCase();
    const handled = () => {
      e.preventDefault();
      poke();
    };
    if (e.key === 'Escape') {
      if (!speedMenu.hidden) return (speedMenu.hidden = true);
      if (document.fullscreenElement) document.exitFullscreen();
      else closePlayer();
    } else if (!el) {
      /* nothing playing */
    } else if (e.key === ' ' || k === 'k') {
      handled();
      togglePlay();
    } else if (e.key === 'ArrowRight') {
      handled();
      seekBy(e.shiftKey ? 30 : 5);
    } else if (e.key === 'ArrowLeft') {
      handled();
      seekBy(e.shiftKey ? -30 : -5);
    } else if (k === 'l') {
      handled();
      seekBy(10);
    } else if (k === 'j') {
      handled();
      seekBy(-10);
    } else if (e.key === 'ArrowUp') {
      handled();
      el.muted = false;
      el.volume = Math.min(1, el.volume + 0.05);
      osd(`Volume ${Math.round(el.volume * 100)}%`);
    } else if (e.key === 'ArrowDown') {
      handled();
      el.volume = Math.max(0, el.volume - 0.05);
      osd(`Volume ${Math.round(el.volume * 100)}%`);
    } else if (k === 'm') el.muted = !el.muted;
    else if (k === 'f') toggleFullscreen();
    else if (k === 'i') setInfoOpen($('#player-info').hidden);
    else if (k === 'n') stepPlayer(1);
    else if (k === 'p') stepPlayer(-1);
    else if (e.key === '>' || e.key === '<') {
      const i = SPEEDS.indexOf(el.playbackRate);
      const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? 2 : i) + (e.key === '>' ? 1 : -1)))];
      setSpeed(next);
    } else if (/^[0-9]$/.test(e.key) && curDur()) seekTo((Number(e.key) / 10) * curDur());
    else if (e.key === 'Home') seekTo(0);
    else if (e.key === 'End') seekTo(curDur());
    else if ((e.key === '.' || e.key === ',') && el.paused && !player.compat) {
      handled();
      el.currentTime = Math.max(0, el.currentTime + (e.key === '.' ? 1 : -1) / (player.item?.tech?.fps || 30));
    }
  });
  window.addEventListener('beforeunload', () => savePosition());

  /* ---------------- Online / offline ---------------- */
  function updateNetwork() {
    const offline = !navigator.onLine;
    $('#net-pill').hidden = !offline;
    $('#offline-notice').hidden = !offline;
  }
  window.addEventListener('online', updateNetwork);
  window.addEventListener('offline', updateNetwork);

  /* ================================================================
     Settings
     ================================================================ */
  const ACCENTS = ['#10b981', '#6366f1', '#3b82f6', '#06b6d4', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7'];
  const TEMPLATE_PRESETS = [
    ['Title [id]', '%(title)s [%(id)s].%(ext)s'],
    ['Title', '%(title)s.%(ext)s'],
    ['Channel – Title', '%(uploader)s - %(title)s.%(ext)s'],
    ['Channel folder', '%(uploader)s/%(title)s.%(ext)s'],
    ['Date – Title', '%(upload_date>%Y-%m-%d)s %(title)s.%(ext)s'],
  ];

  const SCHEMA = [
    {
      title: 'Appearance',
      icon: 'palette',
      rows: [
        { key: 'theme', label: 'Theme', type: 'segmented', options: [['system', 'System', 'monitor'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']] },
        { key: 'accent', label: 'Accent color', desc: 'Used for buttons, progress bars and highlights.', type: 'accent' },
        { key: 'density', label: 'Density', desc: 'Compact fits more on screen.', type: 'segmented', options: [['comfortable', 'Comfortable'], ['compact', 'Compact']] },
      ],
    },
    {
      title: 'Downloads',
      icon: 'download',
      rows: [
        { key: 'downloadDir', label: 'Save files to', type: 'folder' },
        { key: 'mode', label: 'Default format', type: 'segmented', options: [['video', 'Video', 'film'], ['audio', 'Audio only', 'music']] },
        { key: 'videoQuality', label: 'Preferred video quality', desc: 'Falls back to the best available if a video is lower.', type: 'select', options: ['best', '2160', '1440', '1080', '720', '480', '360'].map((q) => [q, QUALITY_LABELS[q]]) },
        { key: 'videoContainer', label: 'Video container', desc: 'MP4 plays everywhere. MKV keeps original quality streams.', type: 'select', options: [['mp4', 'MP4 — most compatible'], ['mkv', 'MKV'], ['webm', 'WebM']] },
        { key: 'audioFormat', label: 'Audio format', type: 'select', options: [['mp3', 'MP3'], ['m4a', 'M4A (AAC)'], ['opus', 'Opus'], ['flac', 'FLAC (lossless container)'], ['wav', 'WAV']] },
        { key: 'audioQuality', label: 'Audio quality', type: 'select', options: [['0', 'Best'], ['2', 'High'], ['5', 'Medium'], ['7', 'Small files']] },
        { key: 'videoCodec', label: 'Smaller files', desc: 'Efficient uses AV1/VP9: about half the size at the same quality, and plays perfectly in Stashr. Compatible uses H.264 for very old players and TVs.', type: 'select', options: [['efficient', 'Efficient — smaller files'], ['compatible', 'Compatible — H.264']] },
        { key: 'concurrency', label: 'Simultaneous downloads', type: 'range', min: 1, max: 6 },
        { key: 'filenameTemplate', label: 'File name pattern', desc: 'Uses yt-dlp output template fields.', type: 'template' },
      ],
    },
    {
      title: 'Processing',
      icon: 'wand',
      rows: [
        { key: 'embedThumbnail', label: 'Embed thumbnail', desc: 'Adds cover art to video and audio files.', type: 'toggle' },
        { key: 'embedMetadata', label: 'Embed metadata', desc: 'Title, artist, date and description.', type: 'toggle' },
        { key: 'embedChapters', label: 'Embed chapters', type: 'toggle' },
        { key: 'subtitles', label: 'Download subtitles', desc: 'Embedded into video files when available.', type: 'toggle' },
        { key: 'subLangs', label: 'Subtitle languages', desc: 'Comma-separated, e.g. en,es,de', type: 'text', placeholder: 'en', show: (s) => s.subtitles },
        { key: 'sponsorblock', label: 'Skip sponsor segments', desc: 'Cuts sponsors, self-promo and reminders using SponsorBlock (YouTube).', type: 'toggle' },
      ],
    },
    {
      title: 'Network',
      icon: 'globe',
      rows: [
        { key: 'rateLimit', label: 'Speed limit', desc: 'Leave empty for unlimited. Example: 5M or 800K', type: 'text', placeholder: 'Unlimited' },
        { key: 'proxy', label: 'Proxy', desc: 'Example: socks5://127.0.0.1:1080', type: 'text', placeholder: 'None', wide: true },
        { key: 'cookiesBrowser', label: 'Use cookies from browser', desc: 'Uses your browser’s sign-in. It is the usual fix when YouTube says “confirm you’re not a bot” (common on VPNs) and is needed for age-restricted or members-only videos. Leave off otherwise. Chrome-based browsers may ask for Keychain access, and Safari needs Full Disk Access for Stashr.', type: 'select', options: [['none', 'Don’t use cookies'], ['chrome', 'Chrome'], ['edge', 'Edge'], ['firefox', 'Firefox'], ['brave', 'Brave'], ['opera', 'Opera'], ['vivaldi', 'Vivaldi'], ['safari', 'Safari']] },
      ],
    },
    {
      title: 'Library and player',
      icon: 'play',
      rows: [
        { key: 'resumePlayback', label: 'Resume where you left off', desc: 'Saves your spot in every video and song, and picks up there next time.', type: 'toggle' },
        { key: 'hardwareDecode', label: 'Hardware video decoding', desc: 'Uses your graphics card for smooth, low-power playback. Turn off if some videos won’t play.', type: 'toggle' },
        { key: 'autoplayNext', label: 'Autoplay next', desc: 'Starts the next item in your library a few seconds after one ends.', type: 'toggle' },
        { key: 'libraryView', label: 'Library layout', type: 'segmented', options: [['grid', 'Grid', 'grid'], ['list', 'List', 'list']] },
        { key: 'cardSize', label: 'Card size', type: 'segmented', options: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
      ],
    },
    {
      title: 'Behavior',
      icon: 'bell',
      rows: [
        { key: 'clipboardWatch', label: 'Detect links in clipboard', desc: 'Offers to fetch a copied link when you switch to Stashr.', type: 'toggle' },
        { key: 'notifications', label: 'Desktop notifications', desc: 'Notify when a download finishes.', type: 'toggle' },
        { key: 'checkAppUpdates', label: 'Tell me about new versions', desc: 'Checks GitHub once a day for a newer Stashr and shows a notice. It never installs anything by itself.', type: 'toggle' },
      ],
    },
  ];

  function controlHtml(row, s) {
    const v = s[row.key];
    switch (row.type) {
      case 'toggle':
        return `<label class="switch"><input type="checkbox" data-key="${row.key}" ${v ? 'checked' : ''}><span></span></label>`;
      case 'segmented':
        return `<div class="segmented" data-key="${row.key}">${row.options
          .map(([val, label, ic]) => `<button data-value="${val}" class="${String(v) === val ? 'active' : ''}">${ic ? icon(ic) : ''}${label}</button>`)
          .join('')}</div>`;
      case 'select':
        return `<div class="select-wrap"><select data-key="${row.key}">${row.options
          .map(([val, label]) => `<option value="${esc(val)}" ${String(v) === val ? 'selected' : ''}>${esc(label)}</option>`)
          .join('')}</select></div>`;
      case 'range':
        return `<input type="range" data-key="${row.key}" min="${row.min}" max="${row.max}" value="${v}"><span class="range-val">${v}</span>`;
      case 'text':
        return `<input class="input ${row.wide ? 'wide' : ''}" type="text" data-key="${row.key}" value="${esc(v)}" placeholder="${esc(row.placeholder || '')}" spellcheck="false">`;
      case 'folder':
        return `<span class="path-chip" title="${esc(v)}">${esc(v)}</span>
          <button class="btn btn-sm btn-outline" data-folder="change">Change…</button>
          <button class="icon-btn" data-folder="open" title="Open folder">${icon('folder')}</button>`;
      case 'accent':
        return `<div class="swatches">${ACCENTS.map(
          (c) => `<button class="swatch ${c.toLowerCase() === String(v).toLowerCase() ? 'active' : ''}" style="--c:${c}" data-accent="${c}" title="${c}"></button>`
        ).join('')}<label class="swatch-custom" title="Custom color"><input type="color" data-key="accent" value="${esc(v)}"></label></div>`;
      default:
        return '';
    }
  }

  function renderSettings() {
    const s = state.settings;
    const root = $('#settings-root');
    const scroll = $('#view-settings').scrollTop;
    root.innerHTML =
      SCHEMA.map(
        (sec) => `
      <section class="settings-section">
        <h3>${icon(sec.icon)}${sec.title}</h3>
        <div class="settings-card">
          ${sec.rows
            .filter((r) => !r.show || r.show(s))
            .map((r) =>
              r.type === 'template'
                ? `<div class="setting" style="align-items:flex-start">
                    <div class="setting-text"><div class="setting-label">${r.label}</div><div class="setting-desc">${r.desc}</div>
                      <div class="chips">${TEMPLATE_PRESETS.map(([l, t]) => `<button class="chip" data-template="${esc(t)}">${esc(l)}</button>`).join('')}</div>
                    </div>
                    <div class="setting-control"><input class="input wide mono" type="text" data-key="${r.key}" value="${esc(s[r.key])}" spellcheck="false"></div>
                  </div>`
                : `<div class="setting">
                    <div class="setting-text"><div class="setting-label">${r.label}</div>${r.desc ? `<div class="setting-desc">${r.desc}</div>` : ''}</div>
                    <div class="setting-control">${controlHtml(r, s)}</div>
                  </div>`
            )
            .join('')}
        </div>
      </section>`
      ).join('') +
      `<section class="settings-section" id="settings-engine">
        <h3>${icon('cpu')}Download engine</h3>
        <div class="settings-card" id="engine-card"></div>
      </section>
      <section class="settings-section">
        <h3>${icon('info')}About</h3>
        <div class="settings-card">
          <div class="setting">
            <div class="setting-text">
              <div class="setting-label">Stashr ${esc(state.appInfo ? state.appInfo.version : '')}</div>
              <div class="setting-desc">Powered by yt-dlp and FFmpeg. Only download content you own or have permission to save, and respect each site’s terms.</div>
            </div>
            <div class="setting-control">
              <button class="btn btn-sm btn-ghost" id="open-data">${icon('folder')}Data folder</button>
            </div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-label">Updates</div><div class="setting-desc" id="update-note">${updateNote()}</div></div>
            <div class="setting-control"><button class="btn btn-sm btn-outline" id="check-update">${icon('refresh')}Check now</button></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-label">Check downloads</div><div class="setting-desc">Tests the engine, video tools, your save folder and a connection to YouTube.</div></div>
            <div class="setting-control"><button class="btn btn-sm btn-outline" id="run-diagnose">${icon('check')}Run check</button></div>
          </div>
          <div class="diagnose" id="diagnose" hidden></div>
          <div class="setting">
            <div class="setting-text"><div class="setting-label">Reset settings</div><div class="setting-desc">Restore every option to its default. Your library is kept.</div></div>
            <div class="setting-control"><button class="btn btn-sm btn-ghost" id="reset-settings">Reset</button></div>
          </div>
          <div class="setting">
            <div class="setting-text"><div class="setting-label">Uninstall Stashr</div><div class="setting-desc">Removes the app from this computer. Your downloaded videos and music are always kept.</div></div>
            <div class="setting-control"><button class="btn btn-sm btn-danger" id="uninstall-app">${icon('trash')}Uninstall</button></div>
          </div>
        </div>
      </section>`;
    renderEngineSection();
    bindSettings(root);
    $('#view-settings').scrollTop = scroll;
  }

  function renderEngineSection() {
    const card = $('#engine-card');
    if (!card) return;
    const e = state.engine || {};
    const p = state.engineProgress;
    const busy = p && p.state === 'downloading';
    const pct = busy && p.total ? Math.round((p.received / p.total) * 100) : 0;
    const s = state.settings;
    card.innerHTML = `
      <div class="setting">
        <div class="setting-text engine-card">
          <div class="engine-icon">${icon('cpu')}</div>
          <div>
            <div class="setting-label">yt-dlp ${e.version ? `<span class="muted" style="font-weight:500">${esc(e.version)}</span>` : ''}</div>
            <div class="setting-desc">${
              busy
                ? `Downloading the latest version… ${pct ? `${pct}%` : ''}`
                : e.installed
                ? `Installed${e.custom ? ' (custom path)' : ''}. Sites change often — keep it up to date.`
                : 'Not installed. Stashr needs it to download videos.'
            }</div>
          </div>
        </div>
        <div class="setting-control">
          ${busy ? `<div class="progress inline"><div style="width:${pct}%"></div></div>` : ''}
          ${
            e.custom
              ? ''
              : `<button class="btn btn-sm ${e.installed ? 'btn-outline' : 'btn-primary'}" id="engine-install" ${busy ? 'disabled' : ''}>
                  ${icon('refresh', busy ? 'spin' : '')}${e.installed ? 'Check for updates' : 'Install now'}</button>`
          }
        </div>
      </div>
      <div class="setting">
        <div class="setting-text"><div class="setting-label">Update automatically</div><div class="setting-desc">Checks for a new engine every few days on launch.</div></div>
        <div class="setting-control"><label class="switch"><input type="checkbox" data-key="autoUpdateEngine" ${s.autoUpdateEngine ? 'checked' : ''}><span></span></label></div>
      </div>
      <div class="setting">
        <div class="setting-text"><div class="setting-label">FFmpeg</div><div class="setting-desc">${
          e.ffmpeg ? 'Bundled — used for merging, conversion and embedding.' : 'Not found. Merging and audio conversion won’t work.'
        }</div></div>
        <div class="setting-control"><span class="${e.ffmpeg ? '' : 'missing-tag'}">${e.ffmpeg ? icon('check') : icon('alert')}</span></div>
      </div>
      <div class="setting">
        <div class="setting-text"><div class="setting-label">Custom yt-dlp path</div><div class="setting-desc">Advanced. Leave empty to use the built-in engine.</div></div>
        <div class="setting-control">
          <span class="mono path-chip" title="${esc(s.ytdlpPath || '')}">${s.ytdlpPath ? esc(s.ytdlpPath) : 'Built-in'}</span>
          <button class="btn btn-sm btn-outline" id="ytdlp-choose">Choose…</button>
          ${s.ytdlpPath ? '<button class="btn btn-sm btn-ghost" id="ytdlp-reset">Use built-in</button>' : ''}
        </div>
      </div>`;
    const choose = $('#ytdlp-choose', card);
    if (choose)
      choose.addEventListener('click', async () => {
        const file = await api.chooseFile('Choose the yt-dlp program');
        if (!file) return;
        if (await saveSetting({ ytdlpPath: file })) {
          toast('Custom yt-dlp selected', 'success', 1800);
          refreshEngine();
        }
      });
    const resetPath = $('#ytdlp-reset', card);
    if (resetPath)
      resetPath.addEventListener('click', async () => {
        if (await saveSetting({ ytdlpPath: '' })) refreshEngine();
      });
    const btn = $('#engine-install', card);
    if (btn)
      btn.addEventListener('click', async () => {
        try {
          await api.installEngine();
        } catch (err) {
          toast(cleanErr(err), 'error');
        }
      });
    bindSettings(card);
  }

  function validate(key, value) {
    if (key === 'filenameTemplate') {
      if (!/%\(.+?\)s/.test(value.replace(/%\(ext\)s/g, ''))) return 'The pattern needs at least one field, like %(title)s';
      if (!/\.%\(ext\)s$/.test(value)) return 'The pattern must end with .%(ext)s';
    }
    if (key === 'rateLimit' && value && !/^\d+(\.\d+)?[KMG]?$/i.test(value)) return 'Use a number with K, M or G, like 5M';
    if (key === 'proxy' && value && !/^(https?|socks4a?|socks5h?):\/\//i.test(value)) return 'Proxy must start with http://, https:// or socks5://';
    return '';
  }

  function bindSettings(root) {
    $$('input[type="checkbox"][data-key]', root).forEach((el) =>
      el.addEventListener('change', async () => {
        await saveSetting({ [el.dataset.key]: el.checked });
        if (el.dataset.key === 'subtitles') renderSettings();
        if (el.dataset.key === 'hardwareDecode') toast('Restart Stashr to apply this change', 'info', 5000, { label: 'Restart now', action: () => api.relaunch() });
      })
    );
    $$('.segmented[data-key]', root).forEach((seg) =>
      seg.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        $$('button', seg).forEach((x) => x.classList.toggle('active', x === b));
        await saveSetting({ [seg.dataset.key]: b.dataset.value });
      })
    );
    $$('select[data-key]', root).forEach((el) => el.addEventListener('change', () => saveSetting({ [el.dataset.key]: el.value })));
    $$('input[type="range"][data-key]', root).forEach((el) => {
      el.addEventListener('input', () => (el.nextElementSibling.textContent = el.value));
      el.addEventListener('change', () => saveSetting({ [el.dataset.key]: Number(el.value) }));
    });
    $$('input[type="text"][data-key]', root).forEach((el) => {
      const commit = async () => {
        const value = el.value.trim();
        if (value === String(state.settings[el.dataset.key] ?? '')) return;
        const problem = validate(el.dataset.key, value);
        if (problem) {
          toast(problem, 'error');
          el.value = state.settings[el.dataset.key];
          return;
        }
        const saved = await saveSetting({ [el.dataset.key]: value });
        if (!saved) {
          el.value = state.settings[el.dataset.key] ?? '';
          return;
        }
        toast('Saved', 'success', 1400);
      };
      el.addEventListener('change', commit);
      el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
    });
    $$('input[type="color"][data-key]', root).forEach((el) => {
      el.addEventListener('input', () => document.documentElement.style.setProperty('--accent', el.value));
      el.addEventListener('change', async () => {
        await saveSetting({ accent: el.value });
        renderSettings();
      });
    });
    $$('[data-accent]', root).forEach((el) =>
      el.addEventListener('click', async () => {
        await saveSetting({ accent: el.dataset.accent });
        renderSettings();
      })
    );
    $$('[data-template]', root).forEach((el) =>
      el.addEventListener('click', async () => {
        await saveSetting({ filenameTemplate: el.dataset.template });
        renderSettings();
        toast('File name pattern updated', 'success', 1600);
      })
    );
    $$('[data-folder]', root).forEach((el) =>
      el.addEventListener('click', async () => {
        if (el.dataset.folder === 'open') return api.openFolder();
        const dir = await api.chooseFolder(state.settings.downloadDir);
        if (dir) {
          await saveSetting({ downloadDir: dir });
          renderSettings();
        }
      })
    );
    const data = $('#open-data', root);
    if (data) data.addEventListener('click', () => api.openDataFolder());
    const diag = $('#run-diagnose', root);
    if (diag)
      diag.addEventListener('click', async () => {
        const box = $('#diagnose', root);
        diag.disabled = true;
        box.hidden = false;
        box.innerHTML = `<div class="diag-row">${icon('refresh', 'spin')}<span>Checking… this takes a few seconds</span></div>`;
        let checks = [];
        try {
          checks = await api.diagnose();
        } catch (err) {
          checks = [{ label: 'Check', ok: false, detail: cleanErr(err) }];
        }
        diag.disabled = false;
        const allOk = checks.every((c) => c.ok);
        box.innerHTML =
          checks
            .map((c) => `<div class="diag-row ${c.ok ? 'ok' : 'bad'}">${icon(c.ok ? 'check' : 'alert')}<b>${esc(c.label)}</b><span>${esc(c.detail || '')}</span></div>`)
            .join('') +
          `<div class="diag-sum ${allOk ? 'ok' : 'bad'}">${allOk ? 'Everything works. Downloads are ready to go.' : 'Something needs attention — see the red items above.'}</div>`;
      });
    const upd = $('#check-update', root);
    if (upd)
      upd.addEventListener('click', async () => {
        upd.disabled = true;
        try {
          const info = await api.checkAppUpdate();
          if (info && info.available) announceUpdate(info);
          else toast(`You’re on the latest version (${(state.appInfo && state.appInfo.version) || ''})`, 'success', 2600);
        } catch (err) {
          toast(`Couldn’t check for updates: ${cleanErr(err)}`, 'error', 5000);
        } finally {
          upd.disabled = false;
          const note = $('#update-note', root);
          if (note) note.innerHTML = updateNote();
        }
      });
    const uninstall = $('#uninstall-app', root);
    if (uninstall)
      uninstall.addEventListener('click', async () => {
        const res = await confirmDialog({
          title: 'Uninstall Stashr?',
          text: 'Stashr will be removed from this computer. Your downloaded videos and music stay where they are.',
          checkbox: 'Also delete settings, library list and thumbnails',
          ok: 'Uninstall',
          danger: true,
        });
        if (!res) return;
        const out = await api.uninstall({ removeData: res.checked });
        if (out && out.message) toast(out.message, out.ok ? 'info' : 'error', 7000);
      });
    const reset = $('#reset-settings', root);
    if (reset)
      reset.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: 'Reset all settings?', text: 'Every option goes back to its default. Your library is kept.', ok: 'Reset' });
        if (!ok) return;
        state.settings = await api.resetSettings();
        applyAppearance();
        renderSettings();
        toast('Settings restored to defaults', 'success');
      });
  }

  /* ================================================================
     Keyboard shortcuts
     ================================================================ */
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') closeMenu();
    if (!mod) return;
    if (['1', '2', '3', ','].includes(e.key)) closePlayer();
    if (e.key === '1') setView('download');
    else if (e.key === '2') setView('library');
    else if (e.key === '3' || e.key === ',') setView('settings');
    else if (e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setView('download');
      urlInput.focus();
      urlInput.select();
    } else if (e.key.toLowerCase() === 'f' && state.view === 'library') {
      e.preventDefault();
      $('#lib-search').focus();
    } else if (e.key.toLowerCase() === 'v' && state.view === 'download' && document.activeElement !== urlInput && !e.target.closest('input, textarea')) {
      e.preventDefault();
      $('#paste-btn').click();
    }
  });

  /* ================================================================
     Boot
     ================================================================ */
  async function init() {
    hydrateIcons();
    const [settings, appInfo, jobs] = await Promise.all([api.getSettings(), api.appInfo(), api.listDownloads()]);
    state.settings = settings;
    state.appInfo = appInfo;
    document.body.classList.add(`platform-${appInfo.platform}`);
    applyAppearance();
    jobs.sort((a, b) => a.createdAt - b.createdAt).forEach(renderJob);
    updateQueueChrome();
    await Promise.all([refreshEngine(), loadLibrary()]);
    checkClipboard();
    updateNetwork();
    urlInput.focus();

    // Optional deep-links used by the preview/screenshot tooling
    const qp = new URLSearchParams(location.search);
    if (qp.get('view')) setView(qp.get('view'));
    if (api.isMock && qp.has('demo')) {
      urlInput.value = api.demoUrl;
      fetchInfo(api.demoUrl);
    }
  }

  init().catch((err) => {
    console.error(err);
    toast(`Failed to start: ${cleanErr(err)}`, 'error', 10000);
  });
})();
