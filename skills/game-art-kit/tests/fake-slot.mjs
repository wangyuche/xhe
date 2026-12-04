#!/usr/bin/env node
// 假的老虎機頁(離線測試 inventory.mjs 用,只聽 127.0.0.1):node fake-slot.mjs <port> <log>
//   /slot/        canvas 屬性固定 1280×720(CSS 撐滿視窗)。JS 依序載入並畫到 canvas 上(截圖看得到素材):
//                 背景 bg_dragon_palace.png(帶 ?v=3 query,滿版)、TexturePacker JSON(frames 為 hash)symbols.json + 圖集 symbols.png
//                 (dragon_gold.png 紅、sym_PearlHigh.png 藍,各畫兩次當滾輪上的符號)、Spine hero.atlas + hero.png(region tiger_claw;
//                 phoenixFeather 是 rotate: true)、Spine skeleton hero.json(動畫 tiger_claw_win 1.2 秒、idle 2 秒;symbols.json 另有 Pixi animations pearl_win 3 格)、lantern.jpg(只有 JPEG 檔頭,fetch 讀完 body,不畫)、spark.gif(1×1)、
//                 兩個按鈕 ui_spin_btn.png(圓形,右下)與 ui_turbo.png(方形,左下)、/slot/assets/sym?id=a 與 ?id=b(同路徑、query 不同的兩張 8×8)、橫長面板 ui_panel.png(300×100,邊框 8 px、中段素色,原尺寸畫在下方中央;九宮格項目);背景與符號是放大顯示(scale < 0.75 的情況);點擊 (100,100) 後才載入並畫 after_click.png(--click 測試);右上 (1230,40) 的「i」打開說明頁(賠率表 1/2、規則 2/2,再點一次換頁;只畫文字,給玩法規格的情境測試)
//   /adaptive/    canvas 屬性 = 視窗 × DPR(自適應),TexturePacker JSON(frames 為 array)ui.json + reel.png
//   /poll/        同 /slot/,另外每 150 ms 輪詢一次 JSON
//   /redirect     302 → http://localhost:<port>/slot/(主機名不同 = 別的主網域)
//   /noimg/       有 canvas、沒有任何圖
//   /missing      404
// 每個請求追加一行到 <log>(Host 與路徑)。
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [port, log] = process.argv.slice(2);
const { encodePng } = await import(join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'sprite.mjs'));
const png = (w, h, rgb, alpha = 255) => { const d = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = alpha; } return encodePng({ width: w, height: h, data: d }); };
// 圖集:左半紅、右半藍(兩個 frame 各 32×32)
const atlas = (() => { const w = 64, h = 32, d = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; d[o] = x < 32 ? 255 : 0; d[o + 2] = x < 32 ? 0 : 255; d[o + 3] = 255; } return encodePng({ width: w, height: h, data: d }); })();
const files = {
  '/slot/assets/bg_dragon_palace.png': ['image/png', png(160, 90, [30, 60, 90])],
  '/slot/assets/symbols.png': ['image/png', atlas],
  '/slot/assets/symbols.json': ['application/json', JSON.stringify({ frames: { 'dragon_gold.png': { frame: { x: 0, y: 0, w: 32, h: 32 }, rotated: false, sourceSize: { w: 32, h: 32 } }, 'sym_PearlHigh.png': { frame: { x: 32, y: 0, w: 32, h: 32 }, rotated: false, sourceSize: { w: 40, h: 40 } } }, meta: { image: 'symbols.png', size: { w: 64, h: 32 } }, animations: { pearl_win: ['sym_PearlHigh.png', 'dragon_gold.png', 'sym_PearlHigh.png'] } })],
  '/slot/assets/hero.png': ['image/png', png(48, 24, [0, 200, 0])],
  '/slot/assets/hero.atlas': ['text/plain', '\nhero.png\nsize: 48,24\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\ntiger_claw\n  rotate: false\n  xy: 0, 0\n  size: 24, 24\n  orig: 24, 24\n  offset: 0, 0\n  index: -1\nphoenixFeather\n  rotate: true\n  xy: 24, 0\n  size: 24, 24\n  orig: 24, 24\n  offset: 0, 0\n  index: -1\n'],
  // Spine skeleton JSON(只有動畫設定,沒有圖):tiger_claw_win 1.2 秒(中獎演出)、idle 2 秒;盤點只記名稱與長度
  '/slot/assets/hero.json': ['application/json', JSON.stringify({ skeleton: { spine: '4.1.00', width: 24, height: 24 }, bones: [{ name: 'root' }], slots: [{ name: 'claw', bone: 'root', attachment: 'tiger_claw' }],
    animations: { tiger_claw_win: { bones: { root: { scale: [{ time: 0 }, { time: 0.6, x: 1.2, y: 1.2 }, { time: 1.2 }] } } }, idle: { slots: { claw: { rgba: [{ time: 0, color: 'ffffffff' }, { time: 2, color: 'ffffffff' }] } } } } })],
  '/slot/assets/lantern.jpg': ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 50, 0, 70, 1, 1, 0x11, 0, 0xff, 0xd9])],
  '/slot/assets/spark.gif': ['image/gif', Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')],
  // 最小的 AVIF 檔頭(ftyp avif + ispe 寬高 24×16);瀏覽器解不出圖沒關係,盤點只看網路回應
  '/slot/assets/sym_avif.avif': ['image/avif', (() => { const ftyp = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypavif'), Buffer.from([0, 0, 0, 0])]); const ispe = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ispe'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 24, 0, 0, 0, 16])]); return Buffer.concat([ftyp, ispe]); })()],
  '/slot/assets/after_click.png': ['image/png', png(20, 20, [250, 250, 0])],
  '/slot/assets/ui_spin_btn.png': ['image/png', (() => { const w = 64, d = Buffer.alloc(w * w * 4); for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, r = Math.hypot(x - 31.5, y - 31.5); if (r < 30) { d[o] = 40; d[o + 1] = 180; d[o + 2] = 60; d[o + 3] = 255; } } return encodePng({ width: w, height: w, data: d }); })()],
  '/slot/assets/ui_turbo.png': ['image/png', png(48, 48, [200, 120, 0])],
  // 橫長面板(可九宮格拉伸):邊框 8 px 金色、中段素色深紅,原尺寸畫在畫面下方
  '/slot/assets/ui_panel.png': ['image/png', (() => { const w = 300, h = 100, d = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, edge = x < 8 || y < 8 || x >= w - 8 || y >= h - 8; d[o] = edge ? 220 : 120; d[o + 1] = edge ? 180 : 20; d[o + 2] = edge ? 40 : 20; d[o + 3] = 255; } return encodePng({ width: w, height: h, data: d }); })()],
  '/adaptive/assets/reel.png': ['image/png', png(100, 100, [90, 10, 10])],
  '/adaptive/assets/ui.json': ['application/json', JSON.stringify({ frames: [{ filename: 'btn_koi.png', frame: { x: 0, y: 0, w: 50, h: 50 }, rotated: false }], meta: { image: 'reel.png' } })],
};
const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;overflow:hidden;background:#123}</style></head><body>${body}</body></html>`;
const slot = page(`<canvas id="c" width="1280" height="720" style="width:100vw;height:100vh;display:block"></canvas><script>
const c = document.getElementById('c'), g = c.getContext('2d');
const load = (u) => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = u; });
(async () => {
  const bg = await load('assets/bg_dragon_palace.png?v=3'); if (bg) g.drawImage(bg, 0, 0, 1280, 720);
  const j = await (await fetch('assets/symbols.json')).json(); const sheet = await load('assets/' + j.meta.image);
  if (sheet) { let k = 0; for (const f of Object.values(j.frames)) for (let r = 0; r < 2; r++) { const x = 340 + (k % 4) * 150, y = 200 + Math.floor(k / 4) * 150; g.drawImage(sheet, f.frame.x, f.frame.y, f.frame.w, f.frame.h, x, y, 128, 128); k++; } }
  await (await fetch('assets/hero.atlas')).text(); await (await fetch('assets/hero.json')).json(); const hero = await load('assets/hero.png'); if (hero) g.drawImage(hero, 0, 0, 24, 24, 60, 220, 192, 192);
  await (await fetch('assets/lantern.jpg')).arrayBuffer(); await load('assets/spark.gif');
  const spin = await load('assets/ui_spin_btn.png'); if (spin) g.drawImage(spin, 1120, 560, 128, 128);
  const turbo = await load('assets/ui_turbo.png'); if (turbo) g.drawImage(turbo, 40, 600, 96, 96);
  const panel = await load('assets/ui_panel.png'); if (panel) g.drawImage(panel, 490, 600);
  await load('assets/sym?id=a'); await load('assets/sym?id=b'); await (await fetch('assets/sym_avif.avif')).arrayBuffer(); drawInfo(); // 假 AVIF 只有檔頭,用 fetch 讀(瀏覽器解碼失敗會丟掉 Image 的回應) // 同路徑、query 不同的兩張圖
})();
let clicked = false; c.addEventListener('click', async (e) => { if (!clicked && Math.abs(e.clientX - 100) < 5 && Math.abs(e.clientY - 100) < 5) { clicked = true; const i = await load('assets/after_click.png'); if (i) g.drawImage(i, 80, 80, 40, 40); } });
// 說明頁(玩法規格用):右上 (1230,40) 畫一個「i」;點它開第 1 頁賠率表,再點換第 2 頁(只畫文字,不載入圖)
function drawInfo() { g.fillStyle = '#fff'; g.beginPath(); g.arc(1230, 40, 22, 0, 7); g.fill(); g.fillStyle = '#123'; g.font = 'bold 28px sans-serif'; g.fillText('i', 1224, 50); } // 背景畫完後才畫(見上方載入流程最後)
const PAGES = [['PAYTABLE 1/2', '5 reels x 3 rows, 20 fixed lines, pays left to right, 3+ in a row', 'Dragon Gold   3: 10   4: 50   5: 200', 'Pearl         3: 5    4: 20   5: 100', 'Tiger Claw    3: 2    4: 5    5: 20', 'Payouts are multiples of the line bet'],
               ['RULES 2/2', 'WILD substitutes all symbols except SCATTER', '3 or more SCATTER anywhere = 10 free spins, all wins x2, can retrigger', 'Line bet 1-10, 10 levels; AUTO and TURBO available', 'Reels stop left to right; winning lines flash with the amount']];
let page = -1; c.addEventListener('click', (e) => { if (Math.hypot(e.clientX * 1280 / innerWidth - 1230, e.clientY * 720 / innerHeight - 40) > 24) return; page = (page + 1) % PAGES.length; g.fillStyle = '#000'; g.fillRect(140, 90, 1000, 540); g.fillStyle = '#fff'; g.font = '22px monospace'; PAGES[page].forEach((t, k) => g.fillText(t, 170, 150 + k * 60)); });
</script>`);
const adaptive = page(`<canvas id="c" style="width:100vw;height:100vh;display:block"></canvas><script>
const c = document.getElementById('c'); c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
fetch('assets/ui.json').then(r => r.json()).then(() => { const i = new Image(); i.src = 'assets/reel.png'; });
</script>`);
const noimg = page('<canvas width="800" height="600"></canvas>');

createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (log) appendFileSync(log, `${req.headers.host} ${u.pathname}\n`);
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  if (u.pathname === '/slot/' || u.pathname === '/slot/index.html') return send(200, 'text/html; charset=utf-8', slot);
  // /poll/:和 /slot/ 一樣,另外每 150 ms 輪詢一次 JSON(測盤點不會一直等新回應)
  if (u.pathname === '/poll/') return send(200, 'text/html; charset=utf-8', slot.replace('</script>', "setInterval(() => fetch('/slot/assets/symbols.json?t=' + Date.now()).then(r => r.json()), 150);</script>").replaceAll("'assets/", "'/slot/assets/"));
  if (u.pathname === '/adaptive/') return send(200, 'text/html; charset=utf-8', adaptive);
  if (u.pathname === '/noimg/') return send(200, 'text/html; charset=utf-8', noimg);
  if (u.pathname === '/redirect') { res.writeHead(302, { location: `http://localhost:${port}/slot/` }); return res.end(); }
  if (u.pathname === '/favicon.ico') return send(204, 'text/plain', '');
  if (u.pathname === '/slot/assets/sym') return send(200, 'image/png', png(8, 8, u.searchParams.get('id') === 'a' ? [10, 200, 10] : [200, 10, 200]));
  const f = files[u.pathname];
  if (f) return send(200, f[0], f[1]);
  send(404, 'text/plain', 'not found');
}).listen(Number(port), '127.0.0.1');
