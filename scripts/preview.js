// Browser preview of the interface with demo data (no Electron needed).
//   npm run preview   →   http://localhost:5173
// The demo backend (src/renderer/mock-api.js) is injected here, so it never ships in the app.
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'src', 'renderer');
const port = Number(process.env.PORT) || 5173;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

http
  .createServer((req, res) => {
    const name = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = name === '/' ? 'index.html' : name.replace(/^\/+/, '');
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    let body = fs.readFileSync(file);
    if (rel === 'index.html') body = Buffer.from(body.toString('utf8').replace('<script src="app.js"></script>', '<script src="mock-api.js"></script>\n  <script src="app.js"></script>'));
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  })
  .listen(port, '127.0.0.1', () => console.log(`Stashr interface preview: http://localhost:${port}`));
