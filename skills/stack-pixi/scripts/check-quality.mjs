#!/usr/bin/env node
// 畫質與特效的結構檢查(PX-RES-06 / 08、PX-TEST-05、PX-FX-01 / 02 / 03),只檢查 stack-pixi 骨架產生的專案。
//   node check-quality.mjs <專案目錄> [--baseline <改動前的輸出.json>]
// 骨架專案 = 有 .stack-pixi.json(2026-12 起的骨架)或 src/assets/early.ts(更早的骨架);都沒有 = 外部專案 → 結束碼 3 "layout":"absent"。
// 檢查(骨架專案,舊骨架缺的檔案也算違規,訊息寫要從範本補什麼):
//   1. src/core/resolution.ts 的 MAX_RESOLUTION ≥ 3,src/core/app.ts 用 targetResolution() 並監聽 (resolution: …dppx)(PX-RES-08)。
//   2. tests/e2e/specs/quality.spec.ts 與 tests/e2e/quality-probe.ts 存在(PX-TEST-05);scene-manager.ts 有 checkTier、layout.ts 有 orientedFit(PX-RES-07)。
//   3. scripts/build-assets.mjs 是加 gutter 的版本(frameLayout)且讀 scripts/assets.config.json(PX-RES-06 / PX-FMT-09)。
//   4. src/scenes、src/components(不含 src/components/fx/)沒有在迴圈裡用 Graphics 畫圓 / 多邊形當光效(疊圓光暈、三角形放射光,PX-FX-01);
//      確定不是光效時在那一行或上一行加 `// fx-ignore: <理由>`。
//   5. 用到 src/components/fx/ 的特效元件時:design.ts 的 FX_TRIGGERS 不是空的(PX-FX-02)、budgets「## 特效」的 fx_particles_max 有數值(PX-FX-03)。
// 印一行 JSON {ok, layout, violations:[{rule, file, message, key}], existing};結束碼 0 / 1 / 2 / 3(同其他檢查)。
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './_strip.mjs';
import { makeOpt, usageError, loadBaseline, splitByBaseline, normText, EXIT } from './_cli.mjs';

const USAGE = '用法:node check-quality.mjs <專案目錄> [--baseline <json>]';
const [dirArg, ...rest] = process.argv.slice(2);
if (!dirArg || dirArg.startsWith('--')) usageError('缺少 <專案目錄>', USAGE);
const dir = resolve(dirArg);
const opt = makeOpt(rest, USAGE);
const baselineFile = opt('--baseline');
const keyOf = (v) => (typeof v === 'string' ? v : v.key);
const baseline = baselineFile ? loadBaseline(baselineFile, keyOf, USAGE) : undefined;

const has = (p) => existsSync(join(dir, p));
const read = (p) => (has(p) ? readFileSync(join(dir, p), 'utf8') : '');
const marker = has('.stack-pixi.json');
if (!marker && !has('src/assets/early.ts')) {
  console.log(JSON.stringify({ ok: false, layout: 'absent', reason: '沒有 .stack-pixi.json 也沒有 src/assets/early.ts(不是 stack-pixi 骨架產生的專案)', violations: [], existing: [] }));
  process.exit(EXIT.layoutAbsent);
}
const out = [];
const add = (rule, file, message, text = '') => out.push({ rule, file, message, key: `${rule}|${file}|${normText(text || message)}` });
const FROM = '照 skills/stack-pixi/scripts/upgrade-files.txt 從範本(skills/stack-pixi/template/)補齊整份清單(scene-manager.ts、layout.ts、assets/index.ts、tier.ts、design.ts 要一起換,只補一部分 typecheck 會壞);這一項是';

// 1. resolution
const res = stripComments(read('src/core/resolution.ts'));
const cap = /MAX_RESOLUTION\s*=\s*(\d+(?:\.\d+)?)/.exec(res);
if (!res) add('PX-RES-08', 'src/core/resolution.ts', `缺 src/core/resolution.ts(resolution 上限 3)。${FROM} src/core/resolution.ts 與 src/core/app.ts 的 watchResolution`);
else if (!cap || Number(cap[1]) < 3) add('PX-RES-08', 'src/core/resolution.ts', `MAX_RESOLUTION 是 ${cap ? cap[1] : '(找不到)'},應 ≥ 3(DPR 3 手機畫在 2 會被瀏覽器放大變糊)`);
const app = stripComments(read('src/core/app.ts'));
if (!/targetResolution\s*\(/.test(app) || !/\(resolution:/.test(app)) add('PX-RES-08', 'src/core/app.ts', `src/core/app.ts 沒有用 targetResolution() 或沒有監聽 (resolution: …dppx) 的 DPR 變化。${FROM} app.ts 的 watchResolution`);
// 2. quality E2E
for (const f of ['tests/e2e/specs/quality.spec.ts', 'tests/e2e/quality-probe.ts']) if (!has(f)) add('PX-TEST-05', f, `缺 ${f}(畫質 E2E)。${FROM} ${f}`);
// 2b. scene-manager / layout(tier upgrade, oriented fit): old copies import setTier, the probe imports orientedFit
if (!/checkTier\s*\(/.test(stripComments(read('src/core/scene-manager.ts')))) add('PX-RES-07', 'src/core/scene-manager.ts', `src/core/scene-manager.ts 是舊版(沒有 tierOf / checkTier 的級別升級,可能還在用已移除的 setTier)。${FROM} src/core/scene-manager.ts(合併:保留專案的 SCENES)`);
if (!/export function orientedFit/.test(read('src/core/layout.ts'))) add('PX-RES-07', 'src/core/layout.ts', `src/core/layout.ts 沒有 orientedFit()(SceneManager 與 quality-probe 選級別用)。${FROM} src/core/layout.ts`);
// 3. build-assets
const ba = read('scripts/build-assets.mjs');
if (!ba) add('PX-RES-06', 'scripts/build-assets.mjs', `缺 scripts/build-assets.mjs。${FROM}`);
else if (!/frameLayout/.test(ba) || !/assets\.config\.json/.test(ba)) add('PX-RES-06', 'scripts/build-assets.mjs', `scripts/build-assets.mjs 是舊版(frames 沒有 gutter、沒有 assets.config.json 的 minifiedGroups / avif)。${FROM} scripts/build-assets.mjs、scripts/assets.config.json,再重跑 npm run assets`);

// 4. Graphics glow
const SHAPE = /\.(circle|ellipse|poly|star|regularPoly|roundPoly)\s*\(/;
const LOOP = /\bfor\s*\(|\bwhile\s*\(|\.forEach\s*\(|Array\.from\s*\(|\.map\s*\(/;
// 光效字眼要是完整的字:先把 camelCase 拆開(drawGlow → draw Glow),再比字界;Array、highlight、flight 不算
const FXWORD = /\b(glow|glows|halo|halos|ray|rays|beam|beams|flare|flares|shine|sparkle|sparkles|spark|sparks|burst|aura|light|lights)\b/i;
const words = (t) => t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_$]/g, ' ');
const files = [];
const walk = (p) => {
  if (!existsSync(p)) return;
  for (const f of readdirSync(p)) {
    const full = join(p, f);
    if (statSync(full).isDirectory()) { if (f !== 'node_modules' && full !== join(dir, 'src/components/fx')) walk(full); continue; }
    if (/\.(m?ts|tsx|m?js)$/.test(f) && !/\.test\./.test(f)) files.push(full);
  }
};
walk(join(dir, 'src/scenes'));
walk(join(dir, 'src/components'));
for (const full of files) {
  const text = readFileSync(full, 'utf8');
  const raw = text.split('\n');
  const code = stripComments(text).split('\n');
  for (let i = 0; i < code.length; i++) {
    if (!SHAPE.test(code[i])) continue;
    const near = code.slice(Math.max(0, i - 6), i + 1).join('\n');
    const ctx = code.slice(Math.max(0, i - 15), i + 5).join('\n');
    if (!LOOP.test(near) || !FXWORD.test(words(ctx))) continue;
    if (/fx-ignore:/.test(raw[i] ?? '') || /fx-ignore:/.test(raw[i - 1] ?? '')) continue;
    const file = relative(dir, full);
    add('PX-FX-01', file, `${file}:${i + 1} 在迴圈裡用 Graphics 畫圖形做光效(疊圓會出色帶、多邊形是硬邊):改用 src/components/fx/ 的平滑漸層紋理(FxTextures + additive Sprite);不是光效就加 // fx-ignore: <理由>`, raw[i]);
  }
}

// 5. fx components in use
// 靜態 import 與動態 import('…') 都算
const usesFx = files.some((f) => /(?:from\s+|import\s*\(\s*)['"][^'"]*(?:components\/fx\/|\/fx\/(?:fx-textures|ParticleLayer|particles)['"])/.test(readFileSync(f, 'utf8')));
if (usesFx) {
  const design = stripComments(read('src/config/design.ts'));
  // 任何不是空陣列的初始值都算有設定(字面值、Object.keys(FX_TINT)、從別處匯入的清單…);`as const` / `satisfies …` 不算
  const decl = /FX_TRIGGERS\b[^=;]*=\s*/.exec(design);
  let init = '';
  if (decl) {
    const rest = design.slice(decl.index + decl[0].length);
    init = rest.startsWith('[') ? rest.slice(0, rest.indexOf(']') + 1 || undefined) : (/^[^;\n]*/.exec(rest)?.[0] ?? '');
    init = init.replace(/\s+(as\s+const|satisfies\s+.*)$/s, '').trim();
  }
  if (!decl || !init || /^\[\s*\]$/.test(init)) add('PX-FX-02', 'src/config/design.ts', '用了 src/components/fx/ 的特效,但 design.ts 的 FX_TRIGGERS 是空的或不存在:列出會觸發演出的素材 key,並在 FX_TINT 給每個 key 主色(src/config/fx-tint.test.ts 會檢查)');
  if (!has('src/config/fx-tint.test.ts')) add('PX-FX-02', 'src/config/fx-tint.test.ts', `缺 src/config/fx-tint.test.ts(FX_TRIGGERS 都在 FX_TINT 裡)。${FROM}`);
  const budgets = read('docs/performance-budgets.md');
  const sec = budgets.split(/^## /m).find((s) => s.startsWith('特效')) ?? '';
  if (!/\|\s*fx_particles_max\s*\|\s*\d/.test(sec)) add('PX-FX-03', 'docs/performance-budgets.md', '用了特效元件,但 docs/performance-budgets.md「## 特效」的 fx_particles_max 沒有數值(粒子池上限)');
}

const split = splitByBaseline(out, keyOf, baseline);
console.log(JSON.stringify({ ok: split.fresh.length === 0, layout: marker ? 'stack-pixi' : 'stack-pixi(舊骨架,沒有 .stack-pixi.json)', violations: split.fresh, existing: split.existing, baseline: baselineFile ?? null }));
process.exit(split.fresh.length ? EXIT.violation : EXIT.ok);
