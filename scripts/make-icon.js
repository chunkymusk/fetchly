// Renders build/icon.png (1024x1024) and docs/icon.png from the Stashr logo SVG.
// Run: npx electron scripts/make-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZE = 1024;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1fb58a"/>
      <stop offset="1" stop-color="#0a5a47"/>
    </linearGradient>
    <linearGradient id="card" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffd27a"/>
      <stop offset="1" stop-color="#f59e0b"/>
    </linearGradient>
    <linearGradient id="pocket" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#e6f4ef"/>
    </linearGradient>
    <radialGradient id="shine" cx=".25" cy=".15" r=".8">
      <stop offset="0" stop-color="#fff" stop-opacity=".28"/>
      <stop offset=".7" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <filter id="sh" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#04342c" flood-opacity=".35"/>
    </filter>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="116" fill="url(#bg)"/>
  <rect x="24" y="24" width="464" height="464" rx="116" fill="url(#shine)"/>
  <!-- video card tucked in the pocket, slightly tilted -->
  <g filter="url(#sh)" transform="rotate(-8 256 190)">
    <rect x="150" y="92" width="212" height="150" rx="30" fill="url(#card)"/>
    <path d="M236 132c-8-5-18 1-18 10v58c0 9 10 15 18 10l46-29c7.5-4.7 7.5-15.3 0-20z" fill="#0a5a47"/>
  </g>
  <!-- pocket (from the original sketch) with a smile -->
  <g filter="url(#sh)">
    <path d="M104 214h304v84c0 74-60 134-134 134h-36c-74 0-134-60-134-134z" fill="url(#pocket)"/>
  </g>
  <path d="M190 300q66 54 132 0" fill="none" stroke="#0a5a47" stroke-width="26" stroke-linecap="round"/>
</svg>`;

app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: SIZE, height: SIZE, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  let ready = false;
  win.webContents.on('did-finish-load', () => setTimeout(() => (ready = true), 600));
  let done = false;
  win.webContents.on('paint', (_e, _d, image) => {
    if (done || !ready) return;
    done = true;
    const png = image.resize({ width: SIZE, height: SIZE }).toPNG();
    for (const out of [path.join(__dirname, '..', 'build', 'icon.png'), path.join(__dirname, '..', 'docs', 'icon.png')]) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, png);
    }
    app.quit();
  });
  setInterval(() => win.webContents.invalidate(), 200);
  win.loadURL('data:text/html,' + encodeURIComponent(`<style>html,body{margin:0;background:transparent;overflow:hidden}</style>${svg}`));
});
