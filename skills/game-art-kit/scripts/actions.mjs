#!/usr/bin/env node
// game-art-kit:角色動作圖(立繪級的表情 / 姿勢集,不是動畫格),用 Codex(使用者 ChatGPT 方案額度)出圖。純 Node。
// 設定檔 actions.json(放 art/characters/<id>/actions/,格式見 SKILL.md「角色動作」);路徑一律相對 art/(--art 預設 = 設定檔往上三層)。
// 用法:
//   node actions.mjs prompt --config <actions.json> --action <id>      → 印這個動作送給 Codex 的提示詞
//   node actions.mjs gen    --config <actions.json> --action <id> --out-dir <過程目錄> --budget <累計檔> --limit <M> --run <派工 id> [--timeout 540]
//        出一張候選 → <過程目錄>/<動作>-<n>.png(n 自動往上編號,不覆蓋);追加 <過程目錄>/manifest.json。
//        codex exec --skip-git-repo-check --ephemeral -s read-only -C <空暫存目錄> --json -o <回覆檔> - -i <底圖>(子程序環境拿掉 OPENAI_API_KEY / CODEX_API_KEY);
//        先確認 `codex login status` 是 ChatGPT 登入(否則結束碼 2,不送出);每張先在累計檔記 1 張(超過 --limit → 結束碼 6,不送出)。
//        --json 事件白名單:item 只允許 agent_message、reasoning、todo_list、error 與 image_gen* 開頭的出圖工具;出現其他類型(指令執行、檔案讀寫、web_search、mcp_tool_call…)→ 不採用、結束碼 7(要停止剩下的動作)。
//        圖從 $CODEX_HOME/generated_images/<thread id>/(預設 ~/.codex)抄出,核對雜湊後刪掉該 thread 目錄(thread id 要是 UUID 樣式、realpath 在 generated_images 底下)。
//        manifest 不記本機絕對路徑($HOME、/Users/<名>、/home/<名> 換成 ~,generated_images 路徑換成 <codex>)。
//   node actions.mjs masks  --config <actions.json> --out <masks.png> [--image <png>]   anchor 預覽:黃十字 = 頭中心、橘框 = 頭像範圍(--image 預設底圖)
//   node actions.mjs sheet  --out <sheet.png> <底圖> <候選>... [--tile 360] [--cols N]   候選對照表(左上 = 底圖,其餘照參數順序)
// 結束碼:0 成功;2 用法 / 設定錯誤 / 不是 ChatGPT 登入;3 Codex 沒出圖(印 error 事件;"quota":true = 額度 / 用量上限,要停止);4 逾時(已殺整個程序群組);
//        6 超過張數上限(沒送出);7 Codex 用了白名單以外的工具(不採用,停止剩下的動作)。
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, basename } from 'node:path';
import { decodePng, encodePng, blank, resample } from './sprite.mjs';
import { openBudget, BudgetError, appendJsonItem } from './budget.mjs';
import { codexImage, loginMode, CodexMissing, NOT_CHATGPT } from './codex.mjs';
export { ALLOWED_ITEMS, redactSecrets, scrubPaths, parseEvents, loginMode } from './codex.mjs';

class Fail extends Error { constructor(m, c = 2, extra) { super(m); this.code = c; this.extra = extra; } }
const die = (m, c = 2, extra) => { throw new Fail(m, c, extra); };
const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = JSON.parse(readFileSync(join(KIT, 'templates', 'character-actions.json'), 'utf8'));
const load = (f) => { let b; try { b = readFileSync(f); } catch (e) { die(`讀不到 ${f}:${e.message}`); } return decodePng(b); };
const save = (f, img) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, encodePng(img)); };
const CODEX_TASK = `Generate exactly one image with your built-in image generation tool. Do not draw it with code and do not edit the attached image with scripts.
Do not run any commands, do not read, save, copy or change any file, do not search the web: just generate the image, then reply with only the word "done".
The attached image is the reference (model sheet). Follow the instructions below exactly.

---

`;

// ---------- 設定 ----------
export function loadConfig(file, artDir) {
  let c; try { c = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { die(`設定檔 ${file} 讀不到或不是 JSON:${e.message}`); }
  const art = artDir ? resolve(artDir) : resolve(dirname(file), '..', '..', '..');
  for (const k of ['name', 'pronoun', 'base', 'style', 'features', 'outfit']) if (c[k] == null) die(`actions.json 缺 ${k}`);
  if (!TEMPLATE.pronouns[c.pronoun]) die(`pronoun 只能是 ${Object.keys(TEMPLATE.pronouns).join(' / ')}`);
  if (/^\/|^[A-Za-z]:|\.\./.test(c.base)) die('base 要寫相對 art/ 的路徑(不寫本機絕對路徑、不用 ..)');
  return { c, art, basePath: join(art, c.base) };
}
const anchorOf = (c) => { const a = c.anchor ?? die('actions.json 缺 anchor({x,y,h},頭中心與頭高 0–1)'); if (![a.x, a.y, a.h].every(v => typeof v === 'number' && v > 0 && v <= 1)) die('anchor 的 x、y、h 都要是 0–1 的數字'); return a; };
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
export const ACTION_RE = /^[a-z0-9][a-z0-9_-]*$/;
export function prompt(c, id) {
  if (!ACTION_RE.test(id)) die(`動作名稱 ${id} 不合規(要符合 ${ACTION_RE})`);
  const t = TEMPLATE.actions.find(a => a.id === id), o = c.actions?.[id] ?? {};
  if (!t && !(o.expr && o.pose)) die(`動作 ${id} 不在範本裡,actions.json 的 actions.${id} 要自己給 expr 與 pose`);
  const pr = TEMPLATE.pronouns[c.pronoun];
  const expr = fill(o.expr ?? t.expr, pr), pose = fill(o.pose ?? t.pose, pr);
  const always = c.always ?? ''; // 畫風靠附上的預設圖(範本的 Art style 行要求與附圖一致),和原流程相同
  return fill(TEMPLATE.codex, { name: c.name, features: c.features, outfit: c.outfit, body: c.body ?? '', style: c.style, hands: c.hands ?? TEMPLATE.hands, expr, pose, allowed: o.extra ? ` except ${o.extra}` : '', always });
}

const nextN = (outDir, action) => { let n = 1; while (existsSync(join(outDir, `${action}-${n}.png`))) n++; return n; };
function appendManifest(outDir, entry) { mkdirSync(outDir, { recursive: true }); appendJsonItem(join(outDir, 'manifest.json'), entry); }

export async function gen(cfgFile, { action, outDir, budget, limit, run, art, timeout = 540 }) {
  const { c, basePath } = loadConfig(cfgFile, art);
  if (!existsSync(basePath)) die(`底圖 ${c.base} 不存在`);
  if (!run) die('缺 --run <派工 id>');
  let mode; try { mode = loginMode(); } catch (e) { if (e instanceof CodexMissing) die(e.message); throw e; }
  if (mode !== 'chatgpt') die(NOT_CHATGPT(mode));
  const text = prompt(c, action);
  const b = openBudget(budget, limit, '張');
  const used = b.reserve(1, `codex ${action}`); // 送出前先記;超過上限丟 BudgetError(結束碼 6)
  // 先佔好檔名(wx 獨佔建立),同一個動作平行出圖不會撞號;沒出圖就刪掉佔位檔
  mkdirSync(outDir, { recursive: true });
  let n = nextN(outDir, action);
  for (;; n++) { try { writeFileSync(join(outDir, `${action}-${n}.png`), '', { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; } }
  const file = `${action}-${n}.png`;
  // 被中止(Ctrl-C / Bash 逾時)時刪掉佔位檔,不留 0 位元組的圖(thread 目錄由 codex.mjs 刪)
  const r = await codexImage({ task: CODEX_TASK, text, ref: basePath, timeout, dst: join(outDir, file), onAbort: (thread, cleaned) => {
    rmSync(join(outDir, file), { force: true });
    try { appendManifest(outDir, { run, action, n: null, file: null, thread, thread_cleaned: cleaned, status: '被中止', budget_used: used, budget_limit: limit }); } catch { /* */ }
  } });
  if (r.spawnError) { rmSync(join(outDir, file), { force: true }); appendManifest(outDir, { run, action, status: `跑不了 codex:${r.spawnError.code ?? ''}`, budget_used: used, budget_limit: limit }); die(`跑不了 codex:${r.spawnError.message}`, 3); }
  const { code } = r;
  const entry = { run, action, n, file, prompt: text, thread: r.thread, reply: r.reply, usage: r.usage, violations: r.violations, budget_used: used, budget_limit: limit };
  if (code === 0) { entry.images = r.images; entry.sha256 = r.sha256; }
  entry.status = r.status ?? '失敗'; entry.thread_cleaned = r.cleaned;
  if (code !== 0) { rmSync(join(outDir, file), { force: true }); entry.file = null; entry.n = null; } // 佔位檔;失敗的不佔編號,manifest 不會出現同一個檔名兩筆
  if (code === 3) entry.errors = r.errors;
  // manifest 寫不進去(例如殘留的鎖)不能蓋掉出圖結果:改成警告
  try { appendManifest(outDir, entry); } catch (e) { entry.manifest_warning = `manifest 沒寫進去:${e.message}`; }
  const made_for_action = code === 0 ? readdirSync(outDir).filter(f => new RegExp(`^${action}-\\d+\\.png$`).test(f) && statSync(join(outDir, f)).size > 0).length : undefined;
  const res = { ok: code === 0, candidates_now: made_for_action, count: c.count ?? 2, status: entry.status, manifest_warning: entry.manifest_warning, ...(r.orphans.length ? { unclaimed_codex_dirs: r.orphans } : {}), file: code === 0 ? join(outDir, file) : null, action, n, thread: r.thread, thread_cleaned: r.cleaned, violations: entry.violations, errors: entry.errors, quota: r.quota, budget: { used, limit } };
  if (code) die(`${entry.status}${r.errors.length ? ':' + r.errors.join(' / ') : ''}`, code, res);
  return res;
}

// ---------- 預覽 / 對照表 ----------
export function maskPreview(cfgFile, { image, out, art }) {
  const { c, basePath } = loadConfig(cfgFile, art);
  const src = load(image ?? basePath), W = src.width, H = src.height;
  const img = blank(W, H), d = img.data;
  for (let i = 0; i < W * H; i++) { const a = src.data[i * 4 + 3] / 255; for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.round((src.data[i * 4 + k] * a + 128 * (1 - a)) * 0.6); d[i * 4 + 3] = 255; }
  const box = (x0, y0, x1, y1, rgb, t = 3) => { for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) if (x - x0 < t || x1 - x <= t || y - y0 < t || y1 - y <= t) { const o = (y * W + x) * 4; d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; } };
  const { x, y, h } = anchorOf(c), cx = x * W, cy = y * H, side = h * H * (c.avatar_zoom ?? 1.15);
  box(cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2, [255, 150, 30]);
  box(cx - 14, cy - 2, cx + 14, cy + 2, [255, 230, 0], 3); box(cx - 2, cy - 14, cx + 2, cy + 14, [255, 230, 0], 3);
  save(out, img);
  return { file: out, width: W, height: H, legend: '黃十字 = anchor 頭中心、橘框 = 頭像範圍' };
}

export function sheet(files, { out, tile = 360, cols }) {
  if (!files.length) die('sheet 至少要一張圖');
  const imgs = files.map(f => { const i = load(f); const w = Math.round(i.width * tile / i.height); return resample(i, 0, 0, i.width, i.height, w, tile); });
  const C = cols ?? Math.ceil(Math.sqrt(imgs.length)), R = Math.ceil(imgs.length / C), cw = Math.max(...imgs.map(i => i.width)), gap = 8;
  const s = blank(C * (cw + gap) + gap, R * (tile + gap) + gap); for (let i = 0; i < s.data.length; i += 4) { s.data[i] = s.data[i + 1] = s.data[i + 2] = 48; s.data[i + 3] = 255; }
  imgs.forEach((im, k) => { const ox = gap + (k % C) * (cw + gap) + Math.floor((cw - im.width) / 2), oy = gap + Math.floor(k / C) * (tile + gap);
    for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) { const o = (y * im.width + x) * 4, a = im.data[o + 3] / 255, t = ((oy + y) * s.width + ox + x) * 4; for (let c = 0; c < 3; c++) s.data[t + c] = Math.round(im.data[o + c] * a + 140 * (1 - a)); } });
  save(out, s);
  return { file: out, columns: C, rows: R, order: files.map(f => basename(f)) };
}

// ---------- CLI ----------
const isMain = (() => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  try {
    const [cmd, ...rest] = process.argv.slice(2);
    const f = {}, pos = [];
    for (let i = 0; i < rest.length; i++) { const a = rest[i]; if (a.startsWith('--')) f[a.slice(2)] = rest[++i] ?? die(`${a} 缺值`); else pos.push(a); }
    const cfg = () => f.config ?? die('缺 --config <actions.json>');
    const int = (k, def) => { const v = f[k] ?? def; if (v == null) die(`缺 --${k}`); if (!/^\d+$/.test(String(v)) || Number(v) < 1) die(`--${k} 要是正整數`); return Number(v); };
    let r;
    if (cmd === 'prompt') r = { prompt: prompt(loadConfig(cfg(), f.art).c, f.action ?? die('缺 --action')) };
    else if (cmd === 'gen') {
      if (f.engine && f.engine !== 'codex') die('--engine 目前只有 codex');
      r = await gen(cfg(), { action: f.action ?? die('缺 --action'), outDir: f['out-dir'] ?? die('缺 --out-dir'), budget: f.budget, limit: f.limit != null ? int('limit') : undefined, run: f.run, art: f.art, timeout: int('timeout', 540) });
    }
    else if (cmd === 'masks') r = maskPreview(cfg(), { image: f.image, out: f.out ?? die('缺 --out'), art: f.art });
    else if (cmd === 'sheet') r = sheet(pos, { out: f.out ?? die('缺 --out'), tile: int('tile', 360), cols: f.cols != null ? int('cols') : undefined });
    else die('用法:actions.mjs prompt | gen | masks | sheet(見檔頭)');
    console.log(JSON.stringify(r));
  } catch (e) {
    if (e instanceof Fail && e.extra) console.log(JSON.stringify(e.extra));
    console.error(`錯誤:${e instanceof Fail || e instanceof BudgetError || e?.usage ? e.message : e?.stack || e}`);
    process.exit(e instanceof Fail || e instanceof BudgetError ? e.code : e?.usage ? 2 : 2);
  }
}
