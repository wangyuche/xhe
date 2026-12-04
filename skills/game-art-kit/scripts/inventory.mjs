#!/usr/bin/env node
// game-art-kit:素材改風格第 1 步「盤點」。只用 Node 22 內建 fetch / WebSocket,透過 CDP 控制本機 Google Chrome headless。
// 用法:node inventory.mjs <網址> --out <tmp>/inv [--wait 15] [--click x,y[@秒]]... [--mobile] [--load-timeout 30]
//   - 拋棄式 profile:--user-data-dir=<out>/chrome、--disk-cache-size=1(不用使用者的 profile / cookie),結束時(含錯誤、SIGINT / SIGTERM / SIGHUP)
//     關 Chrome(整個程序群組)並刪掉 <out>/chrome。
//   - 兩種視窗各載入一次:桌面 1280×720 與 1920×1080(--mobile:390×844 與 430×932,DPR 3、觸控);
//     第一個視窗在 5 秒、--wait 的一半、--wait 各截一張 <out>/shot-<n>.png(從導覽開始算);--click x,y[@秒] 可多個:第一次截圖後依序點(每點完等 @秒,預設 1 秒;例如進入遊戲要載入時 --click 640,600@10),
//     點完後剩下的截圖時間從點完起算;第二個視窗只記 canvas 尺寸(等 --wait 的一半,至少 3 秒)、不截圖。
//   - 記主 canvas(面積最大的 <canvas>,含同源 iframe):width / height 屬性、clientWidth / clientHeight、devicePixelRatio;兩個視窗屬性尺寸不同 → adaptive_canvas: true。
//   - 記每個圖片回應:網址(去掉 query 與 #)、MIME、位元組數、像素寬高(從檔頭讀 PNG / JPEG / WebP / GIF)、sha256、PNG 另有 pixel_sha256(像素雜湊);
//     圖集:TexturePacker / Pixi spritesheet JSON(frames 為 hash 或 array,另支援 textures[])、Spine .atlas(region 的 size / bounds、orig / offsets);
//     frame 的 sha256 = 從圖集 PNG 裁出該區的像素雜湊(rotated 的不算)。回應內容只在記憶體,不寫檔。
//   - 動畫設定(只記名稱與長度,不存原圖):Spine skeleton JSON 的 animations(名稱、秒數)、Pixi spritesheet 的 animations(名稱、格數)、
//     圖集裡同名 + 連號、尺寸一樣、≥ 4 張的 frame(序列;symbol_01、L1、win_line_01 這類靜態編號圖不算);名稱像中獎演出(win / hit / celebrate / payout / highlight)標 win_like → animations[]。
//   - 輸出 <out>/inventory.json;stdout 一行 JSON 摘要。
// 結束碼:0 成功;2 用法 / 找不到 Chrome;3 打不開(主文件不是 200、轉到別的網站(去掉 www. 後不是起始主機或它的子網域;IP 只比完全相同)、載入逾時、導覽失敗);
//        4 沒抓到任何點陣圖(素材在加密包 / WebGL 壓縮貼圖等)。
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { decodePng } from './sprite.mjs';
import { pixelHash, animationsFrom, atlasSequences, animSummary } from './stems.mjs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const USAGE = '用法:node inventory.mjs <網址> --out <目錄> [--wait 15] [--click x,y[@秒]]... [--mobile] [--load-timeout 30]';
const usage = (m) => { console.error(`錯誤:${m}\n${USAGE}`); process.exit(2); };

// ---------- 參數 ----------
const argv = process.argv.slice(2);
let url = null, outArg = null, wait = 15, mobile = false, loadTimeout = 30; const clicks = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const val = () => argv[++i] ?? usage(`${a} 缺值`);
  if (a === '--out') outArg = val();
  else if (a === '--wait') { wait = Number(val()); if (!(Number.isFinite(wait) && wait >= 1 && wait <= 120)) usage('--wait 要是 1–120 秒'); }
  else if (a === '--load-timeout') { loadTimeout = Number(val()); if (!(Number.isFinite(loadTimeout) && loadTimeout >= 1 && loadTimeout <= 120)) usage('--load-timeout 要是 1–120 秒'); }
  else if (a === '--click') { const m = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)(?:@(\d+(?:\.\d+)?))?$/.exec(val()); if (!m) usage('--click 要是 x,y 或 x,y@秒(CSS 像素;@秒 = 點完後等幾秒再點下一個,0.5–60,預設 1)'); const g = m[3] != null ? +m[3] : 1; if (!(g >= 0.5 && g <= 60)) usage('--click 的 @秒 要是 0.5–60'); clicks.push([+m[1], +m[2], g]); }
  else if (a === '--mobile') mobile = true;
  else if (a.startsWith('--')) usage(`未知參數:${a}`);
  else if (!url) url = a;
  else usage(`多餘參數:${a}`);
}
if (!url) usage('缺網址');
if (!outArg) usage('缺 --out');
let startUrl; try { startUrl = new URL(url); } catch { usage(`網址不合法:${url}`); }
if (!/^https?:$/.test(startUrl.protocol)) usage('只接受 http / https 網址');
if (!existsSync(CHROME)) { console.error(`錯誤:找不到 Google Chrome:${CHROME}(可用 CHROME_PATH 指定)`); process.exit(2); }

const out = resolve(outArg);
// --out 要是新的或空的目錄:打錯路徑時不會動到別的東西(profile 只刪自己建的)
if (existsSync(out) && !statSync(out).isDirectory()) { console.error(`錯誤:--out ${out} 已存在而且不是目錄`); process.exit(2); }
if (existsSync(out) && readdirSync(out).length) { console.error(`錯誤:--out ${out} 已存在且不是空目錄;請給新的暫存目錄(例如 <tmp>/inv)`); process.exit(2); }
mkdirSync(out, { recursive: true });
const profile = join(out, 'chrome');
mkdirSync(profile);
const VIEWPORTS = mobile ? [[390, 844], [430, 932]] : [[1280, 720], [1920, 1080]];
const mainHost = (h) => String(h).toLowerCase().replace(/^www\./, '');
// 同一個網站:主機名相同,或一方是另一方的子網域(example.com ↔ m.example.com / game.example.com);IP 只比完全相同
// 只允許起始主機本身或它的子網域(m.example.com);轉到上層網域(foo.github.io → github.io)算別的網站
const sameSite = (host, start) => host === start || (!/^[\d.]+$|:/.test(host + start) && host.endsWith('.' + start));
const startHost = mainHost(startUrl.hostname);
const stripQuery = (u) => { try { const x = new URL(u); x.search = ''; x.hash = ''; return x.href; } catch { return u; } };

const result = { version: 1, url, final_url: null, http: null, mobile, wait, clicks, captured_at: new Date().toISOString(), viewports: [], adaptive_canvas: null, shots: [], images: [], atlases: [], animations: [], errors: [] };

// ---------- Chrome 生命週期 ----------
let chrome = null, ws = null, finished = false;
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function killChromeSync() {
  try { ws?.close(); } catch { /* */ }
  if (chrome?.pid) { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* */ } try { chrome.kill('SIGKILL'); } catch { /* */ } }
}
function removeProfileSync() {
  for (let i = 0; i < 40; i++) {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome 還在寫 */ }
    if (!existsSync(profile)) return true;
    sleepSync(150);
  }
  return !existsSync(profile);
}
async function shutdown() {
  try { ws?.close(); } catch { /* */ }
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    const exited = new Promise(r => chrome.once('exit', r));
    try { process.kill(-chrome.pid, 'SIGTERM'); } catch { /* */ }
    const t = await Promise.race([exited.then(() => true), new Promise(r => setTimeout(() => r(false), 3000))]);
    if (!t) { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* */ } await Promise.race([exited, new Promise(r => setTimeout(r, 2000))]); }
  }
  // 主程序結束後,同一程序群組裡還在寫 profile 的子程序(GPU / utility)也一併結束,再刪 profile
  if (chrome?.pid) { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* 已全部結束 */ } }
  if (!removeProfileSync()) result.errors.push('cleanup: 刪不掉 Chrome profile 目錄');
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { killChromeSync(); removeProfileSync(); process.exit(sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143); });

let finishing = null;
function finish(code) { if (!finishing) finishing = doFinish(code); return finishing; }
async function doFinish(code) {
  finished = true;
  clearTimeout(hard);
  await shutdown();
  result.exit = code;
  writeFileSync(join(out, 'inventory.json'), JSON.stringify(result, null, 1) + '\n');
  const frames = result.atlases.reduce((s, a) => s + a.frames.length, 0);
  console.log(JSON.stringify({ ok: code === 0, exit: code, inventory: join(out, 'inventory.json'), final_url: result.final_url, http: result.http, shots: result.shots.map(s => s.file), images: result.images.length, atlases: result.atlases.length, frames, ...(({ animations, win_like, binary }) => ({ animations, win_like, spine_binary: binary }))(animSummary(result.animations)), canvas: result.viewports.map(v => v.canvas), adaptive_canvas: result.adaptive_canvas, errors: result.errors }));
  process.exit(code);
}
class Exit extends Error { constructor(code, m) { super(m); this.exitCode = code; } }
const hard = setTimeout(async () => { result.errors.push('timeout: 整體逾時'); if (finished) return; await Promise.race([Promise.allSettled(bodyJobs), new Promise(r => setTimeout(r, 5000))]); try { collect(); } catch { /* */ } finish(3); }, (wait * 2 + loadTimeout * 2 + 60 + Math.ceil(clicks.reduce((t, c) => t + c[2] + 0.5, 0))) * 1000);

// ---------- 圖檔頭 ----------
function imageInfo(b) {
  try {
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (b.length >= 10 && b.toString('ascii', 0, 3) === 'GIF') return { format: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const t = b.toString('ascii', 12, 16);
      if (t === 'VP8X') return { format: 'webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
      if (t === 'VP8L') { const v = b.readUInt32LE(21); return { format: 'webp', width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
      if (t === 'VP8 ') return { format: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    }
    // AVIF(ISOBMFF:ftyp 品牌 avif / avis,寬高在 ispe box)— stack-pixi 這類遊戲在 Chrome 只載入 .avif
    if (b.length >= 16 && b.toString('ascii', 4, 8) === 'ftyp' && /avi[fs]/.test(b.toString('ascii', 8, Math.min(b.length, 8 + b.readUInt32BE(0))))) {
      // 可能有多個 ispe(主圖、縮圖、alpha):取面積最大的當主圖尺寸
      // 只在 mdat(壓縮後的影像資料)之前找,避免資料裡剛好出現 'ispe' 這 4 個位元組
      const mdat = b.indexOf('mdat'), lim = mdat > 0 ? mdat : b.length;
      let best = null; for (let k = b.indexOf('ispe'); k > 0 && k + 16 <= lim; k = b.indexOf('ispe', k + 4)) { const w = b.readUInt32BE(k + 8), h = b.readUInt32BE(k + 12); if (!best || w * h > best.width * best.height) best = { width: w, height: h }; }
      if (best) return { format: 'avif', ...best };
      return { format: 'avif', width: 0, height: 0 };
    }
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { format: 'jpeg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch { /* 截斷 */ }
  return null;
}

// ---------- 圖集 ----------
function texturePacker(obj, jsonUrl) {
  const sheets = Array.isArray(obj?.textures) ? obj.textures.map(t => ({ image: t.image, frames: t.frames })) : [{ image: obj?.meta?.image, frames: obj?.frames }];
  const res = [];
  for (const s of sheets) {
    if (!s.frames || typeof s.frames !== 'object' || !s.image) continue;
    const list = Array.isArray(s.frames) ? s.frames.map(f => [f.filename, f]) : Object.entries(s.frames);
    const frames = [];
    for (const [name, f] of list) {
      const fr = f?.frame; if (!name || !fr || !(fr.w > 0 && fr.h > 0)) continue;
      const rotated = !!f.rotated;
      frames.push({ name: String(name), width: f.sourceSize?.w ?? fr.w, height: f.sourceSize?.h ?? fr.h, frame_width: fr.w, frame_height: fr.h, x: fr.x, y: fr.y, rotated });
    }
    if (frames.length) { let image, image_key; try { const x = new URL(s.image, jsonUrl); x.hash = ''; image_key = x.href; image = stripQuery(x.href); } catch { image = null; image_key = null; } res.push({ url: stripQuery(jsonUrl), kind: 'texturepacker', image, image_key, frames }); }
  }
  return res;
}
function spineAtlas(text, atlasUrl) {
  const pages = []; let page = null, region = null, expectPage = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { expectPage = true; region = null; continue; }
    const c = line.indexOf(':');
    if (c < 0) {
      if (expectPage || !page) { page = { name: line, regions: [] }; pages.push(page); region = null; expectPage = false; }
      else { region = { name: line }; page.regions.push(region); }
      continue;
    }
    (region ?? page ?? {})[line.slice(0, c).trim()] = line.slice(c + 1).split(',').map(s => s.trim());
  }
  const res = [];
  for (const p of pages) {
    const frames = [];
    for (const r of p.regions) {
      const n = (a, i) => Number(a?.[i]);
      let x, y, w, h;
      if (r.bounds) [x, y, w, h] = [0, 1, 2, 3].map(i => n(r.bounds, i)); else { x = n(r.xy, 0); y = n(r.xy, 1); w = n(r.size, 0); h = n(r.size, 1); }
      if (!(w > 0 && h > 0)) continue;
      const rot = r.rotate?.[0]; const rotated = !!rot && rot !== 'false' && rot !== '0';
      const ow = r.orig ? n(r.orig, 0) : r.offsets ? n(r.offsets, 2) : w, oh = r.orig ? n(r.orig, 1) : r.offsets ? n(r.offsets, 3) : h;
      // Spine 3 的 rotate: true 時 size 是旋轉前的尺寸,在圖集上佔 h×w;Spine 4 的 bounds 也是旋轉前的尺寸
      const idx = n(r.index, 0); // 同名 region 的序列編號(-1 = 不是序列)
      frames.push({ name: r.name, width: ow > 0 ? ow : w, height: oh > 0 ? oh : h, frame_width: w, frame_height: h, x, y, rotated, ...(Number.isInteger(idx) && idx >= 0 ? { index: idx } : {}) });
    }
    if (frames.length) { let image, image_key; try { const x = new URL(p.name, atlasUrl); x.hash = ''; image_key = x.href; image = stripQuery(x.href); } catch { image = null; image_key = null; } res.push({ url: stripQuery(atlasUrl), kind: 'spine', image, image_key, frames }); }
  }
  return res;
}
const looksSpine = (u, text) => /\.atlas(\.txt)?$/i.test(new URL(u).pathname) || (/^\s*\S+\.(png|jpe?g|webp)\s*$/im.test(text) && /^\s*(size|bounds|xy)\s*:/m.test(text) && /^\s*(filter|format|pma|repeat)\s*:/m.test(text));

// ---------- CDP ----------
let msgId = 0; const pending = new Map(); const listeners = new Set();
// 每個 CDP 呼叫 30 秒沒回應 → 結束碼 3(Chrome 卡住,例如 HOME 不是真的使用者目錄)
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++msgId;
  const t = setTimeout(() => { pending.delete(i); rej(new Exit(3, `chrome: CDP ${method} 30 秒沒有回應`)); }, 30000);
  pending.set(i, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); ws.send(JSON.stringify({ id: i, method, params }));
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const responses = new Map(); // requestId → {url, mime, status, type}
const bodies = new Map(); // 去 query 的網址 → {buf, mime, kind}
const bodyJobs = [];
// 等到沒有新的回應內容要讀(晚到的 loadingFinished 也會推進 bodyJobs):重複 allSettled 直到長度不再增加
// 最多等 10 秒:一直在輪詢 / 重載的頁面不會讓盤點等到整體逾時;之後新到的回應不再收
let bodiesClosed = false;
async function settleBodies() { const end = Date.now() + 10_000; let n = -1; while (n !== bodyJobs.length && Date.now() < end) { n = bodyJobs.length; await Promise.race([Promise.allSettled(bodyJobs), sleep(Math.max(0, end - Date.now()))]); await sleep(300); } bodiesClosed = true; await Promise.race([Promise.allSettled(bodyJobs), sleep(2000)]); }
let docEvents = [], loaded = false; // 主文件事件:Page.navigate 回覆前就可能到,先全收再依 loaderId 篩

function onEvent(m) {
  const p = m.params;
  if (m.method === 'Network.requestWillBeSent') {
    if (p.type === 'Document' && p.redirectResponse) { docEvents.push({ loaderId: p.loaderId, url: p.redirectResponse.url, status: p.redirectResponse.status, redirect: true }); docEvents.push({ loaderId: p.loaderId, url: p.request.url, status: null, redirect: true }); }
  } else if (m.method === 'Network.responseReceived') {
    const r = p.response;
    if (p.type === 'Document') docEvents.push({ loaderId: p.loaderId, url: r.url, status: r.status });
    // data: 內嵌的圖(打包工具把小圖示 inline):直接從網址解碼內容(沒有檔名詞幹,但有指紋)
    if (/^data:image\//i.test(r.url)) { const m2 = /^data:([^;,]+)(;base64)?,(.*)$/is.exec(r.url); if (m2) { try { const buf = m2[2] ? Buffer.from(m2[3], 'base64') : Buffer.from(decodeURIComponent(m2[3]), 'utf8'); const key = `data:${m2[1].toLowerCase()}#${createHash('sha256').update(buf).digest('hex').slice(0, 12)}`; if (!bodies.has(key)) bodies.set(key, { buf, mime: m2[1].toLowerCase(), kind: 'image' }); } catch { /* */ } } }
    else if (/^blob:/i.test(r.url) && (p.type === 'Image' || /^image\//.test(String(r.mimeType)))) { if (!result.errors.includes('blob: 有 blob: 網址的圖沒有盤點(內容拿不到)')) result.errors.push('blob: 有 blob: 網址的圖沒有盤點(內容拿不到)'); }
    if (/^https?:/.test(r.url)) responses.set(p.requestId, { url: r.url, mime: String(r.mimeType || '').toLowerCase(), status: r.status, type: p.type });
  } else if (m.method === 'Network.loadingFinished') {
    const r = responses.get(p.requestId); if (!r || r.status < 200 || r.status >= 300) return;
    const path = new URL(r.url).pathname.toLowerCase();
    const isImg = r.type === 'Image' || r.mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif)$/.test(path);
    const isJson = r.mime.includes('json') || path.endsWith('.json');
    // Spine 二進位骨架:讀不到動畫名稱,只記有這個檔(agent 依畫面判斷哪些符號有中獎動畫)
    if (/\.skel(\.bytes)?$/.test(path) && !result.animations.some(a => a.url === stripQuery(r.url))) { result.animations.push({ kind: 'spine-binary', url: stripQuery(r.url), animations: [] }); return; }
    const isText = /\.atlas(\.txt)?$/.test(path) || (r.mime.startsWith('text/') && !/html|css|javascript/.test(r.mime) && !r.type?.match(/Document|Stylesheet|Script/));
    if (!isImg && !isJson && !isText) return;
    if (p.encodedDataLength > 64 * 1024 * 1024 || bodiesClosed) return;
    bodyJobs.push(send('Network.getResponseBody', { requestId: p.requestId }).then((b) => {
      const buf = Buffer.from(b.body, b.base64Encoded ? 'base64' : 'utf8');
      // 以完整網址(含 query,去掉 #)為鍵:/img?id=wild 與 /img?id=scatter 是不同的圖;輸出時才去掉 query
      let key = r.url; try { const x = new URL(r.url); x.hash = ''; key = x.href; } catch { /* */ }
      if (!bodies.has(key)) bodies.set(key, { buf, mime: r.mime, kind: isImg ? 'image' : 'text' });
    }).catch((e) => { result.errors.push(`body: ${stripQuery(r.url)}:${e.message}`); }));
  } else if (m.method === 'Page.loadEventFired') loaded = true;
}

async function navigate(vp, idx) {
  const [w, h] = vp;
  await send('Emulation.setDeviceMetricsOverride', mobile ? { width: w, height: h, deviceScaleFactor: 3, mobile: true } : { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  docEvents = []; loaded = false;
  const t0 = Date.now();
  const nav = await send('Page.navigate', { url });
  if (nav.errorText) { checkDocs(idx, nav.loaderId, false); throw new Exit(3, `navigate: ${nav.errorText}`); }
  while (!loaded && Date.now() - t0 < loadTimeout * 1000) await sleep(100);
  if (!loaded) { checkDocs(idx, nav.loaderId, false); throw new Exit(3, `load: ${loadTimeout} 秒內沒有載入完成`); }
  checkDocs(idx, nav.loaderId, true);
  return t0;
}
// 主文件(含 3xx 轉址的每一站)不能離開原本的主網域;最後一站要 200。requireOk = false 時只檢查轉址(導覽失敗時先找出是不是轉址造成的)
function checkDocs(idx, loaderId, requireOk) {
  const mainDocs = docEvents.filter(d => d.loaderId === loaderId);
  const last = mainDocs.filter(d => !d.redirect).at(-1) ?? mainDocs.at(-1);
  if (idx === 0) { result.http = last?.status ?? null; result.final_url = last?.url ?? null; }
  for (const d of mainDocs) {
    let host; try { host = mainHost(new URL(d.url).hostname); } catch { continue; }
    if (!sameSite(host, startHost)) throw new Exit(3, `redirect: 轉到別的主網域 ${host}(原本 ${startHost})`);
  }
  if (!requireOk) return;
  if (!last) throw new Exit(3, 'http: 沒收到主文件的回應');
  if (last.status !== 200) throw new Exit(3, `http: 主文件回應 ${last.status}`);
}
const MEASURE = `(() => { const docs = [document]; for (const f of document.querySelectorAll('iframe')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  let best = null, count = 0; for (const d of docs) for (const c of d.querySelectorAll('canvas')) { count++; const a = c.clientWidth * c.clientHeight; if (!best || a > best.a) best = { a, width: c.width, height: c.height, clientWidth: c.clientWidth, clientHeight: c.clientHeight }; }
  return JSON.stringify({ canvas: best && { width: best.width, height: best.height, clientWidth: best.clientWidth, clientHeight: best.clientHeight }, canvases: count, devicePixelRatio: devicePixelRatio, innerWidth: innerWidth, innerHeight: innerHeight, href: location.href }); })()`;
async function measure(vp) {
  const r = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
  const m = JSON.parse(r.result.value);
  let host = null; try { host = mainHost(new URL(m.href).hostname); } catch { /* about:blank 等 */ }
  if (/^https?:/.test(m.href) && !sameSite(host, startHost)) throw new Exit(3, `redirect: 頁面轉到別的主網域 ${host}(原本 ${startHost})`);
  result.viewports.push({ width: vp[0], height: vp[1], mobile, devicePixelRatio: m.devicePixelRatio, canvas: m.canvas, canvases: m.canvases, innerWidth: m.innerWidth, innerHeight: m.innerHeight });
}
async function shot(n) {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const file = join(out, `shot-${n}.png`); writeFileSync(file, Buffer.from(s.data, 'base64'));
  result.shots.push({ n, file: `shot-${n}.png`, at_ms: null });
  return file;
}
async function click([x, y]) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(80);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

// 把收集到的回應整理成 images / atlases(回應內容只在記憶體)
let collected = false; // 整體逾時與主流程都可能呼叫:只整理一次
function collect() {
  if (collected) return; collected = true;
  const seen = new Set();
  for (const [u, b] of bodies) {
    if (b.kind !== 'image') continue;
    const info = imageInfo(b.buf); if (!info) continue;
    const sha256 = createHash('sha256').update(b.buf).digest('hex');
    // 同一張圖用不同網址載入:指紋只記一次,但每個網址都記進 aliases(原檔名詞幹要全部收)
    const dup = result.images.find(x => x.sha256 === sha256);
    if (dup) { const su = stripQuery(u); if (su !== dup.url && !(dup.aliases ??= []).includes(su)) dup.aliases.push(su); continue; }
    seen.add(sha256);
    const im = { url: u.startsWith('data:') ? `data:${b.mime}` : stripQuery(u), mime: b.mime, bytes: b.buf.length, format: info.format, width: info.width, height: info.height, sha256 };
    if (info.format === 'png') { try { im.pixel_sha256 = pixelHash(decodePng(b.buf)); } catch { /* interlace 等不支援 */ } }
    result.images.push(im);
  }
  const atlasStart = result.atlases.length;
  for (const [u, b] of bodies) {
    if (b.kind !== 'text') continue;
    const text = b.buf.toString('utf8');
    let found = [];
    if (/^\s*[{[]/.test(text)) { try { const obj = JSON.parse(text); found = texturePacker(obj, u); const an = animationsFrom(obj, stripQuery(u)); if (an) result.animations.push(an); } catch { /* 不是圖集 JSON */ } }
    else if (looksSpine(stripQuery(u), text)) found = spineAtlas(text, u);
    for (const a of found) {
      // 先用含 query 的完整網址找(symbols.png?v=1 與 ?v=2 是不同的頁);找不到才退回去掉 query 的比對
      // 圖集 JSON 帶的 query(例如 ?v=2)也試著套到圖片網址;都找不到時,去掉 query 後相同的若有多個版本就不猜(不算 frame 雜湊)
      const withJsonQuery = (() => { try { const j = new URL(u), x = new URL(a.image_key); if (!x.search && j.search) { x.search = j.search; return x.href; } } catch { /* */ } return null; })();
      const sameStripped = [...bodies].filter(([k, v]) => v.kind === 'image' && stripQuery(k) === a.image);
      const page = a.image ? (bodies.get(a.image_key) ?? (withJsonQuery && bodies.get(withJsonQuery)) ?? (sameStripped.length === 1 ? sameStripped[0][1] : null) ?? null) : null;
      let img = null; if (page && imageInfo(page.buf)?.format === 'png') { try { img = decodePng(page.buf); } catch { img = null; } }
      a.image_loaded = !!page;
      for (const f of a.frames) {
        if (!img || f.rotated || !(f.x >= 0 && f.y >= 0 && f.x + f.frame_width <= img.width && f.y + f.frame_height <= img.height)) continue;
        const crop = { width: f.frame_width, height: f.frame_height, data: Buffer.alloc(f.frame_width * f.frame_height * 4) };
        for (let y = 0; y < f.frame_height; y++) img.data.copy(crop.data, y * f.frame_width * 4, ((f.y + y) * img.width + f.x) * 4, ((f.y + y) * img.width + f.x + f.frame_width) * 4);
        f.sha256 = pixelHash(crop);
      }
      result.atlases.push(a);
    }
  }
  // 同一圖集網址的各頁合併後再找序列(multipack 的序列分在不同頁)
  for (const seq of atlasSequences(result.atlases.slice(atlasStart))) result.animations.push(seq);
}

// ---------- 主流程 ----------
try {
  chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--disk-cache-size=1', '--disable-crash-reporter', '--disable-breakpad',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--disable-component-update', '--disable-default-apps', '--disable-domain-reliability', '--no-pings', '--disable-client-side-phishing-detection',
    '--disable-features=IsolateOrigins,site-per-process,Translate,OptimizationHints,MediaRouter',
    '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--mute-audio', 'about:blank',
  ], { stdio: 'ignore', detached: true });
  chrome.on('error', (e) => { result.errors.push(`chrome: ${e.message}`); });
  const portFile = join(profile, 'DevToolsActivePort');
  let port;
  for (let i = 0; i < 150 && !port; i++) { if (existsSync(portFile)) port = readFileSync(portFile, 'utf8').split('\n')[0].trim(); if (!port) await sleep(100); }
  if (!port) throw new Exit(3, 'chrome: Chrome 沒有開出 DevTools 埠');
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(30000) })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Exit(3, 'chrome: CDP WebSocket 連線失敗')); });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
    else if (msg.method) { try { onEvent(msg); } catch (e) { result.errors.push(`event: ${e.message}`); } }
  };
  await send('Page.enable'); await send('Network.enable', { maxResourceBufferSize: 64 * 1024 * 1024, maxTotalBufferSize: 512 * 1024 * 1024 }); await send('Runtime.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  // 視窗 1:截圖 + 點擊
  const t0 = await navigate(VIEWPORTS[0], 0);
  // 三張截圖:等待夠長時在 5 秒、一半、最後;等待 ≤ 10 秒時平均分成三等分(才不會因為重複時間點只剩兩張)
  const times = wait > 10 ? [5, wait / 2, wait] : [wait / 3, (2 * wait) / 3, wait];
  // 點擊之後的截圖:從點完那一刻起,照原本和第一張的間隔(例如 5 / 7.5 / 15 秒 → 點完後 2.5 / 10 秒)
  let base = t0, shift = 0, n = 0;
  for (const t of times) {
    const due = base + (t - shift) * 1000; while (Date.now() < due) await sleep(Math.min(200, due - Date.now()));
    await shot(++n); result.shots.at(-1).at_ms = Date.now() - t0;
    if (n === 1 && clicks.length) {
      const c0 = Date.now();
      for (const c of clicks) { await click(c); await sleep(c[2] * 1000); }
      base = Date.now(); shift = times[0]; void c0; // 點完後剩下的截圖時間從點完起算
    }
  }
  await measure(VIEWPORTS[0]);
  // 視窗 2:只記 canvas 尺寸
  await navigate(VIEWPORTS[1], 1);
  await sleep(Math.max(3, wait / 2) * 1000);
  await measure(VIEWPORTS[1]);
  const [c1, c2] = result.viewports.map(v => v.canvas);
  // 任一個視窗量不到 canvas → 無法判定(null),agent 走依截圖估算 + scale_estimated
  result.adaptive_canvas = c1 && c2 ? (c1.width !== c2.width || c1.height !== c2.height) : null;
  await settleBodies();
  collect();
  if (!result.images.length) { result.errors.push('images: 沒抓到任何點陣圖(PNG / JPEG / WebP / GIF)'); await finish(4); }
  await finish(0);
} catch (e) {
  // 整體逾時已開始收尾(關 Chrome、刪 profile、寫 inventory.json):等它做完(它會自己結束程序),不要提早 exit
  if (finished) { await finishing; process.exit(result.exit ?? 3); }
  await settleBodies();
  try { collect(); } catch { /* */ }
  result.errors.push(e instanceof Exit ? e.message : `inventory: ${e?.message ?? e}`);
  await finish(e instanceof Exit ? e.exitCode : 3);
}
