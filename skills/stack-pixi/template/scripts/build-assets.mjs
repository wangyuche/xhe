// 素材建置(stack-pixi):art/assets/assets.json(game-concept-artist 交件,1x 原圖)→ src/assets/<group>/ 的 1x / 0.5x、AVIF + PNG(不透明另出 JPG,PX-FMT-01 / 08)、manifest.json。
//   node scripts/build-assets.mjs [--src <art/assets 目錄>] [--budgets docs/performance-budgets.md]
//   預設 --src ../art/assets(相對這個專案)。產出進 git。超過「## 素材預算」的 KB 就結束碼 1(PX-PERF-07)。
//   需要 sharp(devDependency)。驗證用 scripts/schemas/validate.mjs(new-pixi.sh 從 game-art-kit/schemas 複製)。
//   畫質設定(選填)scripts/assets.config.json(PX-RES-06 / PX-FMT-09):
//     { "minifiedGroups": ["<group>"],   // 縮小顯示的細節素材:建 mipmap(manifest mipmap: true)、0.5x AVIF 用 Q70 4:4:4
//       "avif": { "<group>": { "0.5x": { "quality": 70, "chromaSubsampling": "4:4:4" } } } }   // 個別群組覆寫(合併在預設之上)
//   frames 一律重新打包:每格四邊外推 FRAME_PAD px、格距對齊 FRAME_ALIGN,manifest 記 offsetX/Y、strideX/Y、columns(1x px)。
import { mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { validate } from './schemas/validate.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  if (i < 0) return d;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) { console.error(`${n} 需要值\n用法:node scripts/build-assets.mjs [--src <art/assets 目錄>] [--budgets <md>]`); process.exit(2); }
  return v;
};
const SRC = resolve(ROOT, arg('--src', '../art/assets'));
const BUDGETS = resolve(ROOT, arg('--budgets', 'docs/performance-budgets.md'));
const OUT = join(ROOT, 'src/assets');
const MAX = { '1x': 2048, '0.5x': 1024 }; // PX-RES-01
// PX-FMT-09:1x Q60 4:4:4 與 PNG 看不出差異;0.5x Q50 4:2:0 對一般素材夠,但會抹掉縮小顯示細節素材的細線、讓紅色溢色
const AVIF = { '1x': { quality: 60, effort: 6, chromaSubsampling: '4:4:4' }, '0.5x': { quality: 50, effort: 6, chromaSubsampling: '4:2:0' } };
const AVIF_DETAIL = { '0.5x': { quality: 70, effort: 6, chromaSubsampling: '4:4:4' } };
const CONFIG_FILE = join(ROOT, 'scripts/assets.config.json');
function loadConfig() {
  if (!existsSync(CONFIG_FILE)) return { minifiedGroups: [], avif: {} };
  let c;
  try { c = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch (e) { console.error(`build-assets: scripts/assets.config.json 不是 JSON:${e.message}`); process.exit(1); }
  const bad = (m) => { console.error(`build-assets: scripts/assets.config.json ${m}`); process.exit(1); };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(c)) bad('頂層要是物件,例 {"minifiedGroups": [], "avif": {}}');
  for (const k of Object.keys(c)) if (!['$comment', 'minifiedGroups', 'avif'].includes(k)) bad(`未知欄位 ${k}(只有 minifiedGroups、avif)`);
  const minifiedGroups = c.minifiedGroups ?? [];
  if (!Array.isArray(minifiedGroups) || minifiedGroups.some((g) => typeof g !== 'string')) bad('minifiedGroups 要是群組名稱陣列');
  const avif = c.avif ?? {};
  if (!isObj(avif)) bad('avif 要是物件:{"<group>": {"0.5x": {"quality": 70}}}');
  for (const [g, tiers] of Object.entries(avif)) {
    if (!isObj(tiers)) bad(`avif.${g} 要是物件:{"0.5x": {"quality": 70}}`);
    for (const [t, o] of Object.entries(tiers)) {
    if (!['1x', '0.5x'].includes(t)) bad(`avif.${g} 的級別只能是 1x / 0.5x(實際 ${t})`);
    if (!isObj(o)) bad(`avif.${g}.${t} 要是物件:{"quality": 70, "chromaSubsampling": "4:4:4"}`);
    for (const [k, v] of Object.entries(o ?? {})) {
      if (k === 'quality' && !(Number.isInteger(v) && v >= 1 && v <= 100)) bad(`avif.${g}.${t}.quality 要是 1–100 的整數`);
      else if (k === 'chromaSubsampling' && !['4:4:4', '4:2:0'].includes(v)) bad(`avif.${g}.${t}.chromaSubsampling 只能是 4:4:4 / 4:2:0`);
      else if (k === 'effort' && !(Number.isInteger(v) && v >= 0 && v <= 9)) bad(`avif.${g}.${t}.effort 要是 0–9 的整數`);
      else if (!['quality', 'chromaSubsampling', 'effort'].includes(k)) bad(`avif.${g}.${t} 未知欄位 ${k}`);
    }
    }
  }
  return { minifiedGroups, avif };
}
const CONFIG = loadConfig();
const MINIFIED = new Set(CONFIG.minifiedGroups);
/** AVIF 參數:預設 → 縮小顯示群組的 0.5x 細節設定 → assets.config.json 的群組覆寫(PX-FMT-09)。 */
const avifFor = (group, tier) => ({ ...AVIF[tier], ...(MINIFIED.has(group) ? AVIF_DETAIL[tier] : undefined), ...CONFIG.avif[group]?.[tier] });
/**
 * PX-RES-06:frames sheet 重新打包,mipmap 才不會混到隔壁格。每格放在自己的格子裡(格距無條件進位到 FRAME_ALIGN 1x px),
 * 偏移 FRAME_PAD px,四邊外推(複製邊緣像素)FRAME_PAD px,其餘透明。mip 第 log2(FRAME_PAD) = 3 級(8×;0.5x 為 4×)以內都只取到自己的像素。
 */
const FRAME_PAD = 8;
const FRAME_ALIGN = 16;
const roundUp = (n, k) => Math.ceil(n / k) * k;
function frameLayout(f) {
  const strideX = roundUp(f.frameWidth + 2 * FRAME_PAD, FRAME_ALIGN), strideY = roundUp(f.frameHeight + 2 * FRAME_PAD, FRAME_ALIGN);
  // 放得進 PX-RES-01 的最少 texel(GPU 記憶體);同面積選比較接近正方形的
  let best;
  for (let columns = 1; columns <= f.count; columns++) {
    const rows = Math.ceil(f.count / columns);
    const W = columns * strideX, H = rows * strideY;
    if (W > MAX['1x'] || H > MAX['1x']) continue;
    const key = [W * H, Math.abs(W - H)];
    if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && key[1] < best.key[1])) best = { key, columns, rows, W, H };
  }
  if (!best) return undefined;
  return { columns: best.columns, rows: best.rows, width: best.W, height: best.H, strideX, strideY, offsetX: FRAME_PAD, offsetY: FRAME_PAD };
}
/** 一個級別的打包 sheet(k = 1 為 1x、0.5 為 0.5x):每格各自縮放、外推,放進自己的格子。 */
async function packFrames(src, f, lay, k) {
  const fw = f.frameWidth * k, fh = f.frameHeight * k, pad = FRAME_PAD * k;
  const parts = [];
  for (let i = 0; i < f.count; i++) {
    let img = sharp(src).extract({ left: (i % f.columns) * f.frameWidth, top: Math.floor(i / f.columns) * f.frameHeight, width: f.frameWidth, height: f.frameHeight });
    if (k !== 1) img = sharp(await img.png().toBuffer()).resize(fw, fh, { fit: 'fill' });
    const cell = await sharp(await img.png().toBuffer()).extend({ top: pad, bottom: pad, left: pad, right: pad, extendWith: 'copy' }).png().toBuffer();
    parts.push({ input: cell, left: (i % lay.columns) * lay.strideX * k, top: Math.floor(i / lay.columns) * lay.strideY * k });
  }
  return sharp({ create: { width: lay.width * k, height: lay.height * k, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(parts).png().toBuffer();
}
const IMAGE = new Set(['sprite', 'frames', 'tile', 'background', 'ui']);
const half = (n) => Math.max(2, Math.ceil(n / 2 / 2) * 2); // 0.5x:一半,無條件進位成偶數(PX-RES-04,同 MahjongParty)

const die = (m) => { console.error(`build-assets: ${m}`); process.exit(1); };
const file = join(SRC, 'assets.json');
if (!existsSync(file)) die(`找不到 ${file}`);
const doc = JSON.parse(readFileSync(file, 'utf8'));
const errs = validate('assets', doc, { root: SRC });
if (errs.length) die(`assets.json 不合 schema:\n  ${errs.join('\n  ')}`);

// 預算表:「## 素材預算」下的 | group | 1x_kb | 0.5x_kb |
function budgets() {
  if (!existsSync(BUDGETS)) return {};
  const md = readFileSync(BUDGETS, 'utf8');
  const sec = md.split(/^## /m).find((s) => s.startsWith('素材預算'));
  const out = {};
  for (const line of (sec ?? '').split('\n')) {
    const c = line.split('|').map((x) => x.trim());
    if (c.length >= 5 && /^[a-z0-9][a-z0-9-]*$/.test(c[1]) && c[1] !== 'group' && /^(\d+(\.\d+)?(\s|\(|$)|—|-|$)/.test(c[2])) { // 表頭(1x_kb)不算
      const n = (s) => (/^\d+(\.\d+)?/.test(s) ? parseFloat(s) : undefined);
      out[c[1]] = { '1x': n(c[2]), '0.5x': n(c[3]) };
    }
  }
  return out;
}
const BUDGET = budgets();

const groups = new Map();
for (const a of doc.assets) (groups.get(a.group) ?? groups.set(a.group, []).get(a.group)).push(a);
for (const g of [...MINIFIED, ...Object.keys(CONFIG.avif)]) if (!groups.has(g)) console.warn(`build-assets: assets.config.json 的群組 ${g} 不在 assets.json(拼錯?)`);

// 先檢查全部素材(尺寸、frames、上限),任何一項不合格就在動到既有產出之前結束
const metas = new Map();
for (const a of doc.assets) {
  if (!IMAGE.has(a.type)) continue;
  const meta = await sharp(join(SRC, a.files[0])).metadata();
  if (a.frames) {
    const { frameWidth: fw, frameHeight: fh, columns, count } = a.frames;
    if (fw % 2 || fh % 2) die(`${a.id}:frameWidth / frameHeight 要是偶數(0.5x 才能剛好一半、格子不偏移)`);
    const W = fw * columns, H = fh * Math.ceil(count / columns);
    if (meta.width !== W || meta.height !== H) die(`${a.id}:frames sheet 應剛好 ${W}×${H}(frameWidth × columns、frameHeight × rows),實際 ${meta.width}×${meta.height}`);
    if (!frameLayout(a.frames)) {
      const strideX = roundUp(fw + 2 * FRAME_PAD, FRAME_ALIGN), strideY = roundUp(fh + 2 * FRAME_PAD, FRAME_ALIGN);
      die(`${a.id}:frames 加 gutter 後(每格 ${fw}×${fh} → 格距 ${strideX}×${strideY},FRAME_PAD ${FRAME_PAD}、對齊 ${FRAME_ALIGN})${count} 格怎麼排都超過 ${MAX['1x']}²(PX-RES-01 / PX-RES-04 / PX-RES-06)。`
        + `請美術用 game-art-kit sprite.mjs density 降格數或密度重出(frames 的 2048 上限以 build-assets 加 gutter 後的打包為準,見 stack-pixi SKILL.md「frames 打包」),或 needs 減少格數 / 縮小顯示尺寸`);
    }
  } else {
    const W = Math.round(a.width * a.density), H = Math.round(a.height * a.density);
    // 容許 ±1 px(sprite.mjs density 的 1x 寬無條件捨去、density 取 4 位小數;同 validate.mjs)
    if (Math.abs(meta.width - W) > 1 || Math.abs(meta.height - H) > 1) die(`${a.id}:1x 應為 ${W}×${H}(顯示 × density),實際 ${meta.width}×${meta.height}`);
  }
  for (const tier of ['1x', '0.5x']) {
    if (a.frames) continue; // 上面已用打包後的版面檢查
    const w = tier === '1x' ? meta.width : half(meta.width);
    const h = tier === '1x' ? meta.height : half(meta.height);
    if (w > MAX[tier] || h > MAX[tier]) die(`${a.id}:${tier} ${w}×${h} 超過 ${MAX[tier]}²(PX-RES-01)`);
  }
  metas.set(a.id, meta);
}

// 既有 manifest:只有 build-assets 自己產生的(generatedBy)才會被覆寫或清理,而且只刪它列出的檔案;
// 手寫的 manifest(例如 boot 群組的 logo)有內容時拒絕覆寫,空的骨架 manifest 可以接手
const readManifest = (g) => { try { return JSON.parse(readFileSync(join(OUT, g, 'manifest.json'), 'utf8')); } catch { return undefined; } };
const ownedFiles = (m) => (m?.generatedBy === 'build-assets' ? Object.values(m.assets ?? {}).flatMap((e) => Object.values(e.files ?? {})) : []);
for (const g of groups.keys()) {
  const m = readManifest(g);
  if (m && m.generatedBy !== 'build-assets' && Object.keys(m.assets ?? {}).length) die(`src/assets/${g}/manifest.json 是手寫的而且有內容;assets.json 不能用同一個群組名(請改群組或把手寫素材移走)`);
}

// 1) 每個群組先產生到暫存資料夾(任何例外都清掉暫存)
const built = [];
process.on('exit', () => { for (const g of groups.keys()) rmSync(join(OUT, `.build-${g}`), { recursive: true, force: true }); });
let over = false;
for (const [group, list] of groups) {
  const dir = join(OUT, `.build-${group}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const manifest = { group, generatedBy: 'build-assets', assets: {} };
  const kb = { '1x': 0, '0.5x': 0 };
  for (const a of list) {
    const e = { type: a.type, files: {} };
    if (IMAGE.has(a.type)) {
      const src = join(SRC, a.files[0]);
      const meta = metas.get(a.id);
      const lay = a.frames ? frameLayout(a.frames) : undefined;
      for (const tier of ['1x', '0.5x']) {
        // frames:重新打包加 gutter(格寬高、pad、stride 都是偶數,0.5x 剛好一半、格子不偏移);其他圖一半後進位成偶數
        const w = tier === '1x' ? meta.width : half(meta.width);
        const h = tier === '1x' ? meta.height : half(meta.height);
        const img = lay ? sharp(await packFrames(src, a.frames, lay, tier === '1x' ? 1 : 0.5)) : sharp(src).resize(w, h, { fit: 'fill' });
        const base = `${a.id}@${tier}`;
        const outs = [[`${tier}.avif`, `${base}.avif`, img.clone().avif(avifFor(group, tier))]];
        if (a.opaque) outs.push([`${tier}.jpg`, `${base}.jpg`, img.clone().flatten().jpeg({ quality: 82, mozjpeg: true })]);
        else outs.push([`${tier}.png`, `${base}.png`, img.clone().png({ compressionLevel: 9 })]);
        for (const [key, name, pipe] of outs) {
          await pipe.toFile(join(dir, name));
          e.files[key] = name;
          if (name.endsWith('.avif')) kb[tier] += statSync(join(dir, name)).size / 1024;
        }
      }
      Object.assign(e, { width: a.width, height: a.height, density: a.density, anchor: a.anchor });
      if (a.nineSlice) { e.nineSlice = a.nineSlice; e.nineSlice1x = a.nineSlice1x; } // 顯示 px 與貼圖單位(1x px)
      if (a.stretchTo) e.stretchTo = a.stretchTo; // 九宮格預設拉伸到的顯示尺寸(素材改風格:交付的是生成比例的小版本)
      // 貼圖單位 = 1x px(0.5x 檔名 @0.5x,Pixi 依此換算);第 i 格在 (offsetX + (i % columns) × strideX, offsetY + floor(i / columns) × strideY)
      if (a.frames) e.frames = { ...a.frames, columns: lay.columns, offsetX: lay.offsetX, offsetY: lay.offsetY, strideX: lay.strideX, strideY: lay.strideY };
      if (a.frames || MINIFIED.has(group)) e.mipmap = true; // PX-RES-06
    } else {
      for (const f of a.files) {
        const ext = f.split('.').pop();
        const name = `${a.id}.${ext}`;
        copyFileSync(join(SRC, f), join(dir, name));
        e.files[ext] = name;
      }
      Object.assign(e, { durationSec: a.durationSec, loop: a.loop ?? false });
    }
    manifest.assets[a.id] = e;
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const b = BUDGET[group];
  for (const tier of ['1x', '0.5x']) {
    const lim = b?.[tier];
    const mark = lim === undefined ? '(預算未設定)' : kb[tier] > lim ? `✗ 超過 ${lim} KB` : `≤ ${lim} KB`;
    if (lim !== undefined && kb[tier] > lim) over = true;
    console.log(`${group} ${tier} AVIF ${kb[tier].toFixed(1)} KB ${mark}`);
  }
  built.push({ group, dir });
}
// 超過預算:不換上任何產出(既有檔案保持原樣)
if (over) {
  for (const { dir } of built) rmSync(dir, { recursive: true, force: true });
  die('素材超過預算(PX-PERF-07);既有產出未變更');
}

// 2) 全部成功才換上:只刪舊 manifest(build-assets 產生的)列出的檔案,保留手寫檔案
for (const { group, dir } of built) {
  const final = join(OUT, group);
  mkdirSync(final, { recursive: true });
  for (const f of ownedFiles(readManifest(group))) rmSync(join(final, f), { force: true });
  for (const f of readdirSync(dir)) renameSync(join(dir, f), join(final, f));
  rmSync(dir, { recursive: true, force: true });
}
// 3) assets.json 已經沒有的群組:只清 build-assets 產生過的
for (const g of existsSync(OUT) ? readdirSync(OUT) : []) {
  if (groups.has(g) || g.startsWith('.')) continue;
  const m = readManifest(g);
  if (m?.generatedBy !== 'build-assets') continue;
  for (const f of ownedFiles(m)) rmSync(join(OUT, g, f), { force: true });
  writeFileSync(join(OUT, g, 'manifest.json'), JSON.stringify({ group: g, generatedBy: 'build-assets', assets: {} }, null, 2) + '\n');
  console.log(`${g}:assets.json 已沒有這個群組,清空 build-assets 的產出`);
}
