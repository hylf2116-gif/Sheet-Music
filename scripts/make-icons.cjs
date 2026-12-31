// Renders every app icon and the share image from the logo paths in frontend/app/Logo.tsx.
// Run: node scripts/make-icons.cjs   (needs Google Chrome)
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const F = path.join(__dirname, '../frontend');
const src = fs.readFileSync(F + '/app/Logo.tsx', 'utf8');
const P = Object.fromEntries([...src.matchAll(/^ {2}(note|u|fold|ribbon|star): '([^']+)'/gm)].map(m => [m[1], m[2]]));
const mark = `<path d="${P.note}" fill="#ffc233"/><path d="${P.u}" fill="url(#u)"/><path d="${P.fold}" fill="#b9c1f0"/><path d="${P.ribbon}" fill="#ffc233"/><path d="${P.star}" fill="#ffc233"/>`;
const defs = '<defs><linearGradient id="u" x1=".3" y1="0" x2=".55" y2="1"><stop offset=".25" stop-color="#fff"/><stop offset="1" stop-color="#dfe1f7"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#12246a"/><stop offset="1" stop-color="#06123f"/></linearGradient></defs>';
// 96-unit square; the mark is centred on its own middle (77.2, 59.4)
const tile = (rx, k) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">${defs}<rect width="96" height="96" rx="${rx}" fill="url(#b)"/><g transform="translate(${(48 - 77.2 * k).toFixed(2)} ${(48 - 59.4 * k).toFixed(2)}) scale(${k})">${mark}</g></svg>`;
fs.writeFileSync(F + '/app/icon.svg', tile(21, 0.55));
const wave = 'M0 80C240 10 480 10 720 80S1200 150 1440 80V200H0Z';
const og = `<div style="width:1200px;height:630px;position:relative;overflow:hidden;background:linear-gradient(165deg,#071238,#0d1c54);font-family:-apple-system,'PingFang SC','Hiragino Sans GB',sans-serif;color:#fff">
<svg style="position:absolute;bottom:0;width:1200px;height:230px" viewBox="0 0 1440 200" preserveAspectRatio="none"><path d="${wave}" fill="#8296dc" opacity=".16"/></svg><svg style="position:absolute;bottom:0;width:1200px;height:120px;transform:scaleX(-1)" viewBox="0 0 1440 200" preserveAspectRatio="none"><path d="${wave}" fill="#6480f0" opacity=".4"/></svg>
<div style="position:absolute;left:90px;top:150px"><div style="font-size:92px;font-weight:700">Unino</div><div style="font-size:66px;font-weight:700;color:#ffc233;margin-top:14px">一起看谱上课</div><div style="font-size:30px;opacity:.8;margin-top:22px">Annotate music. Together.</div></div>
<svg style="position:absolute;right:80px;top:120px" width="430" viewBox="0 0 156 118">${defs}${mark}</svg></div>`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'icons-'));
for (const [file, w, h, html] of [
  ['public/icon-192.png', 192, 192, tile(21, 0.5)], ['public/icon-512.png', 512, 512, tile(21, 0.5)],
  ['public/icon-maskable-512.png', 512, 512, tile(0, 0.43)], ['app/apple-icon.png', 180, 180, tile(0, 0.5)],
  ['app/opengraph-image.png', 1200, 630, og]]) {
  const page = path.join(tmp, 'p.html');
  fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>*{margin:0}body{background:transparent}body>svg{display:block;width:${w}px;height:${h}px}</style>${html}`);
  // Chrome enforces a minimum window size, so take a big picture and crop it with sips
  const out = path.join(F, file);
  fs.rmSync(out, { force: true });
  spawnSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--user-data-dir=' + tmp + '/c', '--no-first-run', '--hide-scrollbars', '--default-background-color=00000000', `--window-size=${w},${h}`, '--screenshot=' + out, 'file://' + page], { timeout: 9000, stdio: 'ignore' });
  console.log(file, fs.existsSync(out) ? fs.statSync(out).size : 'MISSING');
}
fs.rmSync(tmp, { recursive: true, force: true });
