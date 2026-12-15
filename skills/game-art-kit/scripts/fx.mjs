#!/usr/bin/env node
// game-art-kit:特效圖和參考對照用的量測(純 Node,只讀 PNG;JPG / AVIF 先用 ffmpeg 轉 PNG)。
//
// 用法:
//   node fx.mjs crop <png> --cell x,y,w,h --out <png> [--pad 1] [--size 256] [--bg 000000]
//       以格位為中心、四周各加 pad 個格寬 / 格高裁切,縮放成 size×size(參考和我們的圖用同一組 pad / size,比例才一樣)。
//       透明圖會先疊到 --bg 底色(預設黑)。
//   node fx.mjs measure <png> [--cell x,y,w,h] [--pad 1] [--base <png>] [--mode add|alpha]
//       量一張特效圖(或特效畫面減掉 --base 之後的差):亮度範圍、中心、半徑、柔邊、核心色、主體色。
//       只量格位四周各 pad 格的範圍(畫面其他地方的變化,例如別的符號、得分數字,不算進來);沒給 --cell 時量整張。
//   node fx.mjs diff <ref.png> <ours.png> [--ref-cell x,y,w,h] [--ours-cell x,y,w,h] [--pad 1] [--ref-base <png>] [--ours-base <png>]
//                    [--mode add|alpha] [--tol-size 0.15] [--tol-center 0.05] [--tol-color 40] [--tol-cover 0.25] [--tol-level 0.1]
//       兩邊各自量測(模式沒給時兩邊各自判斷),所有長度都以各自的格寬 / 格高為單位,逐項比較並給 pass。
//
// mode:add = 黑底疊加用的圖(亮度 = RGB 最大值);alpha = 透明圖(強度 = alpha)。沒給時有半透明像素就是 alpha,否則 add。
// --base:同一畫面特效出現前的那一格;強度改用「每個通道比 base 亮多少」,把符號和背景扣掉,只留特效本身。
// --cell:符號格位在這張圖裡的位置與大小(像素);沒給 = 整張圖。
// stdout 一行 JSON。結束碼:0 成功(diff 全部通過);1 diff 有項目不通過或圖讀不到;2 用法錯誤。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, basename } from 'node:path';
import { decodePng, encodePng, blank, resample } from './sprite.mjs';

const die = (m, c = 2) => { console.error(`錯誤:${m}`); process.exit(c); };
const args = process.argv.slice(2);
const cmd = args.shift();
const pos = [], opt = {};
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) { const k = args[i].slice(2); const v = args[i + 1]; if (v === undefined || v.startsWith('--')) die(`--${k} 缺值`); opt[k] = v; i++; }
  else pos.push(args[i]);
}
const KNOWN = {
  crop: ['cell', 'out', 'pad', 'size', 'bg'],
  measure: ['cell', 'pad', 'base', 'mode'],
  diff: ['ref-cell', 'ours-cell', 'pad', 'ref-base', 'ours-base', 'mode', 'tol-size', 'tol-center', 'tol-color', 'tol-cover', 'tol-level'],
};
if (!KNOWN[cmd]) die('用法:node fx.mjs crop|measure|diff …(說明見檔頭)');
for (const k of Object.keys(opt)) if (!KNOWN[cmd].includes(k)) die(`${cmd} 不認得 --${k}`);

const load = (f) => { try { return decodePng(readFileSync(f)); } catch (e) { die(`讀不到 PNG ${f}:${e.message}(JPG / AVIF 先用 ffmpeg 轉 PNG)`, 1); } };
const num = (k, d, lo, hi) => { if (opt[k] === undefined) return d; const v = Number(opt[k]); if (!Number.isFinite(v) || v < lo || v > hi) die(`--${k} 要在 ${lo}–${hi}:${opt[k]}`); return v; };
function rect(s, img, name) {
  if (s === undefined) return { x: 0, y: 0, w: img.width, h: img.height };
  const p = s.split(',').map(Number);
  if (p.length !== 4 || p.some(v => !Number.isFinite(v)) || p[2] <= 0 || p[3] <= 0) die(`--${name} 格式是 x,y,w,h(像素,寬高 > 0):${s}`);
  return { x: p[0], y: p[1], w: p[2], h: p[3] };
}
const hex = (c) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const r3 = (v) => v === null ? null : Math.round(v * 1000) / 1000;

if (cmd === 'crop') {
  if (pos.length !== 1 || !opt.out || !opt.cell) die('用法:node fx.mjs crop <png> --cell x,y,w,h --out <png> [--pad 1] [--size 256] [--bg 000000]');
  const img = load(pos[0]);
  const c = rect(opt.cell, img, 'cell');
  const pad = num('pad', 1, 0, 4), size = num('size', 256, 16, 2048);
  if (!Number.isInteger(size)) die('--size 要是整數');
  const bg = opt.bg ?? '000000';
  if (!/^[0-9a-fA-F]{6}$/.test(bg)) die(`--bg 要是 6 位色碼:${bg}`);
  const B = [0, 2, 4].map(i => parseInt(bg.slice(i, i + 2), 16));
  // 先把整張疊到底色上(透明處 = 底色),超出原圖的範圍也補底色
  const sx = c.x - c.w * pad, sy = c.y - c.h * pad, sw = c.w * (1 + 2 * pad), sh = c.h * (1 + 2 * pad);
  const flat = blank(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    for (let k = 0; k < 3; k++) flat.data[i + k] = Math.round(img.data[i + k] * a + B[k] * (1 - a));
    flat.data[i + 3] = 255;
  }
  const ox = Math.floor(Math.min(0, sx)), oy = Math.floor(Math.min(0, sy));
  const PW = Math.ceil(Math.max(img.width, sx + sw)) - ox, PH = Math.ceil(Math.max(img.height, sy + sh)) - oy;
  const padded = blank(PW, PH);
  for (let i = 0; i < padded.data.length; i += 4) { padded.data[i] = B[0]; padded.data[i + 1] = B[1]; padded.data[i + 2] = B[2]; padded.data[i + 3] = 255; }
  for (let y = 0; y < img.height; y++) flat.data.copy(padded.data, ((y - oy) * PW - ox) * 4, y * img.width * 4, (y + 1) * img.width * 4);
  const out = resample(padded, sx - ox, sy - oy, sw, sh, size, size);
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
  mkdirSync(dirname(resolve(opt.out)), { recursive: true });
  writeFileSync(opt.out, encodePng(out));
  console.log(JSON.stringify({ out: opt.out, width: size, height: size, source: [r3(sx), r3(sy), r3(sw), r3(sh)] }));
  process.exit(0);
}

function measure(file, cellS, baseF, modeIn, label) {
  const img = load(file);
  const cell = rect(cellS, img, label ? `${label}-cell` : 'cell');
  // 量測範圍:有格位時只量格位四周各 pad 格(輸出只記檔名,不記本機路徑)
  const pad = num('pad', 1, 0, 4);
  const roi = cellS === undefined ? { x0: 0, y0: 0, x1: img.width, y1: img.height }
    : { x0: Math.max(0, Math.floor(cell.x - cell.w * pad)), y0: Math.max(0, Math.floor(cell.y - cell.h * pad)), x1: Math.min(img.width, Math.ceil(cell.x + cell.w * (1 + pad))), y1: Math.min(img.height, Math.ceil(cell.y + cell.h * (1 + pad))) };
  const inRoi = (p) => { const x = p % img.width, y = (p / img.width) | 0; return x >= roi.x0 && x < roi.x1 && y >= roi.y0 && y < roi.y1; };
  let base = null;
  if (baseF) { base = load(baseF); if (base.width !== img.width || base.height !== img.height) die(`--${label ? label + '-' : ''}base 尺寸 ${base.width}×${base.height} 和 ${file} 的 ${img.width}×${img.height} 不同`); }
  const d = img.data, n = img.width * img.height;
  let mode = modeIn;
  if (mode && !['add', 'alpha'].includes(mode)) die(`--mode 只能是 add 或 alpha:${mode}`);
  // 自動判斷只看量測範圍內的像素(範圍外的半透明邊不影響)
  if (!mode) { mode = 'add'; if (!base) for (let p = 0; p < n; p++) if (inRoi(p) && d[p * 4 + 3] < 255) { mode = 'alpha'; break; } }
  // 透明圖疊到黑底的 add 圖比較時,透明處 RGB 可能不是黑:add 模式下把 alpha 乘進亮度
  const aMul = (i) => d[i + 3] / 255;
  if (base && mode === 'alpha') die('--base 只能配 add 模式(畫面截圖沒有透明度)');
  const I = new Float32Array(n), C = new Float32Array(n * 3);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (!inRoi(p)) continue;   // 範圍外強度 0
    if (base) {
      const r = Math.max(0, d[i] - base.data[i]), g = Math.max(0, d[i + 1] - base.data[i + 1]), b = Math.max(0, d[i + 2] - base.data[i + 2]);
      I[p] = Math.max(r, g, b) / 255;
      // 顏色記「比特效出現前亮了多少」(每個通道的差):扣掉底下的符號與背景,和黑底圖量到的特效本身可以直接比
      C[p * 3] = r; C[p * 3 + 1] = g; C[p * 3 + 2] = b;
    } else {
      // 強度一律是「疊在黑底上看到的亮度」:alpha 模式 = RGB 最大值 × 透明度,和 add 模式同一把尺
      I[p] = Math.max(d[i], d[i + 1], d[i + 2]) / 255 * aMul(i);
      // 顏色一律記「疊在黑底上看到的顏色」:alpha 模式乘上透明度,和 add 模式(本來就是黑底)可以直接比
      const k = mode === 'alpha' ? d[i + 3] / 255 : 1;
      C[p * 3] = d[i] * k; C[p * 3 + 1] = d[i + 1] * k; C[p * 3 + 2] = d[i + 2] * k;
    }
  }
  const T = 0.1;
  let sum = 0, cx = 0, cy = 0, cover = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1, peak = 0;
  for (let p = 0; p < n; p++) {
    const v = I[p]; if (v > peak) peak = v;
    if (v < T) continue;
    const x = p % img.width, y = (p / img.width) | 0;
    sum += v; cx += v * x; cy += v * y; cover++;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const scale = Math.sqrt(cell.w * cell.h);   // 半徑以格子邊長(幾何平均)為單位
  if (!cover) return { file: basename(file), mode, base: !!base, cell: [cell.x, cell.y, cell.w, cell.h], empty: true, peak: r3(peak) };
  cx /= sum; cy /= sum;
  // 以重心為圓心,累積 50% / 90% 強度的半徑
  const ds = [];
  for (let p = 0; p < n; p++) if (I[p] >= T) { const x = p % img.width, y = (p / img.width) | 0; ds.push([Math.hypot(x - cx, y - cy), I[p]]); }
  ds.sort((a, b) => a[0] - b[0]);
  let acc = 0, r50 = null, r90 = null;
  for (const [r, v] of ds) { acc += v; if (r50 === null && acc >= sum * 0.5) r50 = r; if (r90 === null && acc >= sum * 0.9) { r90 = r; break; } }
  // 核心色:最亮 10% 的像素平均;主體色:強度在中間 25%–75% 的像素平均
  const idx = []; for (let p = 0; p < n; p++) if (I[p] >= T) idx.push(p);
  idx.sort((a, b) => I[b] - I[a]);
  const avg = (list) => { const s = [0, 0, 0]; for (const p of list) for (let k = 0; k < 3; k++) s[k] += C[p * 3 + k]; return s.map(v => v / Math.max(1, list.length)); };
  const core = avg(idx.slice(0, Math.max(1, Math.ceil(idx.length * 0.1))));
  const body = avg(idx.slice(Math.floor(idx.length * 0.25), Math.max(Math.floor(idx.length * 0.25) + 1, Math.ceil(idx.length * 0.75))));
  return {
    file: basename(file), mode, base: !!base, roi: [roi.x0, roi.y0, roi.x1 - roi.x0, roi.y1 - roi.y0], cell: [cell.x, cell.y, cell.w, cell.h],
    center: [r3((cx - cell.x) / cell.w), r3((cy - cell.y) / cell.h)],         // 0–1 = 在格子內,0.5,0.5 = 格子中心
    extent: [r3((minX - cell.x) / cell.w), r3((minY - cell.y) / cell.h), r3((maxX - minX + 1) / cell.w), r3((maxY - minY + 1) / cell.h)],
    r50: r3(r50 / scale), r90: r3(r90 / scale),
    softness: r3(r50 / Math.max(r90, 1e-6)),                                     // 越小 = 光集中在中心、外圍拖得越長
    cover: r3(cover / (cell.w * cell.h)),                                        // 亮起的面積 ÷ 一格面積
    level: r3(sum / cover), peak: r3(peak),                                      // 亮起處的平均強度、最大強度
    core: hex(core), body: hex(body),
  };
}

if (cmd === 'measure') {
  if (pos.length !== 1) die('用法:node fx.mjs measure <png> [--cell x,y,w,h] [--base <png>] [--mode add|alpha]');
  const m = measure(pos[0], opt.cell, opt.base, opt.mode);
  console.log(JSON.stringify(m));
  process.exit(m.empty ? 1 : 0);
}

// diff
if (pos.length !== 2) die('用法:node fx.mjs diff <ref.png> <ours.png> [--ref-cell …] [--ours-cell …] [--ref-base …] [--ours-base …] [--mode …] [--tol-* …]');
const ref = measure(pos[0], opt['ref-cell'], opt['ref-base'], opt.mode, 'ref');
const ours = measure(pos[1], opt['ours-cell'], opt['ours-base'], opt.mode, 'ours');   // 沒給 --mode 時各自判斷(參考是透明圖、我們是黑底圖也能比)
if (ref.empty || ours.empty) { console.log(JSON.stringify({ pass: false, error: `${ref.empty ? '參考' : '我們的'}圖量不到任何亮起的像素(強度都 < 0.1)`, ref, ours })); process.exit(1); }
const tol = { size: num('tol-size', 0.15, 0, 10), center: num('tol-center', 0.05, 0, 10), color: num('tol-color', 40, 0, 442), cover: num('tol-cover', 0.25, 0, 10), level: num('tol-level', 0.1, 0, 1) };
const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const dist = (a, b) => Math.hypot(...rgb(a).map((v, k) => v - rgb(b)[k]));
const rel = (a, b) => a === 0 ? (b === 0 ? 0 : Infinity) : Math.abs(b / a - 1);
const items = {
  r50: { ref: ref.r50, ours: ours.r50, diff: r3(rel(ref.r50, ours.r50)), tol: tol.size, note: '一半亮度集中的半徑(格子邊長為 1)' },
  r90: { ref: ref.r90, ours: ours.r90, diff: r3(rel(ref.r90, ours.r90)), tol: tol.size, note: '九成亮度的半徑 = 光暈實際看得到的大小' },
  softness: { ref: ref.softness, ours: ours.softness, diff: r3(rel(ref.softness, ours.softness)), tol: tol.size, note: '柔邊:越小外圍拖得越長' },
  center: { ref: ref.center, ours: ours.center, diff: r3(Math.hypot(ref.center[0] - ours.center[0], ref.center[1] - ours.center[1])), tol: tol.center, note: '亮度重心,格子中心 = 0.5,0.5' },
  cover: { ref: ref.cover, ours: ours.cover, diff: r3(rel(ref.cover, ours.cover)), tol: tol.cover, note: '亮起面積 ÷ 一格面積' },
  level: { ref: ref.level, ours: ours.level, diff: r3(Math.abs(ref.level - ours.level)), tol: tol.level, note: '亮起處的平均強度' },
  core: { ref: ref.core, ours: ours.core, diff: r3(dist(ref.core, ours.core)), tol: tol.color, note: '最亮 10% 的顏色' },
  body: { ref: ref.body, ours: ours.body, diff: r3(dist(ref.body, ours.body)), tol: tol.color, note: '中間亮度的顏色(光暈 / 物件主體)' },
};
for (const v of Object.values(items)) v.pass = v.diff <= v.tol;
const failed = Object.keys(items).filter(k => !items[k].pass);
console.log(JSON.stringify({ pass: failed.length === 0, failed, items, ref, ours }));
process.exit(failed.length ? 1 : 0);
