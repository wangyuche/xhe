#!/usr/bin/env node
// game-art-kit:遊戲素材的 PNG 處理(純 Node,不需要任何套件)。尺寸一律是 1x 檔案像素(= 顯示尺寸 × density)。
// 用法:
//   node sprite.mjs info <png>                                           → {width,height,hasAlpha,coverage,bbox}
//   node sprite.mjs fit <in.png>... --out <out.png> --width W --height H [--align bottom|center] [--margin px] [--foot px]
//        裁掉透明邊 → 同一個縮放比例(以最大的那張為準,確保每張都放得下)→ 置中 / 底部對齊補到 W×H。
//        --foot px:底部對齊時主體離下緣的距離(預設 3,最小 2 = 外框檢查範圍外;要和既有素材對齊時例如 --foot 8);
//        範圍 2 ~ floor((H − margin) / 2)。只對 --align bottom 且 margin ≠ 0 有效,搭配 --align center 或 --margin 0 → 結束碼 2。
//        --margin 0(只限單張):裁邊後直接縮放到 W×H、不留透明邊(UI / 九宮格,切線才會對齊圖的邊緣)。
//        多張輸入 = 同一動作的各格:拼成 sheet(橫向排列,寬超過 2048 換行),印出 columns / rows。
//   node sprite.mjs density --width <顯示寬> --height <顯示高> [--frames N] [--density d]
//        算 1x 尺寸:density 預設 2,往下調到單格與整張 sheet 都不超過 2048;1x 取整數(無條件捨去),
//        印 {"density":<1x 寬 ÷ 顯示寬,4 位小數>,"width":1x 寬,"height":1x 高,"columns","rows"}(寫進 assets.json 的就是這組);
//        因 2048 上限把 density 調到低於要求(--density 或預設 2)時另加 "lowered":true(只是寬取整的差異不算)
//   node sprite.mjs cover <in.png> --out <out.png> --width W --height H
//        不透明素材(背景):等比縮放到蓋滿 W×H 再置中裁切(不留透明邊)。--exact(地圖塊):比例須相同,整張縮放不裁切。
//   node sprite.mjs check <png> --width W --height H [--frames N --columns C] [--opaque] [--tileable] [--character] [--allow-white-edge] [--ref <原 symbol.png> --density d [--record <quality.json> --id <anim id>]]
//        有 alpha(--opaque 除外)、尺寸 = 1x(frames 時 = W×columns by H×rows)、每格主體覆蓋率 10–90%(主體 = alpha ≥ 8)、
//        外框 2 px 內主體像素(alpha ≥ 8)< 1%、外緣白框:離透明區 1–3 px 內、alpha ≥ 128 的主體外圈,接近純白(RGB 皆 ≥ 238)像素 ≤ 30%(外緣 ≥ 20 px 才判斷;
//        主體本來就是白色的素材(白票、雲)加 --allow-white-edge 略過)、各格腳底基線差 ≤ 2 px 與主體高度差 ≤ 10%(--character 且多格)、
//        --tileable:左右、上下邊緣像素平均差 ≤ 8(0–255)。--full-bleed(UI / 九宮格,fit --margin 0 的產出):不檢查外框與覆蓋率上限。印 {"ok":…,"errors":[…],"frames":[…]},不通過結束碼 1。
//        --ref <原 symbol.png> --density d(symbol 中獎循環,兩個一起給):每格和原 symbol 比拉普拉斯能量(疊深色底):第 1 格 1x < 原圖 85%、任一格縮到顯示大小 < 50%(糊),
//        或主體外圈有 > 5% 的像素是原圖附近沒有的紫紅 / 洋紅 / 色鍵綠(色鍵雜邊)→ 不通過,訊息指出改用 hybrid 或重跑;frames 印 sharpness(顯示大小)/ sharpness_1x(第 1 格)/ fringe / block;
//        另擋方塊 / 點陣感:相鄰像素差依 x mod 2..4 分相位,最近鄰放大的格某相位幾乎是 0(分數 < 0.35,而原圖 ≥ 0.6)→ 不通過。
//        --record art/out/<日期>-anim/quality.json --id <anim id>:把結果(pass / fail、檢查的 sheet 與原 symbol 的 sha256 前 16 碼、各項數值)寫進品質記錄(restyle.mjs anims 會查)。
//   node sprite.mjs clean <in.png> --out <out.png> [--key-white]
//        角色動作圖清理(rmbg 去背之後):alpha 依 16..250 拉開(人物調實、背景霧清掉)→ 只留跟中間直帶連在一起的塊 → 離實心處 > 4 px 的淡線透明。
//        --key-white:輸入是白底不透明圖(白底立繪)時先做白底去背。印 {ok,errors,coverage,border,touches}(touches = 主體碰到的邊:主體被切到,換候選或重出);不通過結束碼 1。
//   node sprite.mjs headshot <in.png> --anchor x,y,h --out <out.png> [--size 256] [--zoom 1.15] [--dx 0] [--pad l,t,r,b]
//        依頭中心 / 頭高(0–1,原圖比例)裁方形頭像;--pad 是圖各邊另外加的像素(有的話自動平移 anchor)。
//   node sprite.mjs anim-ref <symbol.png> --out <ref.png> --width 480 --height 480 [--key auto|green|magenta|white]
//        symbol 中獎循環的影片第一格:1x 透明 symbol 等比放大(主體佔短邊 72%)置中到色鍵底(auto:綠 #00b140,主體偏綠改洋紅 #ff00ff),印 key / background / placement
//   node sprite.mjs hybrid <影片格>... --symbol <同一張 1x symbol> --out <sheet.png> --width W --height H [--frames-dir <目錄>]
//        混合後製(2–8 格,依播放順序,例如 pingpong 1,7,13,19,25,19,13,7):底色自動判斷(白 / 綠 / 洋紅);色鍵 unmix 去背、去溢色、alpha 收縮 1 px、半透明邊改用內側實心色;
//        用 anim-ref 的擺位把影片縮回 symbol 畫布(premultiplied 區域平均);和第 1 格比的變動區(羽化遮罩)用影片像素(色彩線性對齊原圖),靜止區用原 symbol 像素;
//        alpha:變動區用影片 alpha,原圖實心內部(內縮 3 px)保底。拼成 sheet(sheetLayout)。每格都和第 1 格幾乎一樣(影片沒動)→ 結束碼 1。
//   node sprite.mjs compare <原 symbol.png> <sheet.png> --frames N --width W --height H [--columns C] --density d --out <對照.png> [--record <quality.json> --id <anim id>]
//        對照圖:原圖 | 每一格,縮到顯示大小、深色底(交付前 Read 看);--record <quality.json> --id <anim id> 記下對照圖路徑與 sheet 雜湊
//   node sprite.mjs slices <png> --density <d> --out <預覽.png>
//        九宮格量測(素材改風格,fit --margin 0 的產出):中間 20% 方塊要是素色(或全透明;離中位色 > 24 的像素 ≤ 3%),
//        從中段往四邊掃(上下邊用中間 20% 的欄、左右邊用中間 20% 的列,再擴到邊框內所有中段素色的列 / 欄,含四角花飾),連續 3 px 不是中段色的地方就是邊框內緣(貼邊的 2 px 細邊也算) → 各邊厚度(1x px,取最大);
//        建議 nineSlice(顯示座標 [上,右,下,左])= ceil(厚度 ÷ density) + 2(餘量),nineSlice1x = nineSlice × density 四捨五入;
//        預覽 = 圖疊在深色棋盤格上、洋紅色切線。印 {ok,errors,border1x,nineSlice,nineSlice1x,…};中段不是素色或切線放不下 → 結束碼 1(仍輸出預覽)。
// 結束碼:0 成功;1 檢查不通過;2 用法或檔案錯誤。
import { readFileSync, writeFileSync, mkdirSync, realpathSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, basename, relative, resolve } from 'node:path';
import { inflateSync, deflateSync } from 'node:zlib';

// CRC32(zlib.crc32 要 Node 22.2 以上,自己算以支援 22.0)
const CRC_T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_T[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

class Fail extends Error { constructor(m, c) { super(m); this.code = c; } }
const die = (m, c = 2) => { throw new Fail(m, c); };

// ---------- PNG 解碼(8 / 16 bit、灰階 / RGB / 調色盤 / alpha,不支援 interlace)→ RGBA8 ----------
export function decodePng(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) die('不是 PNG');
  let p = 8, ihdr, plte, trns; const idat = [];
  while (p < buf.length) {
    if (p + 12 > buf.length) die('PNG 不完整(檔案被截斷)');
    const len = buf.readUInt32BE(p);
    if (p + 12 + len > buf.length) die('PNG 不完整(檔案被截斷)');
    const type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], ct: data[9], interlace: data[12] };
    else if (type === 'PLTE') plte = data; else if (type === 'tRNS') trns = data; else if (type === 'IDAT') idat.push(data); else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!ihdr) die('PNG 沒有 IHDR');
  const { w, h, depth, ct, interlace } = ihdr;
  if (interlace) die('不支援 interlace PNG');
  if (ct === 3 && !plte) die('調色盤 PNG 缺 PLTE');
  if (!idat.length) die('PNG 沒有影像資料');
  if (![8, 16].includes(depth) && !(ct === 3 && depth <= 8)) die(`不支援的 bit depth ${depth}`);
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct]; if (!ch) die(`不支援的色彩類型 ${ct}`);
  const bpp = Math.max(1, (ch * depth) / 8), stride = Math.ceil((w * ch * depth) / 8);
  let raw; try { raw = inflateSync(Buffer.concat(idat)); } catch { die('PNG 影像資料損壞'); }
  if (raw.length < (stride + 1) * h) die('PNG 影像資料不完整');
  const px = Buffer.alloc(stride * h);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]; if (f > 4) die(`PNG 濾波類型錯誤(${f})`);
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), out = px.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i] = v & 255;
    }
    prev = out;
  }
  const rgba = Buffer.alloc(w * h * 4);
  const sample = (y, i) => depth === 16 ? px[y * stride + i * 2] : depth === 8 ? px[y * stride + i]
    : (px[y * stride + ((i * depth) >> 3)] >> (8 - depth - ((i * depth) & 7))) & ((1 << depth) - 1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (ct === 3) {
      const k = sample(y, x); rgba[o] = plte[k * 3]; rgba[o + 1] = plte[k * 3 + 1]; rgba[o + 2] = plte[k * 3 + 2]; rgba[o + 3] = trns && k < trns.length ? trns[k] : 255;
    } else {
      const s = (j) => sample(y, x * ch + j);
      if (ch === 1 || ch === 2) { const g = s(0); rgba[o] = rgba[o + 1] = rgba[o + 2] = g; rgba[o + 3] = ch === 2 ? s(1) : 255; }
      else { rgba[o] = s(0); rgba[o + 1] = s(1); rgba[o + 2] = s(2); rgba[o + 3] = ch === 4 ? s(3) : 255; }
      // 灰階 / RGB 的 tRNS 色鍵:等於該色的像素透明
      if (trns && (ct === 0 || ct === 2)) {
        // 16 bit 要比完整的 16 bit 值,不能只比高位元組
        const raw = (j) => depth === 16 ? px.readUInt16BE(y * stride + (x * ch + j) * 2) : s(j);
        const key = (j) => trns.readUInt16BE(j * 2);
        if (ct === 0 ? raw(0) === key(0) : raw(0) === key(0) && raw(1) === key(1) && raw(2) === key(2)) rgba[o + 3] = 0;
      }
    }
  }
  return { width: w, height: h, data: rgba, hasAlpha: ct === 4 || ct === 6 || !!trns };
}

export function encodePng({ width: w, height: h, data }) {
  const chunk = (type, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(type, 4); d.copy(b, 8); b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), d])) >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; data.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export const blank = (w, h) => ({ width: w, height: h, data: Buffer.alloc(w * h * 4) });

// 主體 = alpha ≥ ALPHA_MIN(去背遮罩邊緣常留下 alpha 1–7 的雜訊,不算主體)
export const ALPHA_MIN = 8;
// 主體的外接矩形(沒有就 null)
export function bbox(img, x0 = 0, y0 = 0, w = img.width, h = img.height) {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (img.data[(y * img.width + x) * 4 + 3] >= ALPHA_MIN) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return maxX < 0 ? null : { x: minX - x0, y: minY - y0, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// 區域平均縮放(premultiplied alpha,放大縮小都可),src 的 (sx,sy,sw,sh) → dw×dh
export function resample(src, sx, sy, sw, sh, dw, dh) {
  const out = blank(dw, dh), fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = sy + y * fy, y1 = y0 + fy;
    for (let x = 0; x < dw; x++) {
      const x0 = sx + x * fx, x1 = x0 + fx;
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy); if (wy <= 0 || yy < 0 || yy >= src.height) continue;
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const wx = Math.min(x1, xx + 1) - Math.max(x0, xx); if (wx <= 0 || xx < 0 || xx >= src.width) continue;
          const o = (yy * src.width + xx) * 4, wgt = wx * wy, al = src.data[o + 3] / 255;
          r += src.data[o] * al * wgt; g += src.data[o + 1] * al * wgt; b += src.data[o + 2] * al * wgt; a += al * wgt; wsum += wgt;
        }
      }
      const o = (y * dw + x) * 4;
      if (wsum > 0 && a > 0) { out.data[o] = Math.round(r / a); out.data[o + 1] = Math.round(g / a); out.data[o + 2] = Math.round(b / a); out.data[o + 3] = Math.round((a / wsum) * 255); }
    }
  }
  return out;
}

export function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
    const tx = dx + x, ty = dy + y; if (tx < 0 || ty < 0 || tx >= dst.width || ty >= dst.height) continue;
    src.data.copy(dst.data, (ty * dst.width + tx) * 4, (y * src.width + x) * 4, (y * src.width + x) * 4 + 4);
  }
}

const FOOT = 3;
export const sheetLayout = (count, w) => { const columns = Math.max(1, Math.min(count, Math.floor(2048 / w))); return { columns, rows: Math.ceil(count / columns) }; };

// 多張(同一動作)用同一縮放比例放進 W×H;回傳 sheet 影像
export function fit(imgs, W, H, { align = 'bottom', margin, foot } = {}) {
  const m = margin ?? Math.max(4, Math.round(Math.min(W, H) * 0.03));
  if (foot != null && (align !== 'bottom' || m === 0)) die('--foot 只用於 --align bottom 且 margin ≠ 0');
  if (foot != null && Math.floor((H - m) / 2) < 2) die(`格子太小(H ${H}、margin ${m}),放不下 --foot;不要用 --foot 或加大 1x 高度`);
  if (foot != null && (foot < 2 || foot > Math.floor((H - m) / 2))) die(`--foot 要在 2 到 ${Math.floor((H - m) / 2)} 之間(2 px 外框檢查之外;最多 (H − margin) / 2,主體才不會被縮得太小)`);
  foot ??= FOOT;
  if (W > 2048 || H > 2048) die(`1x 尺寸 ${W}×${H} 超過 2048(PX-RES-01);用 sprite.mjs density 算出的 1x 尺寸(單張與 frames 整張 sheet 都 ≤ 2048)`);
  if (m === 0 && imgs.length === 1) {
    const b = bbox(imgs[0]) ?? die('第 1 張是全透明', 1);
    // 不留邊時只能等比:裁切後的比例和 W×H 差超過 3% 就失敗(拉伸會讓邊框粗細不一、九宮格切線對不上),請用相同比例重出
    const ar = (b.w / b.h) / (W / H);
    if (Math.abs(ar - 1) > 0.03) die(`裁切後比例 ${b.w}×${b.h} 和目標 ${W}×${H} 差 ${Math.round(Math.abs(ar - 1) * 100)}%(> 3%),--margin 0 不能等比放滿;請用接近 ${W}:${H} 的比例重出`, 1);
    return { sheet: resample(imgs[0], b.x, b.y, b.w, b.h, W, H), columns: 1, rows: 1, scale: W / b.w, margin: 0 };
  }
  const boxes = imgs.map((im, i) => bbox(im) ?? die(`第 ${i + 1} 張是全透明`, 1));
  const maxW = Math.max(...boxes.map(b => b.w)), maxH = Math.max(...boxes.map(b => b.h));
  if (m === 0) die('--margin 0 只用於單張(UI / 九宮格:裁邊後直接縮放到 W×H)');
  if (W - 2 * m <= 0 || H - 2 * m <= 0) die('尺寸太小,扣掉邊界後沒有空間');
  const s = Math.min((W - 2 * m) / maxW, (H - (align === 'bottom' ? m + foot : 2 * m)) / maxH);
  const { columns, rows } = sheetLayout(imgs.length, W);
  if (rows * H > 2048) die(`sheet 高 ${rows * H} 超過 2048`);
  const sheet = blank(W * columns, H * rows);
  imgs.forEach((im, i) => {
    const b = boxes[i], dw = Math.max(1, Math.round(b.w * s)), dh = Math.max(1, Math.round(b.h * s));
    const cell = resample(im, b.x, b.y, b.w, b.h, dw, dh);
    const cx = (i % columns) * W, cy = Math.floor(i / columns) * H;
    // 水平:以主體的 alpha 加權重心置中(伸出手腳時身體不會左右跳),超出格子就貼齊邊界
    // 底部對齊:腳底離下緣 foot px(預設 3,在 2 px 外框檢查之外;anchor [0.5,1] 誤差 < 2 顯示 px)
    const gx = centroidX(im, b) * s;
    const lo = dw <= W - 2 * m ? m : 0, hi = dw <= W - 2 * m ? W - m - dw : W - dw;
    const dx = cx + Math.min(hi, Math.max(lo, Math.round(W / 2 - gx))), dy = cy + (align === 'bottom' ? H - foot - dh : Math.round((H - dh) / 2));
    blit(sheet, cell, dx, dy);
  });
  return { sheet, columns, rows, scale: s, margin: m };
}

function centroidX(img, b) {
  let sum = 0, wsum = 0;
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { const a = img.data[(y * img.width + x) * 4 + 3]; if (a >= ALPHA_MIN) { sum += (x - b.x + 0.5) * a; wsum += a; } }
  return wsum ? sum / wsum : b.w / 2;
}

// stack-pixi build-assets 會把 frames sheet 加 gutter 重新打包(stack-pixi SKILL.md「frames 打包」,PX-RES-04 / 06):
// 每格四邊 FRAME_PAD、格距對齊 FRAME_ALIGN,columns 1..count 中挑 W、H 都 ≤ 2048 且面積最小(平手取 |W−H| 小、先找到的)。
// density 要讓打包後也放得進,否則 build-assets 會失敗。
const FRAME_PAD = 8, FRAME_ALIGN = 16;
export function packedFrames(count, fw, fh) {
  const up = (n) => Math.ceil(n / FRAME_ALIGN) * FRAME_ALIGN;
  const sx = up(fw + 2 * FRAME_PAD), sy = up(fh + 2 * FRAME_PAD);
  let best;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns), W = columns * sx, H = rows * sy;
    if (W > 2048 || H > 2048) continue;
    if (!best || W * H < best.width * best.height || (W * H === best.width * best.height && Math.abs(W - H) < Math.abs(best.width - best.height))) best = { columns, rows, width: W, height: H };
  }
  return best;
}

// frames = 0:單張圖(sprite / ui / background…);≥ 1:frames sheet(會加 gutter 打包,1 格也是)
export function density1x(dw, dh, frames = 0, want = 2) {
  if (!Number.isFinite(want) || want <= 0) die(`--density 要是正數(收到 ${want})`);
  if (Math.floor(dw * want + 1e-9) < 1) die(`--density ${want} 太小:顯示寬 ${dw} × density 不到 1 px`);
  if (frames >= 1 && Math.floor(dw * want + 1e-9) < 2) die(`frames 的 1x 格寬至少 2 px(要是偶數;顯示寬 ${dw} × density ${want} 不到 2 px)`); // validate.mjs needs 同樣拒絕
  // 寬取整(無條件捨去)後,印出的 density = 寬 ÷ 顯示寬(4 位小數),高用同一個 density 四捨五入(validate 同樣算法)
  // frames(stack-pixi build-assets 的 0.5x 要剛好一半):寬只取偶數,高取 dh × density 最近的偶數(和四捨五入差 ≤ 1;validate 同樣接受)
  const size = (W) => { const dens = +(W / dw).toFixed(4); return { W, dens, H: frames >= 1 ? Math.max(2, 2 * Math.round((dh * dens) / 2)) : Math.round(dh * dens) }; };
  // 沒受 2048 限制時的值,低於它才算 lowered;frames 比的是最大的偶數寬(只因偶數規則少 1 px 不算 lowered)
  let bw = Math.floor(dw * want + 1e-9);
  if (frames >= 1 && bw % 2 && bw > 2) bw--;
  const base = size(bw).dens;
  // 從要求的寬(且單邊 ≤ 2048)往下逐 px 找第一個單張與整張 sheet 都 ≤ 2048 的寬:最大可行值,不會多降
  for (let W = Math.floor(Math.min(dw * want, dw * 2048 / Math.max(dw, dh)) + 1e-9); W >= 1; W--) {
    const { dens, H } = size(W);
    const { columns, rows } = sheetLayout(Math.max(1, frames), W);
    const packed = frames >= 1 ? packedFrames(frames, W, H) : undefined;
    // lowered:實際 density 低於要求(needs 指定或預設 2),agent 列在已知限制;< 1 時透明素材跳過、不透明素材允許(見 agent)
    // frames:格寬是偶數(高在 size() 已就近調成偶數)
    if (H >= 1 && W * columns <= 2048 && H <= 2048 && H * rows <= 2048 && (frames < 1 || (packed && W % 2 === 0))) return { density: dens, width: W, height: H, columns, rows, ...(packed ? { packed } : {}), ...(dens < base - 1e-4 ? { lowered: true } : {}) };
  }
  die('找不到合適的 density(顯示尺寸太大)');
}

export function cover(img, W, H, exact = false) {
  // exact(地圖塊):比例要一致(±1%)、整張縮放不裁切,才不會切掉接得起來的邊
  if (exact) { if (Math.abs((img.width / img.height) / (W / H) - 1) > 0.01) die(`--exact:原圖 ${img.width}×${img.height} 和 ${W}×${H} 比例不同;用相同比例重出`, 1); return resample(img, 0, 0, img.width, img.height, W, H); }
  const s = Math.max(W / img.width, H / img.height), sw = W / s, sh = H / s;
  return resample(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, W, H);
}

// 白色貼紙外框:離透明區(alpha < 8,格子外也算)1–3 px 內、alpha ≥ 128 的主體外圈中,接近純白(RGB 皆 ≥ 238)像素的比例。
// 用距離找外圈,半透明過渡邊不會讓檢查跳過;門檻 238 不把淺灰去背殘留(約 220–235)當白。
// 校準(2026-11-22 MahjongParty,33 張):有白框的原圖 0.83–1.00,乾淨的 ≤ 0.017。
const HALO_MAX = 0.3, HALO_MIN_EDGE = 20, HALO_RING = 3, HALO_WHITE = 238;
export function whiteHalo(img, x0 = 0, y0 = 0, w = img.width, h = img.height) {
  const d = img.data, A = (x, y) => d[((y0 + y) * img.width + x0 + x) * 4 + 3];
  const dist = new Int16Array(w * h).fill(-1), q = [];
  // 兩段放入佇列:先放全部距離 0(透明),再放距離 1(貼格子邊的不透明;格子外當透明),BFS 才是依距離遞增
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (A(x, y) < ALPHA_MIN) { dist[i] = 0; q.push(i); } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (dist[i] < 0 && (x === 0 || y === 0 || x === w - 1 || y === h - 1)) { dist[i] = 1; q.push(i); } }
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % w, y = (i - x) / w;
    if (dist[i] >= HALO_RING) continue;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx; if (dist[j] < 0) { dist[j] = dist[i] + 1; q.push(j); }
    }
  }
  let edge = 0, white = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dd = dist[y * w + x]; if (dd < 1 || dd > HALO_RING || A(x, y) < 128) continue;
    const o = ((y0 + y) * img.width + x0 + x) * 4;
    edge++; if (Math.min(d[o], d[o + 1], d[o + 2]) >= HALO_WHITE) white++;
  }
  return { edge, ratio: edge ? +(white / edge).toFixed(3) : 0 };
}

export function checkImage(img, { width: W, height: H, frames = 1, columns, opaque = false, tileable = false, character = false, fullBleed = false, allowWhiteEdge = false }) {
  const errs = [], info = [];
  const cols = columns ?? (frames > 1 ? sheetLayout(frames, W).columns : 1), rows = Math.ceil(frames / cols);
  // 要真的有透明像素(色彩類型是 RGBA 不夠:去背失敗時整張還是不透明)
  // --full-bleed 的 UI 可以剛好填滿(例如方形面板),只要求 RGBA
  if (!opaque && fullBleed && !img.hasAlpha) errs.push('沒有 alpha 通道(應為透明 PNG)');
  if (!opaque && !fullBleed) { let t = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < ALPHA_MIN) { t++; break; } if (!img.hasAlpha || !t) errs.push('沒有透明像素(alpha 全不透明;去背失敗?應為透明 PNG)'); }
  if (img.width !== W * cols || img.height !== H * rows) errs.push(`尺寸 ${img.width}×${img.height},應為 ${W * cols}×${H * rows}`);
  if (img.width !== W * cols || img.height !== H * rows) return { errs, info };
  for (let i = 0; i < frames; i++) {
    const x0 = (i % cols) * W, y0 = Math.floor(i / cols) * H;
    let cover = 0, border = 0, borderN = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = img.data[((y0 + y) * img.width + x0 + x) * 4 + 3];
      if (a >= ALPHA_MIN) cover++;
      if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) { borderN++; if (a >= ALPHA_MIN) border++; }
    }
    const b = bbox(img, x0, y0, W, H);
    const halo = opaque || fullBleed || allowWhiteEdge ? null : whiteHalo(img, x0, y0, W, H);
    const f = { frame: i + 1, coverage: +(cover / (W * H)).toFixed(3), border: +(border / borderN).toFixed(4), baseline: b ? b.y + b.h : null, height: b?.h ?? 0, ...(halo ? { halo: halo.ratio, halo_edge: halo.edge } : {}) };
    info.push(f);
    if (!opaque) {
      if (f.coverage < 0.1 || (!fullBleed && f.coverage > 0.9)) errs.push(`第 ${i + 1} 格主體覆蓋率 ${(f.coverage * 100).toFixed(1)}%(應 10–90%)`);
      if (!fullBleed && f.border >= 0.01) errs.push(`第 ${i + 1} 格外框 2 px 內有 ${(f.border * 100).toFixed(2)}% 不透明像素(應 < 1%;去背殘留或主體貼邊)`);
      if (halo && halo.edge >= HALO_MIN_EDGE && halo.ratio > HALO_MAX) errs.push(`第 ${i + 1} 格主體外緣 ${(halo.ratio * 100).toFixed(0)}% 是近白像素(應 ≤ ${HALO_MAX * 100}%;白色貼紙外框):重出時正向提示詞拿掉 sticker / sticker art,改寫 game item art, no white contour,負向加 sticker, white outline, white contour, white halo;主體本來就是白色的素材才加 --allow-white-edge`);
    }
  }
  if (character && frames > 1 && !opaque) {
    const bl = info.map(f => f.baseline).filter(x => x != null), hs = info.map(f => f.height);
    if (bl.length && Math.max(...bl) - Math.min(...bl) > 2) errs.push(`各格腳底基線差 ${Math.max(...bl) - Math.min(...bl)} px(應 ≤ 2)`);
    if (Math.max(...hs) > 0 && (Math.max(...hs) - Math.min(...hs)) / Math.max(...hs) > 0.1) errs.push(`各格主體高度差 ${Math.round((Math.max(...hs) - Math.min(...hs)) / Math.max(...hs) * 100)}%(應 ≤ 10%)`);
  }
  if (tileable) {
    let lr = 0, tb = 0;
    const px = (x, y, c) => img.data[(y * img.width + x) * 4 + c];
    for (let y = 0; y < img.height; y++) for (let c = 0; c < 3; c++) lr += Math.abs(px(0, y, c) - px(img.width - 1, y, c));
    for (let x = 0; x < img.width; x++) for (let c = 0; c < 3; c++) tb += Math.abs(px(x, 0, c) - px(x, img.height - 1, c));
    lr /= img.height * 3; tb /= img.width * 3;
    info.push({ tile: { leftRight: +lr.toFixed(2), topBottom: +tb.toFixed(2) } });
    if (lr > 8 || tb > 8) errs.push(`平鋪邊緣差 左右 ${lr.toFixed(1)}、上下 ${tb.toFixed(1)}(應 ≤ 8)`);
  }
  return { errs, info };
}


// ---------- 角色動作圖清理(clean)與頭像(headshot)----------
// 原則(實測):去背後人物 alpha 約 253(不是 255)、背景霧只有個位數到十幾 → alpha 依 HAZE..SOLID 線性拉開;
// 只留跟畫面中間那條直帶連在一起的塊(汗滴、眼淚在臉上,也連在主體裡);離實心處 > NEAR/2 px 的淡線一律透明。
export const SOLID = 250, HAZE = 16, NEAR = 9;
const WHITE = 238, GREY = 12, HOLE = 300, HOLE_WHITE = 249, HOLE_GREY = 3;

// 二值遮罩(Uint8Array 0/1)的方形膨脹 / 侵蝕(半徑 r,分離成水平 + 垂直兩趟)
function morph(m, w, h, r, dilate) {
  const pass = (src, horiz) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const xx = horiz ? x + k : x, yy = horiz ? y : y + k;
        const s = xx < 0 || yy < 0 || xx >= w || yy >= h ? (dilate ? 0 : 1) : src[yy * w + xx];
        if (dilate ? s : !s) { v = dilate ? 1 : 0; break; }
      }
      out[y * w + x] = v;
    }
    return out;
  };
  return pass(pass(m, true), false);
}
export const dilate = (m, w, h, r) => morph(m, w, h, r, true);
export const erode = (m, w, h, r) => morph(m, w, h, r, false);

// 8 連通的塊標號:回傳 { label: Int32Array(0 = 背景), sizes: [_, n1, n2…] }
function components(m, w, h) {
  const label = new Int32Array(w * h), sizes = [0]; const stack = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || label[i]) continue;
    const id = sizes.length; let n = 0; label[i] = id; stack.push(i);
    while (stack.length) {
      const p = stack.pop(); n++; const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx; if (m[q] && !label[q]) { label[q] = id; stack.push(q); }
      }
    }
    sizes.push(n);
  }
  return { label, sizes };
}

// 白底去背(只在底圖是白底、不是 RMBG 輸出時用):四邊灌進來的近白色 = 背景;被手臂圍起來、夠大夠白的塊也是背景;
// 背景旁 2 px 依「比附近最深描線亮多少」算透明度並扣掉混進去的白
export function keyWhite(img) {
  const { width: w, height: h, data } = img, N = w * h;
  const lo = new Uint8Array(N), hi = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]; lo[i] = Math.min(r, g, b); hi[i] = Math.max(r, g, b); }
  const cand = new Uint8Array(N); for (let i = 0; i < N; i++) cand[i] = lo[i] >= WHITE && hi[i] - lo[i] <= GREY ? 1 : 0;
  const { label, sizes } = components(cand, w, h);
  const bgIds = new Set();
  for (let x = 0; x < w; x++) { if (label[x]) bgIds.add(label[x]); if (label[(h - 1) * w + x]) bgIds.add(label[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { if (label[y * w]) bgIds.add(label[y * w]); if (label[y * w + w - 1]) bgIds.add(label[y * w + w - 1]); }
  // 圍起來的白:夠大、夠白、完全沒顏色才算背景(眼白、反光比較小或帶一點顏色)
  const sumLo = new Float64Array(sizes.length), sumC = new Float64Array(sizes.length);
  for (let i = 0; i < N; i++) if (label[i]) { sumLo[label[i]] += lo[i]; sumC[label[i]] += hi[i] - lo[i]; }
  for (let id = 1; id < sizes.length; id++) if (!bgIds.has(id) && sizes[id] >= HOLE && sumLo[id] / sizes[id] >= HOLE_WHITE && sumC[id] / sizes[id] <= HOLE_GREY) bgIds.add(id);
  const bg = new Uint8Array(N); let pr = 0, pg = 0, pb = 0, pn = 0;
  for (let i = 0; i < N; i++) if (bgIds.has(label[i])) { bg[i] = 1; pr += data[i * 4]; pg += data[i * 4 + 1]; pb += data[i * 4 + 2]; pn++; }
  const paper = pn ? [pr / pn, pg / pn, pb / pn] : [255, 255, 255], white = Math.min(...paper);
  const edge = dilate(bg, w, h, 2);
  const out = { width: w, height: h, hasAlpha: true, data: Buffer.from(data) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = i * 4;
    if (bg[i]) { out.data[o + 3] = 0; continue; }
    if (!edge[i]) { out.data[o + 3] = 255; continue; }
    let ink = 255; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h) ink = Math.min(ink, lo[yy * w + xx]); }
    const a = Math.min(1, Math.max(0, (white - lo[i]) / Math.max(white - ink, 40)));
    out.data[o + 3] = Math.round(a * 255);
    if (a > 1e-3) for (let c = 0; c < 3; c++) out.data[o + c] = Math.max(0, Math.min(255, Math.round((data[o + c] - (1 - a) * paper[c]) / a)));
  }
  return out;
}

// clean:alpha 拉開(HAZE..SOLID)→ 只留跟中間直帶(x 在 1/4–3/4)連在一起的塊 → 離實心(alpha > 64)超過 NEAR/2 px 的透明
export function cleanAlpha(img) {
  const { width: w, height: h } = img, N = w * h, out = { width: w, height: h, hasAlpha: true, data: Buffer.from(img.data) };
  if (!img.hasAlpha) throw new Error('沒有 alpha(先用 rmbg 去背;白底立繪才加 --key-white)');
  const d = out.data;
  for (let i = 0; i < N; i++) d[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, (d[i * 4 + 3] - HAZE) / (SOLID - HAZE))) * 255);
  const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = d[i * 4 + 3] > 0 ? 1 : 0;
  const { label } = components(m, w, h), keep = new Set();
  for (let y = 0; y < h; y++) for (let x = Math.floor(w / 4); x < Math.ceil(w * 3 / 4); x++) if (label[y * w + x]) keep.add(label[y * w + x]);
  for (let i = 0; i < N; i++) if (!keep.has(label[i])) d[i * 4 + 3] = 0;
  const solid = new Uint8Array(N); for (let i = 0; i < N; i++) solid[i] = d[i * 4 + 3] > 64 ? 1 : 0;
  const near = dilate(solid, w, h, (NEAR - 1) / 2);
  for (let i = 0; i < N; i++) if (!near[i]) d[i * 4 + 3] = 0;
  return out;
}

// clean 之後的自我檢查:有透明、覆蓋率 10–90%、外框 2 px 主體 < 1%;並列出碰到哪幾邊(extend 用)
export function cleanReport(img) {
  const { width: w, height: h, data } = img, errs = [];
  let cover = 0, border = 0, borderN = 0, transparent = 0; const touch = { left: 0, top: 0, right: 0, bottom: 0 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = data[(y * w + x) * 4 + 3];
    if (a >= ALPHA_MIN) cover++; else transparent++;
    const edge = x < 2 || y < 2 || x >= w - 2 || y >= h - 2;
    if (edge) { borderN++; if (a >= ALPHA_MIN) { border++; if (x < 2) touch.left++; if (y < 2) touch.top++; if (x >= w - 2) touch.right++; if (y >= h - 2) touch.bottom++; } }
  }
  const coverage = +(cover / (w * h)).toFixed(3), b = +(border / borderN).toFixed(4);
  const touches = Object.entries(touch).filter(([, n]) => n >= 4).map(([k]) => k);
  if (!transparent) errs.push('沒有透明像素');
  if (coverage < 0.1 || coverage > 0.9) errs.push(`主體覆蓋率 ${(coverage * 100).toFixed(1)}%(應 10–90%)`);
  if (touches.length && b < 0.01) errs.push(`主體碰到圖邊:${touches.join(', ')}(主體被切到:換候選或重出)`);
  if (b >= 0.01) errs.push(`外框 2 px 內有 ${(b * 100).toFixed(2)}% 主體像素(應 < 1%;碰邊:${touches.join(', ') || '—'};主體被切到:換候選或重出)`);
  return { ok: !errs.length, errors: errs, coverage, border: b, touches };
}

// 頭像:anchor = 頭中心 x、y 與頭高(0–1,對「補邊前」的原圖);pad = extend 各邊補的像素;side = 頭高 × zoom(預設 1.15)
export function headshot(img, { x, y, h }, { size = 256, zoom = 1.15, dx = 0, pad = { left: 0, top: 0, right: 0, bottom: 0 } } = {}) {
  const bw = img.width - pad.left - pad.right, bh = img.height - pad.top - pad.bottom;
  const side = h * bh * zoom, cx = (x + dx) * bw + pad.left, cy = y * bh + pad.top;
  return resample(img, cx - side / 2, cy - side / 2, side, side, size, size);
}

// ---------- 九宮格量測 ----------
export const SLICE_TOL = 24;
export function measureSlices(img, density) {
  if (!(density > 0 && density <= 2)) die('--density 要在 0–2');
  const W = img.width, H = img.height, d = img.data;
  const errs = [];
  const bx0 = Math.floor(W * 0.4), bx1 = Math.max(bx0 + 1, Math.ceil(W * 0.6)), by0 = Math.floor(H * 0.4), by1 = Math.max(by0 + 1, Math.ceil(H * 0.6));
  const box = []; for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) box.push((y * W + x) * 4);
  const median = (k) => { const v = box.map(o => d[o + k]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const c = [0, 1, 2, 3].map(median);
  const match = (o) => {
    const a = d[o + 3];
    if (a < ALPHA_MIN && c[3] < ALPHA_MIN) return true;
    if (Math.abs(a - c[3]) > SLICE_TOL) return false;
    return Math.max(Math.abs(d[o] - c[0]), Math.abs(d[o + 1] - c[1]), Math.abs(d[o + 2] - c[2])) <= SLICE_TOL;
  };
  const off = box.filter(o => !match(o)).length / box.length;
  if (off > 0.03) errs.push(`中段不是素色(中間 20% 有 ${(off * 100).toFixed(1)}% 像素離中位色 > ${SLICE_TOL}):中間有圖案,不能九宮格拉伸,重出`);
  // 從中段往外掃:連續 3 px 不是中段色 → 邊框內緣(貼邊 2 px 也算);回傳從邊算起的厚度
  // 從中間往外找不是中段色的連續段:長度 ≥ 3,或段落落在最外 4 px 內(貼邊細框、外面還有一圈底色描邊也算)→ 該段最內側就是邊框內緣
  const scan = (len, at) => { for (let i = len >> 1; i >= 0; ) { if (match(at(i))) { i--; continue; } let run = 0; while (i - run >= 0 && !match(at(i - run))) run++; if (run >= 3 || i <= 3) return i + 1; i -= run; } return 0; };
  const rows = [], cols = []; for (let y = by0; y < by1; y++) rows.push(y); for (let x = bx0; x < bx1; x++) cols.push(x);
  // 中段(30%–70%)不是中段色的像素超過 3% 的列 / 欄不拿來量(和上面的素色檢查同一個容許值);
  // 拿來量的列 / 欄,從中間往外掃時要「連續 3 px 不是中段色」才算邊框內緣,零星雜點不會被當成邊框
  const plainRatio = (n, at) => { let off = 0; for (let i = 0; i < n; i++) if (!match(at(i))) off++; return off / Math.max(1, n) <= 0.03; };
  const rowPlain = (y) => { const a = Math.floor(W * 0.3), b = Math.ceil(W * 0.7); return plainRatio(b - a, i => (y * W + a + i) * 4); };
  const colPlain = (x) => { const a = Math.floor(H * 0.3), b = Math.ceil(H * 0.7); return plainRatio(b - a, i => ((a + i) * W + x) * 4); };
  const L = (ys) => Math.max(0, ...ys.map(y => scan(W, i => (y * W + i) * 4))), R = (ys) => Math.max(0, ...ys.map(y => scan(W, i => (y * W + (W - 1 - i)) * 4)));
  const T = (xs) => Math.max(0, ...xs.map(x => scan(H, i => (i * W + x) * 4))), B = (xs) => Math.max(0, ...xs.map(x => scan(H, i => ((H - 1 - i) * W + x) * 4)));
  // 先用中段量邊框,再把範圍擴到邊框以內的所有列 / 欄:四角的花飾若比邊框厚(往內凸出),切線也要在它外側
  const pRows = rows.filter(rowPlain), pCols = cols.filter(colPlain);
  if (!pRows.length || !pCols.length) errs.push('中段每一列 / 欄都有雜點:量不到邊框,重出');
  const l0 = L(pRows), r0 = R(pRows), t0 = T(pCols), b0 = B(pCols);
  const range = (a, b) => { const v = []; for (let i = a; i < b; i++) v.push(i); return v; };
  const innerRows = range(t0 + 1, H - b0 - 1).filter(rowPlain), innerCols = range(l0 + 1, W - r0 - 1).filter(colPlain);
  const left = Math.max(l0, L(innerRows)), right = Math.max(r0, R(innerRows)), top = Math.max(t0, T(innerCols)), bottom = Math.max(b0, B(innerCols));
  const border1x = { top, right, bottom, left };
  const nineSlice = [top, right, bottom, left].map(t => Math.ceil(t / density - 1e-9) + 2);
  const nineSlice1x = nineSlice.map(v => Math.round(v * density));
  const dw = Math.round(W / density), dh = Math.round(H / density);
  if (nineSlice[0] + nineSlice[2] >= dh || nineSlice[1] + nineSlice[3] >= dw) errs.push(`邊框太厚:nineSlice ${JSON.stringify(nineSlice)} 在顯示尺寸 ${dw}×${dh} 放不下(中段沒有可拉伸的區域)`);
  // 預覽:深色棋盤格 + 洋紅切線(1x 座標)
  const pv = blank(W, H), p = pv.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, bg = ((x >> 3) + (y >> 3)) & 1 ? 40 : 64, a = d[o + 3] / 255;
    for (let k = 0; k < 3; k++) p[o + k] = Math.round(d[o + k] * a + bg * (1 - a)); p[o + 3] = 255;
  }
  const [t1, r1, b1, l1] = nineSlice1x, lineX = [l1, W - r1], lineY = [t1, H - b1];
  for (const lx of lineX) for (let y = 0; y < H; y++) for (const x of [lx - 1, lx]) if (x >= 0 && x < W) { const o = (y * W + x) * 4; p[o] = 255; p[o + 1] = 0; p[o + 2] = 255; }
  for (const ly of lineY) for (let x = 0; x < W; x++) for (const y of [ly - 1, ly]) if (y >= 0 && y < H) { const o = (y * W + x) * 4; p[o] = 255; p[o + 1] = 0; p[o + 2] = 255; }
  return { ok: errs.length === 0, errors: errs, width: W, height: H, density, display: { width: dw, height: dh }, center: c, border1x, nineSlice, nineSlice1x, preview: pv };
}

// ---------- symbol 中獎循環:影片參考圖(anim-ref)、混合後製(hybrid)、和原 symbol 比對(check --ref)、對照圖(compare) ----------
// 流程:anim-ref 把 1x 透明 symbol 等比放大置中到色鍵底(綠 #00b140,主體偏綠改洋紅 #ff00ff)→ 上傳當 wan22-i2v-14b 的第一格(單向演出:wan22-flf2v-14b 的第一格與最後一格)
// → hybrid 用同一套擺位把影片格縮回 symbol 的 1x 畫布:靜止區用原 symbol 像素,只有會動的地方用影片像素(畫質不會比原圖糊、不會留色鍵雜邊)。
export const KEYS = { green: [0, 177, 64], magenta: [255, 0, 255], white: [255, 255, 255] };
export const ANIM_REF_FILL = 0.72; // 主體佔影片短邊的比例(四周留邊給動作)
// symbol 畫布 → 影片座標:影片 (u, v) = (ox + x·k, oy + y·k);anim-ref 與 hybrid 共用,兩邊擺位一定一致
export function refPlacement(sym, VW, VH) {
  const b = bbox(sym) ?? die('symbol 是全透明', 1);
  const k = Math.min((VW * ANIM_REF_FILL) / b.w, (VH * ANIM_REF_FILL) / b.h);
  return { k, b, ox: (VW - b.w * k) / 2 - b.x * k, oy: (VH - b.h * k) / 2 - b.y * k };
}
// 雙線性取樣(premultiplied),座標是像素中心 = 整數 + 0.5;超出邊界當透明
function bilinear(src, x, y) {
  const fx = x - 0.5, fy = y - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  let r = 0, g = 0, b = 0, a = 0;
  for (const [xx, yy, w] of [[x0, y0, (1 - tx) * (1 - ty)], [x0 + 1, y0, tx * (1 - ty)], [x0, y0 + 1, (1 - tx) * ty], [x0 + 1, y0 + 1, tx * ty]]) {
    if (w <= 0 || xx < 0 || yy < 0 || xx >= src.width || yy >= src.height) continue;
    const o = (yy * src.width + xx) * 4, al = (src.data[o + 3] / 255) * w;
    r += src.data[o] * al; g += src.data[o + 1] * al; b += src.data[o + 2] * al; a += al;
  }
  return a > 0 ? [r / a, g / a, b / a, a * 255] : [0, 0, 0, 0];
}
// src 的 (sx,sy,sw,sh) → dw×dh:縮小用區域平均,放大用雙線性(區域平均放大會變成方塊、像點陣圖)
export function warp(src, sx, sy, sw, sh, dw, dh) {
  if (sw >= dw && sh >= dh) return resample(src, sx, sy, sw, sh, dw, dh);
  const out = blank(dw, dh);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const p = bilinear(src, sx + ((x + 0.5) * sw) / dw, sy + ((y + 0.5) * sh) / dh), o = (y * dw + x) * 4;
    out.data[o] = Math.round(p[0]); out.data[o + 1] = Math.round(p[1]); out.data[o + 2] = Math.round(p[2]); out.data[o + 3] = Math.round(p[3]);
  }
  return out;
}
// 主體(alpha ≥ 200)有多少像素偏某個色鍵:偏綠 > 12% → 用洋紅底
// 和 keyFrame 同一個門檻:色差(spill)超過 s0 = 0.18 × 色鍵自己的 spill 就會開始變透明 → 主體這樣的像素算「接近色鍵」(橄欖綠 / 灰綠也算)
const spillOf = (type, r, g, b) => type === 'green' ? g - Math.max(r, b) : Math.min(r, b) - g;
export const keyThreshold = (type, K = KEYS[type]) => Math.max(30, spillOf(type, ...K)) * 0.18;
const keyLike = (r, g, b, key) => key === 'white' ? Math.min(r, g, b) >= WHITE : spillOf(key, r, g, b) > keyThreshold(key);
function keyShare(img, key) { let n = 0, t = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] >= 200) { t++; if (keyLike(img.data[i], img.data[i + 1], img.data[i + 2], key)) n++; } return t ? n / t : 0; }
// auto:依序試 green → magenta → white,取第一個主體接近色鍵的比例 ≤ 12% 的;都不行就用 green(animRef 會結束碼 1 請換)
export function pickKey(sym) { return ['green', 'magenta', 'white'].find(k => keyShare(sym, k) <= 0.12) ?? 'green'; }
export function animRef(sym, VW, VH, key = 'auto') {
  if (key === 'auto') key = pickKey(sym);
  if (!KEYS[key]) die('--key 只能 auto、green、magenta 或 white');
  const share = keyShare(sym, key);
  if (share > 0.12) die(`主體有 ${(share * 100).toFixed(0)}% 是接近 ${key} 色鍵的顏色(去背會吃掉主體):換另一個 --key`, 1);
  const p = refPlacement(sym, VW, VH), body = warp(sym, -p.ox / p.k, -p.oy / p.k, VW / p.k, VH / p.k, VW, VH), K = KEYS[key];
  const out = { width: VW, height: VH, hasAlpha: false, data: Buffer.alloc(VW * VH * 4) };
  for (let i = 0; i < VW * VH; i++) { const a = body.data[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) out.data[i * 4 + c] = Math.round(body.data[i * 4 + c] * a + K[c] * (1 - a)); out.data[i * 4 + 3] = 255; }
  return { image: out, key, placement: { scale: +p.k.toFixed(4), x: +(p.ox + p.b.x * p.k).toFixed(1), y: +(p.oy + p.b.y * p.k).toFixed(1), w: +(p.b.w * p.k).toFixed(1), h: +(p.b.h * p.k).toFixed(1) } };
}
// 影片格的底色:外框 2 px 的中位色 → 白 / 綠 / 洋紅(都不像 → 不是 anim-ref 的底,結束碼 2)
export function detectKey(img) {
  const { width: w, height: h, data } = img, ch = [[], [], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) for (let c = 0; c < 3; c++) ch[c].push(data[(y * w + x) * 4 + c]);
  const K = ch.map(v => v.sort((a, b) => a - b)[v.length >> 1]), [r, g, b] = K;
  const type = Math.min(r, g, b) >= 200 ? 'white' : g > r + 60 && g > b + 60 ? 'green' : Math.min(r, b) > g + 80 ? 'magenta' : null;
  if (!type) die(`影片格外框的底色 rgb(${K.join(',')}) 不是白 / 綠 / 洋紅:參考圖要用 sprite.mjs anim-ref 產生,提示詞寫明 plain solid background`);
  return { type, K };
}
// 色鍵去背(影片解析度):色差 unmix → 全圖去溢色 → alpha 收縮 1 px → 半透明邊改用內側實心色
export const KEY_TOL = 18;
export function keyFrame(img, key) {
  if (key.type === 'white') { const out = keyWhite(img); shrinkAndFill(out); return out; }
  const { width: w, height: h, data } = img, N = w * h, K = key.K, out = { width: w, height: h, hasAlpha: true, data: Buffer.from(data) }, d = out.data;
  const spill = (r, g, b) => spillOf(key.type, r, g, b);
  // 容差帶:色鍵底在影片裡會漂幾個色階(例如綠底變成 (8,170,70)),spill ≥ sK − KEY_TOL 一律完全透明,不留半透明灰霧
  const sK = Math.max(30, spill(...K)), s0 = keyThreshold(key.type, K), s1 = Math.max(s0 + 10, sK - KEY_TOL);
  for (let i = 0; i < N; i++) {
    const o = i * 4, r = d[o], g = d[o + 1], b = d[o + 2];
    const a = 1 - Math.min(1, Math.max(0, (spill(r, g, b) - s0) / (s1 - s0)));
    d[o + 3] = Math.round(a * 255);
    if (a > 0.02) for (let c = 0; c < 3; c++) d[o + c] = Math.max(0, Math.min(255, Math.round((d[o + c] - (1 - a) * K[c]) / a)));
    // 去溢色:綠底 g ≤ max(r, b);洋紅底 min(r, b) ≤ g
    if (key.type === 'green') d[o + 1] = Math.min(d[o + 1], Math.max(d[o], d[o + 2]));
    else { const m = Math.min(d[o], d[o + 2]); if (m > d[o + 1]) { d[o] -= m - d[o + 1]; d[o + 2] -= m - d[o + 1]; } }
  }
  shrinkAndFill(out);
  return out;
}
function shrinkAndFill(img) {
  const { width: w, height: h, data: d } = img, N = w * h, a0 = new Uint8Array(N);
  for (let i = 0; i < N; i++) a0[i] = d[i * 4 + 3];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 255; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; m = Math.min(m, xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : a0[yy * w + xx]); } d[(y * w + x) * 4 + 3] = m; }
  const src = Buffer.from(d);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; if (src[o + 3] === 0 || src[o + 3] >= 250) continue;
    let best = -1, bd = 1e9;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const q = (yy * w + xx) * 4; if (src[q + 3] >= 250 && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = q; } }
    if (best >= 0) { d[o] = src[best]; d[o + 1] = src[best + 1]; d[o + 2] = src[best + 2]; }
  }
}
function boxBlur(f, w, h, r) {
  const tmp = new Float32Array(f.length), out = new Float32Array(f.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += f[y * w + xx]; n++; } } tmp[y * w + x] = s / n; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++; } } out[y * w + x] = s / n; }
  return out;
}
// 混合:frames 是影片格(anim-ref 的底、同一擺位),sym 是 anim-ref 用的那張 1x 透明 symbol;輸出 W×H 的格(W×H 和 sym 不同時等比縮放,比例要一樣)
export function hybrid(sym, frames, W, H) {
  if (Math.abs((sym.width / sym.height) / (W / H) - 1) > 0.02) die(`--width/--height ${W}×${H} 和 symbol ${sym.width}×${sym.height} 比例不同`);
  const VW = frames[0].width, VH = frames[0].height;
  if (frames.some(f => f.width !== VW || f.height !== VH)) die('影片格尺寸不一致');
  const key = detectKey(frames[0]), keyed = frames.map(f => keyFrame(f, key));
  // 擺位:以 anim-ref 的擺位為準,再用第 1 格去背後的主體外框微調(影片模型常差幾 px);差太多 → 參考圖不是 anim-ref 做的
  // keyFrame 把 alpha 收縮了 1 px:外框四邊各補回 1 px 才和原圖的外框對得上
  const p0 = refPlacement(sym, VW, VH), sb = p0.b, fb0 = bbox(keyed[0]) ?? die('影片第 1 格去背後是空的', 1), fb = { x: fb0.x - 1, y: fb0.y - 1, w: fb0.w + 2, h: fb0.h + 2 };
  const k = (fb.w / sb.w + fb.h / sb.h) / 2;
  if (Math.abs(k / p0.k - 1) > 0.15 || Math.abs(fb.x + fb.w / 2 - VW / 2) > VW * 0.08 || Math.abs(fb.y + fb.h / 2 - VH / 2) > VH * 0.08) die(`影片第 1 格的主體位置 / 大小和 anim-ref 的擺位差太多(縮放 ${k.toFixed(2)} vs ${p0.k.toFixed(2)}):參考圖要用 sprite.mjs anim-ref 產生,run 的 width / height 要和 anim-ref 相同`, 1);
  const p = { k, ox: fb.x + fb.w / 2 - (sb.x + sb.w / 2) * k, oy: fb.y + fb.h / 2 - (sb.y + sb.h / 2) * k };
  const base = W === sym.width && H === sym.height ? sym : warp(sym, 0, 0, sym.width, sym.height, W, H), N = W * H;
  const vids = keyed.map(kf => warp(kf, p.ox, p.oy, sym.width * p.k, sym.height * p.k, W, H));
  // 影片色彩線性對齊原圖(每個色版最小平方,範圍是兩邊都實心的地方)
  const v1 = vids[0], fitC = [0, 1, 2].map(c => { let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; for (let i = 0; i < N; i++) if (v1.data[i * 4 + 3] >= 250 && base.data[i * 4 + 3] >= 250) { const x = v1.data[i * 4 + c], y = base.data[i * 4 + c]; n++; sx += x; sy += y; sxx += x * x; sxy += x * y; } if (n < 50) return [1, 0]; const g = Math.min(2, Math.max(0.5, (n * sxy - sx * sy) / Math.max(1e-6, n * sxx - sx * sx))); return [g, (sy - g * sx) / n]; });
  const solidM = new Uint8Array(N); let subject = 0; for (let i = 0; i < N; i++) { solidM[i] = base.data[i * 4 + 3] >= 250 ? 1 : 0; if (base.data[i * 4 + 3] >= ALPHA_MIN) subject++; }
  const core = erode(solidM, W, H, 3), out = [], motion = [];
  for (const [vi, v] of vids.entries()) {
    // 第 1 格直接輸出原圖像素(逐位元相同,結構保證:循環從原圖開始)
    if (vi === 0) { out.push({ width: W, height: H, hasAlpha: true, data: Buffer.from(base.data) }); motion.push(0); continue; }
    const ch = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const o = i * 4, a = v.data[o + 3], a1 = v1.data[o + 3]; let diff = Math.abs(a - a1); for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs((v.data[o + c] * a - v1.data[o + c] * a1) / 255)); ch[i] = diff > 24 ? 1 : 0; }
    // 不先侵蝕:移動後只差 1–2 px 寬的細條(翅膀邊緣)也要算變動區,否則留下原圖的殘影輪廓
    const grown = dilate(ch, W, H, 2), mf = new Float32Array(N); for (let i = 0; i < N; i++) mf[i] = grown[i];
    const m = boxBlur(mf, W, H, 1), img = blank(W, H); let moved = 0;
    const vs = new Uint8Array(N); for (let i = 0; i < N; i++) vs[i] = v.data[i * 4 + 3] >= 250 ? 1 : 0; const vcore = erode(vs, W, H, 3);
    // 影片裡被主體包住的透明洞(色鍵殘色去背後的低 alpha,沒有和畫面外的透明區相連)→ 在原圖實心內部照樣保底;和外面相連的透明(主體移走了)不保底
    const outside = new Uint8Array(N), st = [];
    for (let i = 0; i < N; i++) { const x = i % W, y = (i - x) / W; if ((x === 0 || y === 0 || x === W - 1 || y === H - 1) && v.data[i * 4 + 3] < 128) { outside[i] = 1; st.push(i); } }
    while (st.length) { const i = st.pop(), x = i % W, y = (i - x) / W; for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) { if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (!outside[j] && v.data[j * 4 + 3] < 128) { outside[j] = 1; st.push(j); } } }
    for (let i = 0; i < N; i++) {
      const o = i * 4, mm = m[i], as = base.data[o + 3] / 255, av = v.data[o + 3] / 255; if (mm > 0.5) moved++;
      // alpha:靜止區(mm = 0)完全照原圖(半透明光暈保持原樣);只有變動區(mm ≥ 0.5)才保底:這一格影片自己的實心內部,
      // 或原圖實心內部裡被影片主體包住的低 alpha 洞(色鍵殘色)。和外面相連的透明(主體移走了)不保底 → 位移不留殘影
      let a = mm * av + (1 - mm) * as; if (mm >= 0.5 && (vcore[i] || (core[i] && !outside[i]))) a = 1;
      // 顏色權重:影片那邊依它的 alpha 算(mm × av),原圖補上其餘(1 − mm × av)。影片 alpha 很低(色鍵殘色)時顏色回到原圖,
      // core 區 alpha 被拉到 255 也不會留下不透明的暗青 / 紫斑
      const wv = mm * av, ws = (1 - wv) * as, den = ws + wv;
      for (let c = 0; c < 3; c++) { const cv = Math.max(0, Math.min(255, v.data[o + c] * fitC[c][0] + fitC[c][1])); img.data[o + c] = den > 0 ? Math.round((base.data[o + c] * ws + cv * wv) / den) : base.data[o + c]; }
      img.data[o + 3] = Math.round(a * 255);
    }
    out.push(img); motion.push(subject ? +(moved / subject).toFixed(4) : 0);
  }
  return { frames: out, key: key.type, motion, align: fitC.map(([g, o]) => [+g.toFixed(3), +o.toFixed(1)]) };
}
// 比對用:疊到深色底的亮度,以及主體範圍內的拉普拉斯能量(越糊越低)
const DARK = [32, 32, 40];
function lapEnergy(img, region) {
  const { width: w, height: h, data } = img, L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const a = data[i * 4 + 3] / 255; L[i] = [0.299, 0.587, 0.114].reduce((s, k, c) => s + k * (data[i * 4 + c] * a + DARK[c] * (1 - a)), 0); }
  let s = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!region[i]) continue; const l = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]; s += l * l; n++; }
  return n ? s / n : 0;
}
// 異色雜邊:格子主體外圈(離透明 ≤ 2 px、alpha ≥ 48)的像素中,偏紫紅 / 洋紅 / 色鍵綠、而且和原 symbol 附近 4 px 內實心像素的最近色差 > 100 的比例
// (只算這幾種色相:旋轉的螺旋槳殘影、光暈這類正常動作的半透明邊顏色雖然和原圖不同,但不是紫紅 / 綠;白框另由 whiteHalo 檢查)
const fringeHue = (r, g, b) => Math.min(r, b) > g + 40 || (g > r + 40 && g > b + 40);
function fringeShare(img, ref) {
  const { width: w, height: h } = img, d = img.data, r = ref.data, N = w * h, tr = new Uint8Array(N);
  for (let i = 0; i < N; i++) tr[i] = d[i * 4 + 3] < ALPHA_MIN ? 1 : 0;
  const nearT = dilate(tr, w, h, 2); let n = 0, odd = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = i * 4; if (tr[i] || !nearT[i] || d[o + 3] < 48) continue;
    // 比對對象:原圖 4 px 內的實心像素;離原圖輪廓 > 4 px 的地方(移出去的金幣、火花)改比這一格自己 4 px 內的內部實心像素
    // (邊緣和自己內部顏色差很多、又是紫紅 / 綠色相 = 色鍵雜邊;整個物件本來就是紫色時內部也是紫,不算)
    const near = (src, inner) => { let best = Infinity; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = yy * w + xx, q = j * 4; if (inner ? (src[q + 3] < 250 || nearT[j]) : src[q + 3] < 200) continue; const dd = (d[o] - src[q]) ** 2 + (d[o + 1] - src[q + 1]) ** 2 + (d[o + 2] - src[q + 2]) ** 2; if (dd < best) best = dd; } return best; };
    let best = near(r, false); if (best === Infinity) best = near(d, true);
    n++; if (best !== Infinity && best > 100 * 100 && fringeHue(d[o], d[o + 1], d[o + 2])) odd++;
  }
  return n ? odd / n : 0;
}
// 校準(2026-12-04,brass-fortune 的 18 組序列):使用者接受的 hybrid 序列第 1 格 1x 銳利度 = 1.00、各格顯示大小最低 0.64、紫紅 / 綠雜邊最多 2%;
// 第一輪(影片格直接去背縮回 1x)第 1 格 1x 只有 0.27–0.39。顯示大小的各格門檻較寬(整個主體一起動的光澤 / 縮放本來就會軟一點)。
export const ALPHA_SAME_MAX = 0.02;
export const SAME_MAX = 6; // 第 1 格和 --ref 在兩邊都實心的像素上,RGB 平均絕對差上限(hybrid 的第 1 格就是原圖,差 0)
export const FIRST_MIN = 0.85, SHARP_MIN = 0.5, FRINGE_MAX = 0.05, BLOCK_MAX = 0.35, BLOCK_REF_MIN = 0.6;
// 方塊 / 點陣感(最近鄰放大):相鄰像素差依 x mod b(b = 2..4)分相位,最近鄰放大 b 倍時有相位的差幾乎是 0。
// 分數 = 各 b 裡「最弱相位 ÷ 平均相位」的最小值(水平、垂直取較大的那個方向的分數再取小;只算兩邊都實心的像素);自然影像約 0.8–1,2× 最近鄰約 0
function blockScore(img) {
  const { width: w, height: h, data: d } = img, L = (i) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2], solid = (i) => d[i * 4 + 3] >= 250;
  let best = 1;
  for (let b = 2; b <= 4; b++) {
    const dirs = [[1, 0], [0, 1]].map(([dx, dy]) => { const e = new Float64Array(b), n = new Float64Array(b); for (let y = 0; y < h - dy; y++) for (let x = 0; x < w - dx; x++) { const i = y * w + x, j = (y + dy) * w + x + dx; if (!solid(i) || !solid(j)) continue; const ph = (dx ? x : y) % b; e[ph] += Math.abs(L(i) - L(j)); n[ph]++; } const v = [...e].map((s, k) => n[k] ? s / n[k] : 0), mean = v.reduce((a, c) => a + c, 0) / b; return mean > 0.5 ? Math.min(...v) / mean : 1; });
    best = Math.min(best, Math.max(...dirs));
  }
  return best;
}
// 每格和原 symbol 比:第 1 格(1x)要和原圖一樣清楚(循環從原圖開始);每格縮到顯示大小(÷ density)的銳利度 ≥ 原圖 50%;輪廓外紫紅 / 綠雜邊 ≤ 5%
export function compareToRef(img, ref, { width: W, height: H, frames = 1, columns, density }) {
  if (!(density > 0 && density <= 2)) die('--ref 要搭配 --density(素材的 density,以顯示大小比較)');
  const cols = columns ?? (frames > 1 ? sheetLayout(frames, W).columns : 1), errs = [], info = [];
  const r1 = ref.width === W && ref.height === H ? ref : warp(ref, 0, 0, ref.width, ref.height, W, H);
  const regionOf = (im, w, h) => { const m = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) m[i] = im.data[i * 4 + 3] >= ALPHA_MIN ? 1 : 0; return dilate(m, w, h, 2); };
  const dw = Math.max(8, Math.round(W / density)), dh = Math.max(8, Math.round(H / density)), rd = resample(r1, 0, 0, W, H, dw, dh);
  const reg1 = regionOf(r1, W, H), regD = regionOf(rd, dw, dh), e1 = lapEnergy(r1, reg1), eD = lapEnergy(rd, regD);
  const hint = '影片格要用 sprite.mjs hybrid 後製(靜止區用原圖像素、第 1 格 = 原圖),仍不過就重跑影片';
  const refBlock = blockScore(r1);
  for (let i = 0; i < frames; i++) {
    const x0 = (i % cols) * W, y0 = Math.floor(i / cols) * H, cell = blank(W, H);
    for (let y = 0; y < H; y++) img.data.copy(cell.data, y * W * 4, ((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + W) * 4);
    const sharp = eD > 0 ? lapEnergy(resample(cell, 0, 0, W, H, dw, dh), regD) / eD : 1, fringe = fringeShare(cell, r1);
    const block = blockScore(cell), f = { frame: i + 1, sharpness: +sharp.toFixed(3), fringe: +fringe.toFixed(3), block: +block.toFixed(3) };
    if (refBlock >= BLOCK_REF_MIN && block < BLOCK_MAX) errs.push(`第 ${i + 1} 格有方塊 / 點陣感(最近鄰放大的階梯,分數 ${block.toFixed(2)},原圖 ${refBlock.toFixed(2)},應 ≥ ${BLOCK_MAX}):放大要用雙線性(sprite.mjs anim-ref / hybrid 已處理),不要用最近鄰或區域平均放大,重跑 hybrid`);
    if (i === 0) {
      // 第 1 格要就是 --ref 這張符號(重做符號後拿舊 sheet 配新符號重跑 check 會在這裡被擋)
      let d = 0, n = 0; for (let k = 0; k < W * H; k++) { const o = k * 4; if (cell.data[o + 3] >= 250 && r1.data[o + 3] >= 250) { d += Math.abs(cell.data[o] - r1.data[o]) + Math.abs(cell.data[o + 1] - r1.data[o + 1]) + Math.abs(cell.data[o + 2] - r1.data[o + 2]); n++; } }
      f.same = n ? +(d / n / 3).toFixed(2) : null;
      // alpha 也要一樣(光暈變實心、輪廓變小都會在這裡被擋):兩邊任一有主體的像素上,alpha 平均絕對差(0–1)
      let ad = 0, an = 0; for (let k = 0; k < W * H; k++) { const a1 = cell.data[k * 4 + 3], a2 = r1.data[k * 4 + 3]; if (a1 >= ALPHA_MIN || a2 >= ALPHA_MIN) { ad += Math.abs(a1 - a2) / 255; an++; } }
      f.alpha_diff = an ? +(ad / an).toFixed(3) : 0;
      if (f.alpha_diff > ALPHA_SAME_MAX) errs.push(`第 1 格的透明度 / 輪廓和 --ref 的符號不同(alpha 平均差 ${f.alpha_diff},應 ≤ ${ALPHA_SAME_MAX};光暈變實心、輪廓變大變小):用目前交付的符號重做 hybrid(hybrid 的第 1 格就是原圖)`);
      if (f.same == null || f.same > SAME_MAX) errs.push(`第 1 格和 --ref 的符號不是同一張(兩邊實心處 RGB 平均差 ${f.same ?? '—'},應 ≤ ${SAME_MAX}):用目前交付的符號重做 anim-ref → 影片 → hybrid,不能拿舊的 sheet 配新符號`);
    }
    if (i === 0) { f.sharpness_1x = +(e1 > 0 ? lapEnergy(cell, reg1) / e1 : 1).toFixed(3); if (f.sharpness_1x < FIRST_MIN) errs.push(`第 1 格比原 symbol 糊(1x 銳利度是原圖的 ${Math.round(f.sharpness_1x * 100)}%,應 ≥ ${FIRST_MIN * 100}%;循環要從原圖開始):${hint}`); }
    info.push(f);
    if (sharp < SHARP_MIN) errs.push(`第 ${i + 1} 格比原 symbol 糊(顯示大小的銳利度是原圖的 ${Math.round(sharp * 100)}%,應 ≥ ${SHARP_MIN * 100}%):${hint}`);
    if (fringe > FRINGE_MAX) errs.push(`第 ${i + 1} 格輪廓外有異色雜邊(外圈 ${Math.round(fringe * 100)}% 的像素是原圖附近沒有的紫紅 / 洋紅 / 綠色,應 ≤ ${FRINGE_MAX * 100}%;常見是色鍵殘留):用 sprite.mjs hybrid 後製,仍不過就重跑影片`);
  }
  return { errs, info };
}
// 品質記錄(art/out/<日期>-anim/quality.json):check --ref 與 compare 加 --record <檔> --id <anim id> 時寫入,restyle.mjs anims 依它確認交付的那張有跑過檢查與對照圖
export const sha16File = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16);
// 像素雜湊(和 stems.mjs pixelHash 同一個算法):重新編碼過的同一張圖也相同,只看畫的內容
export const pixelSha16File = (f) => { const im = decodePng(readFileSync(f)); return createHash('sha256').update(`${im.width}x${im.height}\n`).update(im.data).digest('hex').slice(0, 16); };
// 以 id + 檢查的 sheet 雜湊為鍵:同一個 anim 檢查多個候選時,後面的不會蓋掉前面那張的記錄
export function recordQuality(file, id, sheet_sha, fields) {
  if (!/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(String(id ?? ''))) die('--record 要搭配 --id <anim id>(例如 anim.high1-win)');
  const abs = resolve(file), dir = dirname(abs);
  if (basename(abs) !== 'quality.json' || !/-(anim|assets)(-\d+)?$/.test(basename(dir)) || basename(dirname(dir)) !== 'out') die('--record 只接受 out/<名稱>-anim(-N)/quality.json 或 out/<名稱>-assets(-N)/quality.json(通常在 art/ 下;restyle.mjs anims 只讀這些目錄)');
  let q = { version: 1, items: {} }; if (existsSync(file)) { try { q = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { die(`${file} 壞了:${e.message}`); } }
  if (!q || typeof q.items !== 'object' || Array.isArray(q.items)) die(`${file} 格式不對(要有 items 物件)`);
  const key = `${id}@${sheet_sha}`;
  q.items[key] = { ...(q.items[key] ?? {}), id, sheet_sha, ...fields, at: new Date().toISOString() };
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(q, null, 1) + '\n');
}
// 對照圖:原 symbol | 每一格,顯示大小、深色底
export function compareStrip(ref, img, { width: W, height: H, frames, columns, density = 1 }) {
  const cols = columns ?? sheetLayout(frames, W).columns, dw = Math.max(8, Math.round(W / density)), dh = Math.max(8, Math.round(H / density)), gap = 8;
  const cells = [ref.width === W && ref.height === H ? ref : warp(ref, 0, 0, ref.width, ref.height, W, H)];
  for (let i = 0; i < frames; i++) { const c = blank(W, H), x0 = (i % cols) * W, y0 = Math.floor(i / cols) * H; for (let y = 0; y < H; y++) img.data.copy(c.data, y * W * 4, ((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + W) * 4); cells.push(c); }
  const out = { width: gap + cells.length * (dw + gap), height: dh + 2 * gap, data: Buffer.alloc(0) }; out.data = Buffer.alloc(out.width * out.height * 4);
  for (let i = 0; i < out.width * out.height; i++) { out.data[i * 4] = DARK[0]; out.data[i * 4 + 1] = DARK[1]; out.data[i * 4 + 2] = DARK[2]; out.data[i * 4 + 3] = 255; }
  cells.forEach((c, k) => {
    const s = warp(c, 0, 0, W, H, dw, dh), ox = gap + k * (dw + gap);
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) { const so = (y * dw + x) * 4, o = ((gap + y) * out.width + ox + x) * 4, a = s.data[so + 3] / 255; for (let q = 0; q < 3; q++) out.data[o + q] = Math.round(s.data[so + q] * a + DARK[q] * (1 - a)); }
    if (k === 1) for (let y = 0; y < out.height; y++) { const o = (y * out.width + ox - gap / 2) * 4; out.data[o] = 255; out.data[o + 1] = 0; out.data[o + 2] = 255; } // 原圖和第 1 格之間畫一條洋紅分隔線
  });
  return out;
}

// ---------- CLI ----------
// skill 目錄常是連結:argv[1] 保留連結路徑、import.meta.url 是實際路徑,要比 realpath
const isMain = (() => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  try {
    const [cmd, ...rest] = process.argv.slice(2);
    const flags = {}, pos = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (['--opaque', '--tileable', '--character', '--full-bleed', '--exact', '--allow-white-edge', '--key-white'].includes(a)) flags[a.slice(2)] = true;
      else if (a.startsWith('--')) flags[a.slice(2)] = rest[++i] ?? die(`${a} 缺值`);
      else pos.push(a);
    }
    const int = (k, req = true, min = 1) => { const v = flags[k]; if (v == null) return req ? die(`缺 --${k}`) : undefined; if (!/^\d+$/.test(v) || +v < min) die(`--${k} 要是 ≥ ${min} 的整數`); return +v; };
    const load = (f) => { let b; try { b = readFileSync(f); } catch (e) { die(`讀不到 ${f}:${e.message}`); } return decodePng(b); };
    if (cmd === 'info') {
      const img = load(pos[0] ?? die('用法:info <png>'));
      const b = bbox(img); let cover = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] >= ALPHA_MIN) cover++;
      console.log(JSON.stringify({ width: img.width, height: img.height, hasAlpha: img.hasAlpha, coverage: +(cover / (img.width * img.height)).toFixed(3), bbox: b }));
    } else if (cmd === 'fit') {
      if (!pos.length) die('用法:fit <in.png>... --out <out.png> --width W --height H');
      const out = flags.out ?? die('缺 --out');
      const align = flags.align ?? 'bottom'; if (!['bottom', 'center'].includes(align)) die('--align 只能 bottom 或 center');
      if (pos.length > 8) die('一個動作最多 8 格');
      const r = fit(pos.map(load), int('width'), int('height'), { align, margin: flags.margin != null ? int('margin', true, 0) : undefined, foot: flags.foot != null ? int('foot', true, 0) : undefined });
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(r.sheet));
      console.log(JSON.stringify({ file: out, width: r.sheet.width, height: r.sheet.height, frames: pos.length, columns: r.columns, rows: r.rows, scale: +r.scale.toFixed(4), margin: r.margin }));
    } else if (cmd === 'density') {
      const frames = flags.frames != null ? int('frames') : 0; if (frames > 8) die('frames 最多 8');
      const want = flags.density != null ? Number(flags.density) : 2; if (!(want > 0 && want <= 2)) die('--density 要在 0–2');
      console.log(JSON.stringify(density1x(int('width'), int('height'), frames, want)));
    } else if (cmd === 'cover') {
      const out = flags.out ?? die('缺 --out');
      const r = cover(load(pos[0] ?? die('用法:cover <in.png> --out <out.png> --width W --height H [--exact]')), int('width'), int('height'), !!flags.exact);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(r));
      console.log(JSON.stringify({ file: out, width: r.width, height: r.height }));
    } else if (cmd === 'check') {
      const img = load(pos[0] ?? die('用法:check <png> --width W --height H'));
      const frames = flags.frames != null ? int('frames') : 1;
      if (frames > 8) die('frames 最多 8');
      const opts = { width: int('width'), height: int('height'), frames, columns: flags.columns != null ? int('columns') : undefined };
      const { errs, info } = checkImage(img, { ...opts, opaque: !!flags.opaque, tileable: !!flags.tileable, character: !!flags.character, fullBleed: !!flags['full-bleed'], allowWhiteEdge: !!flags['allow-white-edge'] });
      // --ref <原 symbol>:每格和原圖比銳利度(--density 給了就以顯示大小比)與輪廓外異色雜邊
      if ((flags.density != null) !== (flags.ref != null)) die('--ref 與 --density 要一起給(以顯示大小比較)');
      if (flags.ref != null && errs.every(e => !e.startsWith('尺寸'))) {
        const r = compareToRef(img, load(flags.ref), { ...opts, density: Number(flags.density) });
        errs.push(...r.errs); r.info.forEach((x, k) => { if (info[k]) { const { frame, ...m } = x; Object.assign(info[k], m); } });
      }
      if (flags.record != null) {
        if (flags.ref == null) die('--record 只和 --ref 一起用');
        const fr = info.filter(x => x.sharpness != null);
        recordQuality(flags.record, flags.id, pixelSha16File(pos[0]), { check_ref: errs.length ? 'fail' : 'pass', symbol_sha: pixelSha16File(flags.ref), frames, columns: opts.columns ?? (frames > 1 ? sheetLayout(frames, opts.width).columns : 1), density: Number(flags.density), first_1x: fr[0]?.sharpness_1x ?? null, sharp_min: fr.length ? Math.min(...fr.map(x => x.sharpness)) : null, fringe_max: fr.length ? Math.max(...fr.map(x => x.fringe)) : null, block_min: fr.length ? Math.min(...fr.map(x => x.block)) : null });
      }
      console.log(JSON.stringify({ ok: errs.length === 0, errors: errs, frames: info }));
      process.exit(errs.length ? 1 : 0);
    } else if (cmd === 'clean') {
      const out = flags.out ?? die('缺 --out');
      let img = load(pos[0] ?? die('用法:clean <in.png> --out <out.png> [--key-white]'));
      if (flags['key-white']) img = keyWhite(img);
      else { let t = false; if (img.hasAlpha) for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 255) { t = true; break; } if (!t) die('輸入沒有透明像素(還沒去背):圖還沒去背;白底不透明的圖加 --key-white'); }
      const r = cleanAlpha(img);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(r));
      const rep = cleanReport(r);
      console.log(JSON.stringify({ file: out, width: r.width, height: r.height, ...rep }));
      process.exit(rep.ok ? 0 : 1);
    } else if (cmd === 'headshot') {
      const out = flags.out ?? die('缺 --out');
      const img = load(pos[0] ?? die('用法:headshot <in.png> --anchor x,y,h --out <out.png> [--size 256] [--zoom 1.15] [--dx 0] [--pad l,t,r,b]'));
      const nums = (k, n) => { const v = String(flags[k] ?? die(`缺 --${k}`)).split(',').map(Number); if (v.length !== n || v.some(x => !Number.isFinite(x))) die(`--${k} 要 ${n} 個數字(逗號分隔)`); return v; };
      const [x, y, h] = nums('anchor', 3); if (![x, y, h].every(v => v > 0 && v <= 1)) die('--anchor 的 x、y、h 都要在 0–1');
      const [l, t, r, b] = flags.pad != null ? nums('pad', 4) : [0, 0, 0, 0];
      const zoom = flags.zoom != null ? Number(flags.zoom) : 1.15, dx = flags.dx != null ? Number(flags.dx) : 0;
      if (!(Number.isFinite(zoom) && zoom > 0)) die('--zoom 要是正數'); if (!Number.isFinite(dx)) die('--dx 要是數字');
      const res = headshot(img, { x, y, h }, { size: flags.size != null ? int('size') : 256, zoom, dx, pad: { left: l, top: t, right: r, bottom: b } });
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(res));
      let cover = 0; for (let i = 3; i < res.data.length; i += 4) if (res.data[i] >= ALPHA_MIN) cover++;
      console.log(JSON.stringify({ file: out, width: res.width, height: res.height, coverage: +(cover / (res.width * res.height)).toFixed(3) }));
    } else if (cmd === 'slices') {
      const out = flags.out ?? die('缺 --out <預覽.png>');
      const img = load(pos[0] ?? die('用法:slices <png> --density <d> --out <預覽.png>'));
      const dens = Number(flags.density ?? die('缺 --density'));
      const r = measureSlices(img, dens);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(r.preview));
      const { preview, ...rest } = r;
      console.log(JSON.stringify({ ...rest, preview: out }));
      process.exit(r.ok ? 0 : 1);
    } else if (cmd === 'anim-ref') {
      const out = flags.out ?? die('缺 --out');
      const r = animRef(load(pos[0] ?? die('用法:anim-ref <symbol.png> --out <ref.png> --width 480 --height 480 [--key auto|green|magenta|white]')), int('width'), int('height'), flags.key ?? 'auto');
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(r.image));
      console.log(JSON.stringify({ file: out, width: r.image.width, height: r.image.height, key: r.key, background: `#${KEYS[r.key].map(v => v.toString(16).padStart(2, '0')).join('')}`, placement: r.placement }));
    } else if (cmd === 'hybrid') {
      const out = flags.out ?? die('缺 --out <sheet.png>');
      if (pos.length < 2 || pos.length > 8) die('用法:hybrid <影片格>... --symbol <1x symbol.png> --out <sheet.png> --width W --height H [--frames-dir <目錄>](2–8 格,依播放順序列出)');
      const r = hybrid(load(flags.symbol ?? die('缺 --symbol <anim-ref 用的那張 1x 透明 symbol>')), pos.map(load), int('width'), int('height'));
      const W = int('width'), H = int('height'), { columns, rows } = sheetLayout(r.frames.length, W);
      if (rows * H > 2048 || columns * W > 2048) die(`sheet ${columns * W}×${rows * H} 超過 2048:用 sprite.mjs density --frames ${r.frames.length} 算出的 1x 尺寸`);
      const sheet = blank(W * columns, H * rows); r.frames.forEach((f, i) => blit(sheet, f, (i % columns) * W, Math.floor(i / columns) * H));
      mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, encodePng(sheet));
      if (flags['frames-dir']) { mkdirSync(flags['frames-dir'], { recursive: true }); r.frames.forEach((f, i) => writeFileSync(`${flags['frames-dir']}/frame-${i + 1}.png`, encodePng(f))); }
      const still = Math.max(...r.motion) < 0.005;
      console.log(JSON.stringify({ ok: !still, file: out, width: sheet.width, height: sheet.height, frames: r.frames.length, columns, rows, key: r.key, motion: r.motion, align: r.align, ...(still ? { errors: ['每一格和第 1 格幾乎一樣(會動的範圍 < 0.5%):影片沒有動作,改提示詞或換 seed 重跑'] } : {}) }));
      process.exit(still ? 1 : 0);
    } else if (cmd === 'compare') {
      const out = flags.out ?? die('缺 --out');
      if (pos.length !== 2) die('用法:compare <原 symbol.png> <sheet.png> --frames N --width W --height H [--columns C] --density d --out <對照.png>');
      const dens = Number(flags.density ?? die('缺 --density(對照圖要縮到顯示大小)')); if (!(dens > 0 && dens <= 2)) die('--density 要在 0–2');
      const frames = int('frames'); if (frames > 8) die('frames 最多 8');
      const W = int('width'), H = int('height'), cols = flags.columns != null ? int('columns') : sheetLayout(frames, W).columns, sheetImg = load(pos[1]);
      if (sheetImg.width !== W * cols || sheetImg.height !== H * Math.ceil(frames / cols)) die(`sheet 尺寸 ${sheetImg.width}×${sheetImg.height} 和 --frames ${frames} --columns ${cols} --width ${W} --height ${H} 不符(應為 ${W * cols}×${H * Math.ceil(frames / cols)});不寫記錄`);
      const r = compareStrip(load(pos[0]), sheetImg, { width: W, height: H, frames, columns: cols, density: dens });
      mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, encodePng(r));
      if (flags.record != null) { const sh = pixelSha16File(pos[1]); recordQuality(flags.record, flags.id, sh, { compare: relative(dirname(flags.record), out).split('\\').join('/'), compare_sheet_sha: sh, compare_frames: frames, compare_columns: cols, compare_density: dens }); }
      console.log(JSON.stringify({ file: out, width: r.width, height: r.height }));
    } else die('用法:sprite.mjs info | density | fit | cover | check | clean | headshot | slices | anim-ref | hybrid | compare(見檔頭)');
  } catch (e) {
    console.error(`錯誤:${e instanceof Fail ? e.message : e?.stack || e}`);
    process.exit(e instanceof Fail ? e.code : 2);
  }
}
