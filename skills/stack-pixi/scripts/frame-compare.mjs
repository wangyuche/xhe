#!/usr/bin/env node
// PX-FX-05:特效前後逐格對照圖。before / after 兩個資料夾裡同名的 PNG(E2E fixture captureFrames 的輸出)逐列並排:左改前、右改後。
//   node frame-compare.mjs --before <dir> --after <dir> --out <png> [--project <Pixi 專案,用它的 sharp;預設目前目錄>] [--width <每格寬,預設 640>]
// 結束碼:0 成功、2 用法錯誤(含兩邊沒有同名檔)。只有一邊有的檔名列在輸出 JSON 的 onlyBefore / onlyAfter。
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { makeOpt, usageError } from './_cli.mjs';

const USAGE = '用法:node frame-compare.mjs --before <dir> --after <dir> --out <png> [--project <dir>] [--width <px>]';
const opt = makeOpt(process.argv.slice(2), USAGE);
const before = opt('--before'), after = opt('--after'), out = opt('--out');
if (!before || !after || !out) usageError('缺少 --before / --after / --out', USAGE);
for (const d of [before, after]) if (!existsSync(d)) usageError(`${d} 不存在`, USAGE);
const project = resolve(opt('--project', '.'));
const W = Number(opt('--width', '640'));
if (!(Number.isInteger(W) && W >= 64)) usageError('--width 要是 ≥ 64 的整數', USAGE);
let sharp;
try { sharp = createRequire(join(project, 'package.json'))('sharp'); } catch { usageError(`${project} 找不到 sharp(用 --project 指到 Pixi 專案)`, USAGE); }

const pngs = (d) => new Set(readdirSync(d).filter((f) => f.endsWith('.png')));
const b = pngs(before), a = pngs(after);
const names = [...b].filter((f) => a.has(f)).sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
if (!names.length) usageError('before / after 沒有同名的 PNG', USAGE);
const LABEL = 28, GAP = 8;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const label = (text, w) => Buffer.from(`<svg width="${w}" height="${LABEL}"><rect width="100%" height="100%" fill="#222"/><text x="8" y="20" font-family="sans-serif" font-size="16" fill="#fff">${esc(text)}</text></svg>`);
const rows = [];
let y = 0;
for (const n of names) {
  const [pb, pa] = await Promise.all([join(before, n), join(after, n)].map((p) => sharp(p).resize({ width: W }).png().toBuffer({ resolveWithObject: true })));
  const h = Math.max(pb.info.height, pa.info.height);
  rows.push({ input: label(`改前 ${n}`, W), left: 0, top: y }, { input: label(`改後 ${n}`, W), left: W + GAP, top: y });
  rows.push({ input: pb.data, left: 0, top: y + LABEL }, { input: pa.data, left: W + GAP, top: y + LABEL });
  y += LABEL + h + GAP;
}
await sharp({ create: { width: W * 2 + GAP, height: y, channels: 3, background: '#111' } }).composite(rows).png().toFile(resolve(out));
console.log(JSON.stringify({ ok: true, out: resolve(out), pairs: names.length, onlyBefore: [...b].filter((f) => !a.has(f)), onlyAfter: [...a].filter((f) => !b.has(f)) }));
