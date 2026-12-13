// Game website: upload HTML games, anyone can play them in the browser. No sign-in, no dependencies.
// Run:  ADMIN_PASSWORD=yourpassword node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os'), zlib = require('zlib');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const SITE = process.env.SITE_NAME || 'Game Shelf';
const MAX_BYTES = (Number(process.env.MAX_MB) || 500) * 1024 * 1024;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const D = { files: path.join(DATA, 'files'), games: path.join(DATA, 'games'), covers: path.join(DATA, 'covers') };
const INDEX = path.join(DATA, 'games.json');
Object.values(D).forEach((d) => fs.mkdirSync(d, { recursive: true }));

const MIME = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', xml: 'application/xml', glb: 'model/gltf-binary', data: 'application/octet-stream' };
const mimeOf = (f) => MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream';

const load = () => { try { return JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch { return []; } };
const save = (g) => fs.writeFileSync(INDEX, JSON.stringify(g, null, 2));
const authed = (req) => {
  if (!PASSWORD) return false;
  const a = Buffer.from(String(req.headers['x-password'] || '')), b = Buffer.from(PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
const dec = (v) => { try { return decodeURIComponent(v || ''); } catch { return ''; } };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Minimal zip extractor (stored + deflate). Finds index.html, extracts the folder it lives in.
function unzip(buf, dest) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not a valid zip file');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const files = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip file');
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const name = buf.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/');
    files.push({ name, method: buf.readUInt16LE(p + 10), csize: buf.readUInt32LE(p + 20), lho: buf.readUInt32LE(p + 42) });
    p += 46 + nl + xl + cl;
  }
  const real = files.filter((f) => !f.name.endsWith('/') && !/(^|\/)__MACOSX\//.test(f.name) && !path.basename(f.name).startsWith('._'));
  const idx = real.filter((f) => /(^|\/)index\.html?$/i.test(f.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  if (!idx) throw new Error('The zip needs an index.html file');
  const prefix = idx.name.replace(/index\.html?$/i, '');
  const root = path.resolve(dest);
  for (const f of real) {
    if (!f.name.startsWith(prefix)) continue;
    let rel = f.name.slice(prefix.length);
    if (/^index\.html?$/i.test(rel)) rel = 'index.html';
    const target = path.resolve(root, rel);
    if (!target.startsWith(root + path.sep)) continue;
    const o = f.lho, start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
    const raw = buf.subarray(start, start + f.csize);
    if (f.method !== 0 && f.method !== 8) throw new Error('Unsupported zip compression');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.method === 0 ? raw : zlib.inflateRawSync(raw));
  }
}

function playPage(g) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(g.title)} · ${esc(SITE)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html,body{height:100%;margin:0;background:#111;color:#eee;font:15px system-ui,sans-serif}
header{height:52px;display:flex;align-items:center;gap:10px;padding:0 12px;background:#1b1b1a;border-bottom:1px solid #333}
header strong{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
a,button{color:#eee;font:inherit;font-size:14px;background:#2b2b29;border:1px solid #444;border-radius:8px;padding:7px 11px;text-decoration:none;cursor:pointer}
iframe{display:block;width:100%;height:calc(100% - 53px);border:0;background:#fff}
</style></head><body>
<header><a href="/">← All games</a><strong>${esc(g.title)}</strong><button id="fs">Fullscreen</button><a href="/files/${g.id}">Download</a></header>
<iframe id="f" src="/g/${g.id}/" allow="fullscreen; gamepad; autoplay; clipboard-write" sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-popups allow-modals"></iframe>
<script>document.getElementById('fs').onclick=function(){var f=document.getElementById('f');(f.requestFullscreen||f.webkitRequestFullscreen).call(f)}</script>
</body></html>`;
}


// ---- PWA support: icons, manifest, service worker ----
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const iconCache = {};
function makeIcon(size) {
  if (iconCache[size]) return iconCache[size];
  const T = [[0.38, 0.28], [0.38, 0.72], [0.74, 0.5]];
  const inside = (x, y) => { const sg = (a, b) => (x - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (y - b[1]); const d1 = sg(T[0], T[1]), d2 = sg(T[1], T[2]), d3 = sg(T[2], T[0]); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let cov = 0;
      for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) if (inside((x + (sx + 0.5) / 2) / size, (y + (sy + 0.5) / 2) / size)) cov++;
      cov /= 4;
      const t = (x + y) / (2 * size), o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = Math.round((0xd9 + (0x6a - 0xd9) * t) * (1 - cov) + 255 * cov);
      raw[o + 1] = Math.round((0x53 + (0x4b - 0x53) * t) * (1 - cov) + 255 * cov);
      raw[o + 2] = Math.round((0x1e + (0xd8 - 0x1e) * t) * (1 - cov) + 255 * cov);
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return (iconCache[size] = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const customIcon = path.join(__dirname, 'icon.png'); // put your own 512x512 icon.png next to server.js to replace the default
const iconBuf = (size) => (fs.existsSync(customIcon) ? fs.readFileSync(customIcon) : makeIcon(size));
const MANIFEST = () => JSON.stringify({
  id: '/', name: SITE, short_name: SITE.slice(0, 12), description: 'Play games right in your browser.',
  start_url: '/', scope: '/', display: 'standalone', orientation: 'any', categories: ['games', 'entertainment'],
  background_color: '#161614', theme_color: '#d9531e',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});
const SW = `const C='shelf-v1';
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(['/'])).catch(()=>{}))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);if(u.origin!==location.origin)return;
  if(r.mode==='navigate'&&u.pathname==='/'){e.respondWith(fetch(r).then(x=>{const c=x.clone();caches.open(C).then(k=>k.put('/',c));return x}).catch(()=>caches.match('/')));}
});`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  let m;

  if (req.method === 'GET' && p === '/manifest.webmanifest') return send(res, 200, MANIFEST(), 'application/manifest+json');
  if (req.method === 'GET' && p === '/sw.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Service-Worker-Allowed': '/', 'Cache-Control': 'no-cache' }); return res.end(SW); }
  if (req.method === 'GET' && (m = p.match(/^\/icon-(192|512)\.png$/))) { const b = iconBuf(Number(m[1])); res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': b.length, 'Cache-Control': 'public, max-age=86400' }); return res.end(b); }

  if (req.method === 'GET' && p === '/') return send(res, 200, PAGE.replace(/__SITE__/g, esc(SITE)), 'text/html; charset=utf-8');

  if (req.method === 'GET' && p === '/api/games')
    return send(res, 200, load().map(({ id, title, desc, filename, size, created, cover }) => ({ id, title, desc, filename, size, created, cover: !!cover })));

  if (req.method === 'GET' && (m = p.match(/^\/play\/([a-f0-9]+)$/))) {
    const g = load().find((x) => x.id === m[1]);
    return g ? send(res, 200, playPage(g), 'text/html; charset=utf-8') : send(res, 404, 'Game not found', 'text/plain');
  }

  if (req.method === 'GET' && (m = p.match(/^\/g\/([a-f0-9]+)(\/.*)?$/))) {
    if (!m[2]) { res.writeHead(301, { Location: `/g/${m[1]}/` }); return res.end(); }
    const root = path.resolve(D.games, m[1]);
    let rel = dec(m[2].slice(1)); if (!rel || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', 'text/plain');
    res.writeHead(200, { 'Content-Type': mimeOf(file), 'Content-Length': fs.statSync(file).size });
    return fs.createReadStream(file).pipe(res);
  }

  if (req.method === 'GET' && (m = p.match(/^\/(files|cover)\/([a-f0-9]+)$/))) {
    const g = load().find((x) => x.id === m[2]);
    const name = g && (m[1] === 'files' ? g.stored : g.cover);
    const file = name && path.join(D[m[1] === 'files' ? 'files' : 'covers'], name);
    if (!file || !fs.existsSync(file)) return send(res, 404, { error: 'not found' });
    const h = { 'Content-Length': fs.statSync(file).size };
    if (m[1] === 'files') { h['Content-Type'] = 'application/octet-stream'; h['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(g.filename)}`; }
    else { h['Content-Type'] = mimeOf(file); h['Cache-Control'] = 'public, max-age=3600'; }
    res.writeHead(200, h);
    return fs.createReadStream(file).pipe(res);
  }

  if (req.method === 'POST' && (p === '/api/games' || /^\/api\/games\/[a-f0-9]+\/cover$/.test(p))) {
    if (!authed(req)) return send(res, 401, { error: PASSWORD ? 'Wrong password' : 'Server has no ADMIN_PASSWORD set' });
    const isCover = p !== '/api/games';
    const limit = isCover ? 10 * 1024 * 1024 : MAX_BYTES;
    if (Number(req.headers['content-length'] || 0) > limit) return send(res, 413, { error: 'File too large' });
    const filename = path.basename(dec(req.headers['x-filename'])) || (isCover ? 'cover.png' : 'game.html');
    const ext = path.extname(filename).toLowerCase().replace(/[^.\w]/g, '').slice(0, 10);
    const target = isCover ? load().find((x) => x.id === p.split('/')[3]) : null;
    if (isCover && !target) return send(res, 404, { error: 'not found' });
    if (isCover && !/^\.(png|jpe?g|gif|webp|svg)$/.test(ext)) return send(res, 400, { error: 'Cover must be an image' });
    if (!isCover && !/^\.(html?|zip)$/.test(ext)) return send(res, 400, { error: 'Upload an .html file or a .zip containing index.html' });

    const id = isCover ? target.id : crypto.randomBytes(6).toString('hex');
    const stored = id + (isCover ? '-' + Date.now() : '') + ext;
    const dest = path.join(isCover ? D.covers : D.files, stored);
    const out = fs.createWriteStream(dest);
    let size = 0, aborted = false;
    req.on('data', (c) => { size += c.length; if (size > limit && !aborted) { aborted = true; req.unpipe(out); out.destroy(); fs.unlink(dest, () => {}); send(res, 413, { error: 'File too large' }); } });
    req.pipe(out);
    out.on('error', () => { if (!aborted) send(res, 500, { error: 'Write failed' }); });
    out.on('finish', () => {
      if (aborted) return;
      const games = load();
      if (isCover) {
        const g = games.find((x) => x.id === id);
        if (g.cover) fs.unlink(path.join(D.covers, g.cover), () => {});
        g.cover = stored; save(games); return send(res, 200, { ok: true });
      }
      const gdir = path.join(D.games, id);
      try {
        fs.mkdirSync(gdir, { recursive: true });
        if (ext === '.zip') unzip(fs.readFileSync(dest), gdir);
        else fs.copyFileSync(dest, path.join(gdir, 'index.html'));
      } catch (err) {
        fs.rmSync(gdir, { recursive: true, force: true }); fs.unlink(dest, () => {});
        return send(res, 400, { error: err.message || 'Could not read the file' });
      }
      const title = dec(req.headers['x-title']).slice(0, 80) || filename.replace(/\.[^.]+$/, '');
      games.unshift({ id, title, desc: dec(req.headers['x-desc']).slice(0, 300), filename, stored, size, created: Date.now(), cover: '' });
      save(games);
      send(res, 200, { ok: true, id });
    });
    return;
  }

  if (req.method === 'DELETE' && (m = p.match(/^\/api\/games\/([a-f0-9]+)$/))) {
    if (!authed(req)) return send(res, 401, { error: 'Wrong password' });
    const games = load(), g = games.find((x) => x.id === m[1]);
    if (!g) return send(res, 404, { error: 'not found' });
    fs.unlink(path.join(D.files, g.stored), () => {});
    if (g.cover) fs.unlink(path.join(D.covers, g.cover), () => {});
    fs.rm(path.join(D.games, g.id), { recursive: true, force: true }, () => {});
    save(games.filter((x) => x.id !== g.id));
    return send(res, 200, { ok: true });
  }

  send(res, 404, { error: 'not found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n${SITE} is running. Share one of these links:`);
  console.log(`  This computer:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list) if (i.family === 'IPv4' && !i.internal) console.log(`  Other devices:   http://${i.address}:${PORT}  (same Wi-Fi)`);
  if (!PASSWORD) console.log('\n  WARNING: ADMIN_PASSWORD is not set, so nobody can upload. Start with:\n  ADMIN_PASSWORD=yourpassword node server.js');
});

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>__SITE__</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#d9531e"><link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png">
<style>
:root{--bg:#f6f5f1;--card:#fff;--ink:#1d1d1b;--mute:#6b6a64;--line:#e3e1d8;--acc:#d9531e;--accink:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#161614;--card:#222220;--ink:#f1efe8;--mute:#a09e94;--line:#34332f;--acc:#f07a47;--accink:#1a1a18;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1000px;margin:0 auto;padding:24px 16px 64px}h1{font-size:30px;margin:0 0 4px}.sub{color:var(--mute);margin:0 0 24px}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
.thumb{aspect-ratio:16/10;background:linear-gradient(135deg,var(--acc),#6a4bd8);display:flex;align-items:center;justify-content:center;font-size:44px;color:#fff;text-decoration:none}
.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.body{padding:12px 14px 14px;display:flex;flex-direction:column;gap:6px;flex:1}
.card h3{margin:0;font-size:17px;word-break:break-word}.card p{margin:0;color:var(--mute);font-size:14px;flex:1;word-break:break-word}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
button,a.btn{font:inherit;font-size:14px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:8px 12px;cursor:pointer;text-decoration:none}
.pri{background:var(--acc)!important;color:var(--accink)!important;border-color:var(--acc)!important;font-weight:600}.danger{color:#c0392b!important}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:24px;display:none}.panel.on{display:block}
label{display:block;font-size:13px;color:var(--mute);margin:10px 0 4px}
input[type=text],input[type=password]{width:100%;font:inherit;font-size:14px;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)}
.msg{font-size:13px;margin-top:8px;color:var(--mute)}.empty{color:var(--mute);padding:40px 0;text-align:center}
progress{width:100%;margin-top:8px;display:none}.dl{font-size:13px;color:var(--mute)}
</style></head><body><main>
<div class="top"><div><h1>🎮 __SITE__</h1><p class="sub">Pick a game and play it right in your browser.</p></div>
<button id="adminBtn">Admin</button></div>
<section class="panel" id="panel">
<label>Admin password</label><input type="password" id="pw" autocomplete="current-password">
<label>Title</label><input type="text" id="title" maxlength="80">
<label>Short description</label><input type="text" id="desc" maxlength="300">
<label>Game: an .html file, or a .zip with index.html for games with several files</label><input type="file" id="file" accept=".html,.htm,.zip">
<label>Cover image (optional)</label><input type="file" id="cover" accept="image/*">
<div class="row" style="margin-top:12px"><button class="pri" id="up">Upload</button><button id="close">Close</button></div>
<progress id="bar" max="1" value="0"></progress><div class="msg" id="msg"></div>
</section>
<div id="status" class="empty">Loading…</div><div class="grid" id="grid"></div>
</main><script>
var pw=document.getElementById('pw'),msg=document.getElementById('msg'),bar=document.getElementById('bar');
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function render(list){
  var g=document.getElementById('grid');g.textContent='';var s=document.getElementById('status');
  s.style.display=list.length?'none':'block';s.textContent='No games yet.';
  list.forEach(function(x){
    var c=el('div','card');
    var th=el('a','thumb');th.href='/play/'+x.id;
    if(x.cover){var im=el('img');im.src='/cover/'+x.id;im.alt='';im.loading='lazy';th.appendChild(im)}else th.textContent='🎮';
    c.appendChild(th);
    var b=el('div','body');b.appendChild(el('h3',0,x.title));b.appendChild(el('p',0,x.desc||''));
    var r=el('div','row');
    var p=el('a','btn pri','▶ Play');p.href='/play/'+x.id;r.appendChild(p);
    var d=el('a','dl','Download');d.href='/files/'+x.id;r.appendChild(d);
    var del=el('button','danger del','Delete');del.hidden=!pw.value;
    del.onclick=function(){
      if(!del.dataset.s){del.dataset.s=1;del.textContent='Confirm?';setTimeout(function(){delete del.dataset.s;del.textContent='Delete'},3000);return}
      fetch('/api/games/'+x.id,{method:'DELETE',headers:{'x-password':pw.value}}).then(function(r){if(r.ok)load();else msg.textContent='Wrong password.'})};
    r.appendChild(del);b.appendChild(r);c.appendChild(b);g.appendChild(c)})}
function load(){fetch('/api/games').then(function(r){return r.json()}).then(render).catch(function(){document.getElementById('status').textContent='Could not load games.'})}
document.getElementById('adminBtn').onclick=function(){document.getElementById('panel').classList.toggle('on')};
document.getElementById('close').onclick=function(){document.getElementById('panel').classList.remove('on')};
pw.addEventListener('input',function(){document.querySelectorAll('.del').forEach(function(b){b.hidden=!pw.value})});
function post(url,file,headers,onprog){return new Promise(function(ok,fail){
  var x=new XMLHttpRequest();x.open('POST',url);x.setRequestHeader('x-password',pw.value);x.setRequestHeader('x-filename',encodeURIComponent(file.name));
  Object.keys(headers||{}).forEach(function(k){x.setRequestHeader(k,encodeURIComponent(headers[k]))});
  if(onprog)x.upload.onprogress=function(e){if(e.lengthComputable)onprog(e.loaded/e.total)};
  x.onload=function(){var j={};try{j=JSON.parse(x.responseText)}catch(e){}x.status===200?ok(j):fail(new Error(j.error||'Upload failed'))};
  x.onerror=function(){fail(new Error('Upload failed'))};x.send(file)})}
document.getElementById('up').onclick=function(){
  var f=document.getElementById('file').files[0],cv=document.getElementById('cover').files[0],t=document.getElementById('title').value.trim();
  if(!pw.value){msg.textContent='Enter the admin password.';return}
  if(!f){msg.textContent='Choose a game file.';return}
  bar.style.display='block';bar.value=0;msg.textContent='Uploading…';
  post('/api/games',f,{'x-title':t||f.name.replace(/\\.[^.]+$/,''),'x-desc':document.getElementById('desc').value.trim()},function(v){bar.value=v})
    .then(function(j){return cv?post('/api/games/'+j.id+'/cover',cv):null})
    .then(function(){msg.textContent='Uploaded ✓';['title','desc','file','cover'].forEach(function(i){document.getElementById(i).value=''});load()})
    .catch(function(e){msg.textContent=e.message}).then(function(){bar.style.display='none'})};
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(function(){});
load();
</script></body></html>`;
