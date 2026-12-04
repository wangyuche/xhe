#!/usr/bin/env node
// PX-RES-01 / PX-PERF-07:src/assets/<group>/ 的 manifest 與檔案一致、尺寸上限、KB 預算。
//   node check-assets.mjs <專案目錄> [--budgets docs/performance-budgets.md] [--art <art/assets 目錄>] [--baseline <改動前的輸出.json>]
// - manifest 列的檔案都存在;目錄裡的素材檔都被 manifest 列到(沒有孤兒)。
// - PNG / JPG 尺寸:@1x ≤ 2048²、@0.5x ≤ 1024²(AVIF 與同級 PNG / JPG 同尺寸,由 build-assets 產生)。
// - 每個群組 AVIF 合計 ≤「## 素材預算」的 1x_kb / 0.5x_kb(未設定只列出)。
// - PX-RES-06(只看 build-assets 產生的 manifest,手寫的如 boot 不檢查):frames 要有 offsetX / offsetY / strideX / strideY(gutter ≥ 8 px)與 mipmap: true;
//   scripts/assets.config.json 的 minifiedGroups 群組,build-assets 產生的 manifest 每張圖要有 mipmap: true(否則 manifest 過期)。
// - --art:另外用 scripts/schemas/validate.mjs 驗 art/assets/assets.json(含檔案存在)。
// - 沒有任何 src/assets/<group>/manifest.json、也沒有 src/assets/early.ts(不是 stack-pixi 的素材結構,例如既有專案)→
//   結束碼 3、"layout":"absent",不是違規:改用專案自己的素材檢查,沒有就列為規則落差。有 early.ts(骨架專案)時照常逐群組報錯。
//   --art 的驗證在 layout absent 時照樣執行,有錯就結束碼 1。
// - --baseline:錯誤訊息完全相同才算既有;KB 預算超標以「群組 + 級別」比對,而且這次的 KB 不得大於基準的 KB。
import { readFileSync, readdirSync, statSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeOpt, usageError, loadBaseline, splitByBaseline, EXIT, MEDIA_RE } from './_cli.mjs';

const USAGE = '用法:node check-assets.mjs <專案目錄> [--budgets <md>] [--art <dir>] [--baseline <json>]';
const [dirArg, ...rest] = process.argv.slice(2);
if (!dirArg || dirArg.startsWith('--')) usageError('缺少 <專案目錄>', USAGE);
const dir = resolve(dirArg);
const opt = makeOpt(rest, USAGE);
const budgetsFile = resolve(dir, opt('--budgets', 'docs/performance-budgets.md'));
const artOpt = opt('--art');
const art = artOpt ? resolve(dir, artOpt) : undefined; // 和 --budgets 一樣相對專案目錄
const baselineFile = opt('--baseline');
// 預算超標訊息:`<group> <tier>: AVIF <kb> KB 超過預算 <lim> KB(PX-PERF-07)`
const BUDGET_RE = /^(\S+) (1x|0\.5x): AVIF ([\d.]+) KB 超過預算/;
const keyOf = (e) => { const m = BUDGET_RE.exec(String(e)); return m ? `budget:${m[1]}:${m[2]}` : String(e); };
const baseline = baselineFile ? loadBaseline(baselineFile, keyOf, USAGE) : undefined;
const baselineKb = new Map();
if (baselineFile) {
  const j = JSON.parse(readFileSync(baselineFile, 'utf8'));
  for (const e of [...(j.errors ?? []), ...(j.existing ?? [])]) { const m = BUDGET_RE.exec(String(e)); if (m) baselineKb.set(`budget:${m[1]}:${m[2]}`, parseFloat(m[3])); }
}
const errors = [];
const report = [];

function dims(file) {
  const fd = openSync(file, 'r');
  const b = Buffer.alloc(statSync(file).size);
  const n = readSync(fd, b, 0, b.length, 0);
  closeSync(fd);
  if (n < 24) return undefined; // 空檔或截斷
  if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < n - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return undefined;
}

function budgets() {
  if (!existsSync(budgetsFile)) return {};
  const sec = readFileSync(budgetsFile, 'utf8').split(/^## /m).find((s) => s.startsWith('素材預算')) ?? '';
  const out = {};
  for (const line of sec.split('\n')) {
    const c = line.split('|').map((x) => x.trim());
    const n = (s) => (/^\d+(\.\d+)?/.test(s ?? '') ? parseFloat(s) : undefined);
    if (c.length >= 5 && /^[a-z0-9][a-z0-9-]*$/.test(c[1]) && c[1] !== 'group' && /^(\d+(\.\d+)?(\s|\(|$)|—|-|$)/.test(c[2])) out[c[1]] = { '1x': n(c[2]), '0.5x': n(c[3]) }; // 表頭(1x_kb)不算
  }
  return out;
}

const B = budgets();
const FRAME_PAD_MIN = 8;
const IMAGE_TYPES = new Set(['sprite', 'frames', 'tile', 'background', 'ui']);
function minifiedGroups() {
  const f = join(dir, 'scripts/assets.config.json');
  if (!existsSync(f)) return new Set();
  let c;
  try { c = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { errors.push(`scripts/assets.config.json 不是 JSON:${e.message}`); return new Set(); }
  const list = c?.minifiedGroups ?? [];
  if (!Array.isArray(list) || list.some((g) => typeof g !== 'string')) { errors.push('scripts/assets.config.json 的 minifiedGroups 要是群組名稱(字串)陣列'); return new Set(); }
  return new Set(list);
}
const MINIFIED = minifiedGroups();
const root = join(dir, 'src/assets');
const MAX = { '1x': 2048, '0.5x': 1024 };
const groups = (existsSync(root) ? readdirSync(root) : []).filter((g) => !g.startsWith('.') && statSync(join(root, g)).isDirectory()); // .build-* 是 build-assets 的暫存
async function artErrors() {
  if (!art) return [];
  const v = join(dir, 'scripts/schemas/validate.mjs');
  if (!existsSync(v)) return ['找不到 scripts/schemas/validate.mjs'];
  const { validate } = await import(pathToFileURL(v).href);
  const af = join(resolve(art), 'assets.json');
  if (!existsSync(af)) return [`找不到 ${af}`];
  return validate('assets', JSON.parse(readFileSync(af, 'utf8')), { root: resolve(art) }).map((e) => `assets.json ${e}`);
}
const skeleton = existsSync(join(root, 'early.ts'));
if (!skeleton && !groups.some((g) => existsSync(join(root, g, 'manifest.json')))) {
  const ae = splitByBaseline(await artErrors(), keyOf, baseline);
  console.log(JSON.stringify({ ok: false, layout: 'absent', reason: `${root} 下沒有任何 <group>/manifest.json,也沒有 early.ts(不是 stack-pixi 素材結構)`, groups, errors: ae.fresh, existing: ae.existing, baseline: baselineFile ?? null }));
  process.exit(ae.fresh.length ? EXIT.violation : EXIT.layoutAbsent);
}
for (const g of groups) {
  const gdir = join(root, g);
  const mf = join(gdir, 'manifest.json');
  const files = readdirSync(gdir).filter((f) => MEDIA_RE.test(f));
  if (!existsSync(mf)) { if (files.length) errors.push(`${g}: 有素材檔但沒有 manifest.json`); continue; }
  let m;
  try { m = JSON.parse(readFileSync(mf, 'utf8')); } catch (e) { errors.push(`${g}/manifest.json 不是 JSON:${e.message}`); continue; }
  const listed = new Set();
  const kb = { '1x': 0, '0.5x': 0 };
  for (const [id, a] of Object.entries(m.assets ?? {})) {
    const generated = m.generatedBy === 'build-assets'; // 手寫的 manifest(例如 boot)不套 build-assets 的版面規則
    if (generated && a.frames) {
      const f = a.frames;
      const has = ['offsetX', 'offsetY', 'strideX', 'strideY'].every((k) => Number.isFinite(f[k]));
      if (!has) errors.push(`${g}/${id}: frames 沒有 offsetX / offsetY / strideX / strideY(格與格之間沒有 gutter,縮小或 mipmap 時會混到隔壁格,PX-RES-06)。改法:照 skills/stack-pixi/scripts/upgrade-files.txt 從範本補齊(build-assets.mjs、assets/index.ts、scene-manager.ts、layout.ts 等要一起換),重跑 npm run assets`);
      else if (f.offsetX < FRAME_PAD_MIN || f.offsetY < FRAME_PAD_MIN || f.strideX < f.frameWidth + 2 * f.offsetX || f.strideY < f.frameHeight + 2 * f.offsetY) errors.push(`${g}/${id}: frames gutter 不足(offset ${f.offsetX}×${f.offsetY}、stride ${f.strideX}×${f.strideY}、格 ${f.frameWidth}×${f.frameHeight};每邊至少 ${FRAME_PAD_MIN} px,PX-RES-06)。改法:用 stack-pixi 範本的 build-assets.mjs 重跑 npm run assets`);
    }
    if (generated && a.frames && a.mipmap !== true) errors.push(`${g}/${id}: frames 沒有 mipmap: true(build-assets 對 frames 一律開 mipmap;manifest 過期或 build-assets 是舊版,PX-RES-06)。改法:更新 build-assets.mjs 後重跑 npm run assets`);
    else if (generated && MINIFIED.has(g) && IMAGE_TYPES.has(a.type) && a.mipmap !== true) errors.push(`${g}/${id}: ${g} 列在 scripts/assets.config.json 的 minifiedGroups,但 manifest 沒有 mipmap: true(manifest 過期或 build-assets 是舊版,PX-RES-06)。改法:更新 build-assets.mjs 後重跑 npm run assets`);
    for (const [key, name] of Object.entries(a.files ?? {})) {
      listed.add(name);
      const p = join(gdir, name);
      if (!existsSync(p)) { errors.push(`${g}/${id}: 缺檔案 ${name}`); continue; }
      const tier = key.startsWith('0.5x') ? '0.5x' : key.startsWith('1x') ? '1x' : undefined;
      if (!tier) continue;
      if (/\.avif$/i.test(name)) kb[tier] += statSync(p).size / 1024;
      if (/\.(png|jpe?g)$/i.test(name)) {
        const d = dims(p);
        if (!d) errors.push(`${g}/${name}: 讀不到尺寸`);
        else if (d.w > MAX[tier] || d.h > MAX[tier]) errors.push(`${g}/${name}: ${d.w}×${d.h} 超過 ${MAX[tier]}²(PX-RES-01)`);
      }
    }
  }
  for (const f of files) if (!listed.has(f)) errors.push(`${g}/${f}: manifest 沒有列到(孤兒檔)`);
  for (const tier of ['1x', '0.5x']) {
    const lim = B[g]?.[tier];
    report.push({ group: g, tier, avif_kb: Math.round(kb[tier] * 10) / 10, budget_kb: lim ?? null });
    if (lim !== undefined && kb[tier] > lim) errors.push(`${g} ${tier}: AVIF ${kb[tier].toFixed(1)} KB 超過預算 ${lim} KB(PX-PERF-07)`);
  }
}
errors.push(...(await artErrors()));
const split = splitByBaseline(errors, keyOf, baseline);
// 預算超標:基準就超標也只有「沒有變更大」才算既有
const grew = (e) => { const m = BUDGET_RE.exec(String(e)); return m && parseFloat(m[3]) > (baselineKb.get(keyOf(e)) ?? -1); };
const fresh = [...split.fresh, ...split.existing.filter(grew)];
const existing = split.existing.filter((e) => !grew(e));
console.log(JSON.stringify({ ok: fresh.length === 0, groups: report, errors: fresh, existing, baseline: baselineFile ?? null }));
process.exit(fresh.length ? EXIT.violation : EXIT.ok);
