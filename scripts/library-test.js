// Checks folder import, offline thumbnails and edits on real files.
// Run: npx electron scripts/library-test.js <folder with media>
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Library } = require('../src/main/library');
const engine = require('../src/main/engine');

const dir = process.argv.find((a, i) => i > 1 && fs.existsSync(a) && fs.statSync(a).isDirectory());
app.whenReady().then(async () => {
  try {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'stashr-libtest-'));
    const lib = new Library(path.join(work, 'library.json'), path.join(work, 'thumbs'));
    const ffmpeg = engine.ffmpegPath({});
    const added = await lib.scanFolder(dir, ffmpeg);
    const again = await lib.scanFolder(dir, ffmpeg);
    console.log('scan added', added, '| rescan added', again);
    for (const i of lib.list()) {
      console.log(`- ${i.type} ${i.ext} "${i.title}" dur=${i.duration}s thumb=${i.thumbUrl.startsWith('file:') ? 'local' : 'none'} file=${i.fileUrl.startsWith('file:')}`);
    }
    const first = lib.list()[0];
    lib.update(first.id, { favorite: true, title: 'Renamed', position: 42, bogus: 1 });
    const u = lib.get(first.id);
    console.log('update ->', u.favorite, u.title, u.position, 'bogus' in u);
    lib.flush();
    app.quit();
  } catch (err) {
    console.error('FAILED:', err);
    app.exit(1);
  }
});
