#!/usr/bin/env node
// game-art-kit:素材改風格(參考別人的老虎機,只盤點「有哪些素材、角色、尺寸」,用 Codex 以新風格重新畫)。純 Node。
// 檔案(相對作業目錄的 art/;--art 預設 = plan.json 往上一層的上一層,即 art/restyle/plan.json → art/):
//   art/restyle/plan.json(schema/restyle-plan.schema.json)、style.json、anchor.png、budget.json(專案層級張數累計)、assets.needs.json;
//   art/out/<日期>-restyle/(過程目錄,後續派工沿用):trial-<n>.png、<id>-<n>.png、manifest.json、stage/(後處理暫存)。
// 用法:
//   node restyle.mjs plan-sources --inventory <inventory.json> [--inventory <說明頁那幾次的 inventory.json>]... [--plan <plan.json>(再併入 plan 現有的值,只加不刪)] → 合併後印 {source_fingerprints, source_stems}(貼進 plan.json;不含原檔名)
//   node restyle.mjs needs   --plan <plan.json> [--out <assets.needs.json>]  → plan → assets.needs.json(預設 art/restyle/assets.needs.json,並通過 needs 驗證)
//   node restyle.mjs prompt  --plan <plan.json> (--item <id> | --trial <n>) → 印送給 Codex 的提示詞(不含任務前言)
//   node restyle.mjs trial   --plan <plan.json> --n <1..3> --out-dir art/out/<日期>-restyle --budget art/restyle/budget.json --run <派工 id> [--timeout 540] [--redo]
//        風格試作(不附任何圖):高分符號 1、Wild、低分符號並排,依 plan.trials[n].interpretation → trial-<n>.png(已存在要加 --redo)
//   node restyle.mjs gen     --plan <plan.json> --item <id> --ref art/restyle/anchor.png --out-dir … --budget … --run <派工 id> [--timeout 540] [--redo]
//        整套出圖(只附 anchor.png,只代表畫風)→ <id>-<n>.png(n 往上編號)。先跳過:該 id 最新一筆 verdict: accepted、anchor_sha 與 subject_sha
//        都等於現在的值、沒加 --redo → 不送出,印 {"skipped":true,"file":…}。同 id 同雜湊成功生成的張數(跨派工、跨日期)已有 3 張 → 結束碼 5。
//   node restyle.mjs pending --plan <plan.json> [--art art] [--redo <id>]...
//        第二次派工的第 0 步預估:印這次要生成的 item(items[{id, reason}])、count、跳過的 skipped、已達 3 張的 blocked;判斷和 gen 的跳過共用(itemState)
//   node restyle.mjs verdict [--art art] --out-dir <過程目錄> --item <id> --n <n> accepted|rejected   看圖後寫入 manifest
//   node restyle.mjs pick    --plan <plan.json> --trial art/out/<日期>-restyle/trial-<n>.png [--repick]
//        trial 要是 manifest 裡 Codex 產生的那張(雜湊比對)→ 複製成 art/restyle/anchor.png,style.json 的 trial = n(其他欄位保留,沒有就建空白骨架);
//        已有 anchor:n 相同 → 沿用(reused: true);不同且沒加 --repick → 結束碼 2,印受影響要重畫的 id 與張數。
//   node restyle.mjs budget  --art art                    → 已用張數 = max(budget.json 的 used, 所有 art/out/*-restyle/manifest.json 的 kind: trial|item 筆數);
//        不一致印 consistent: false 與 diff(照常結束碼 0)
//   node restyle.mjs audit   --art art --plan <plan.json> → art/ 下每張 png / jpg / jpeg / webp / gif 的檔案雜湊(PNG 另算像素雜湊)前 16 碼不在 source_fingerprints;命中結束碼 1
//        (art/ 不存在:加 --allow-missing 才通過,印 missing: true;沒加 → 結束碼 2)
//   node restyle.mjs gameplay --plan <plan.json> [--file art/restyle/gameplay.md] [--deny <說明頁看到的原名稱>]... → 玩法規格(templates/gameplay.md)檢查:標題與順序固定、每節有內容、
//        符號表第一欄 = plan 每個 symbol-* 的 item id(不多不少)、寫明 RTP / 機率看不到、不含網址、原檔名詞幹與 --deny 的詞(錯誤只寫第幾個,不回顯);不通過結束碼 1
//   node restyle.mjs layout --plan <plan.json> [--file art/restyle/layout.json] → 畫面佈局檢查(格式見 layoutCheck 上方註解):id 是 plan 的 item id 或 area.<名稱>、box 在畫面內、
//        area.reels 一定要有、background / reel-frame / button / panel / logo 每項都有位置(offscreen 除外)、nineSlice 項目的框比邊框大、只有一個 layout 且方向與 design = plan.design、只收 id / box / z;不通過結束碼 1
//   node restyle.mjs anims --plan <plan.json> [--art art] [--needs <assets.needs.json>] [--needs-only]
//        中獎動畫檢查:plan 標 win_anim.has 的符號,assets.needs.json 要有 anim.<名稱>-win(frames 8 格 12 fps、尺寸同符號;needs 會自動產生),
//        assets.json 要已交付,而且 art/out/*-anim/quality.json 有交付的這張的 check --ref pass 與對照圖記錄、第一格符號雜湊 = 目前交付的符號
//        (--needs-only 只查 needs,第一次派工用);needs 有 plan 沒標的 anim.*-win 也不通過。錯誤指出要補什麼;不通過結束碼 1
//   node restyle.mjs cleanup [--stage art/out/<日期>-restyle/stage [--item <id>]] [--tmp $TMPDIR/game-art-kit/<name>/<派工 id>]
//        只刪 art/out/*-restyle/stage 底下與 $TMPDIR/game-art-kit/ 底下的路徑,其他拒絕(結束碼 2);--item 只刪該項的輸出(檔名 = <id>.<副檔名>、<id>.clean.<副檔名>、<id>-slices.<副檔名>;其他 item 的 id 不刪)
// trial / gen 的張數:不設上限(使用者 2026-12-02 取消),只記帳供回報:--budget 必須是 art/restyle/budget.json;送出前在鎖內讀累計
//   (和 manifest 筆數取大者)、先記 1 張(送出失敗也算),manifest 先寫一筆 status: pending,出圖後更新同一筆(ok / 沒出圖 / 逾時 / 不符合…)。
//   --limit 已取消:有給就結束碼 2(提醒照新版說明)。
// Codex 執行與保護同 actions.mjs(codex.mjs:ChatGPT 登入檢查、唯讀沙箱、空暫存工作目錄、事件白名單、環境白名單、thread 目錄清除、中止處理)。
// manifest 不記本機絕對路徑(refs 只會是 [] 或 ["restyle/anchor.png"])。
// 結束碼:0 成功;1 驗證 / audit 不通過;2 用法 / 設定錯誤 / 不是 ChatGPT 登入 / pick 需要 --repick;3 Codex 沒出圖("quota":true = 額度上限,要停止);
//        4 逾時;5 同 id 同雜湊已生成 3 次;7 Codex 用了白名單以外的工具(不採用、停止剩下的)。
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync, lstatSync, copyFileSync, renameSync, realpathSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, basename, relative, sep, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { LockError, appendJsonItem, updateJsonItems, withLock } from './budget.mjs';
import { codexImage, loginMode, CodexMissing, NOT_CHATGPT } from './codex.mjs';
import { decodePng } from './sprite.mjs';
import { planSources, mergeInventories, pixelHash, ROLES_FILE, stemHits, words } from './stems.mjs';
import { validate, winAnimId, WIN_ANIM } from '../schemas/validate.mjs';

class Fail extends Error { constructor(m, c = 2, extra) { super(m); this.code = c; this.extra = extra; } }
const die = (m, c = 2, extra) => { throw new Fail(m, c, extra); };
const T = JSON.parse(readFileSync(ROLES_FILE, 'utf8'));
const readJson = (f, what) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { return die(`讀不到 ${what} ${f}:${e.message}`); } };
const sha16 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);
const fileSha16 = (f) => sha16(readFileSync(f));
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
const posix = (p) => p.split(sep).join('/');
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
// 路徑不存在時:最近存在的上層轉實體路徑 + 剩下的部分
const realish = (p) => { let cur = resolve(p); const rest = []; while (!existsSync(cur)) { const up = dirname(cur); if (up === cur) return resolve(p); rest.unshift(basename(cur)); cur = up; } return join(realpathSync(cur), ...rest); };

// ---------- plan / 路徑 ----------
const artOf = (planPath, art) => art ? resolve(art) : resolve(dirname(resolve(planPath)), '..');
function loadPlan(planPath) {
  const plan = readJson(planPath, 'plan');
  const errs = validate('plan', plan);
  if (errs.length) die(`plan 驗證不通過(先修 plan 再跑 validate.mjs plan):${errs.slice(0, 5).join(';')}`);
  return plan;
}
const itemOf = (plan, id) => plan.items.find(i => i.id === id) ?? die(`plan 裡沒有 item ${id}`);
function loadStyle(art) {
  const f = join(art, 'restyle', 'style.json');
  if (!existsSync(f)) die('沒有 art/restyle/style.json:先 pick 選定試作並寫風格描述');
  const s = readJson(f, 'style.json');
  if (!s.style || typeof s.style !== 'string') die('style.json 的 style(英文風格描述)是空的:依選定詮釋與修改意見寫好再出圖');
  return s;
}
// 過程目錄:art/out/<日期>-restyle
function checkOutDir(art, outDir) {
  const o = resolve(outDir);
  if (dirname(o) !== join(art, 'out') || !/^[^/]+-restyle$/.test(basename(o))) die(`--out-dir 要是 art/out/<日期>-restyle(收到 ${outDir})`);
  return o;
}
function restyleDirs(art) {
  const out = join(art, 'out');
  if (!existsSync(out)) return [];
  return readdirSync(out).filter(d => /-restyle$/.test(d) && statSync(join(out, d)).isDirectory()).sort().map(d => join(out, d));
}
// manifest 存在但讀不懂 → 停(結束碼 2):當成空的會讓 3 張上限與 accepted 跳過失效、重複花額度
const readManifest = (dir) => { const f = join(dir, 'manifest.json'); if (!existsSync(f)) return []; let m; try { m = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { die(`${f} 壞了(不是 JSON:${e.message}):不要猜,請檢查或從 .broken-* / git 還原`); } if (!Array.isArray(m?.items)) die(`${f} 格式不對(要有 items 陣列)`); return m.items; };
// 依時間順序(目錄名 = 日期開頭,同目錄依追加順序)
// 依紀錄時間(at)排序:後續派工可能沿用較早日期的過程目錄,目錄名的順序不等於時間順序;沒有 at 的舊紀錄照目錄與追加順序排在前面
const allEntries = (art) => restyleDirs(art).flatMap(dir => readManifest(dir).map(e => ({ dir, e }))).map((x, i) => ({ x, i })).sort((p, q) => ((p.x.e.at ? Date.parse(p.x.e.at) : 0) - (q.x.e.at ? Date.parse(q.x.e.at) : 0)) || p.i - q.i).map(({ x }) => x);
// 正在出圖的紀錄:status pending 且 15 分鐘內(Codex 單張上限 540 秒;更舊的 pending 是被 SIGKILL 留下的,不擋)
const inFlight = (entries, pred) => entries.some(({ e }) => e.status === 'pending' && pred(e) && e.at && Date.now() - Date.parse(e.at) < 15 * 60 * 1000);
// 已交付的尺寸和 plan 不同(「尺寸改 <id>=…」之後):不用重畫,拿 accepted 那張重做後處理與交付。回傳原因或 null
export function needsReprocess(art, item) {
  const f = join(art, 'assets', 'assets.json'); if (!existsSync(f)) return null;
  let a; try { a = JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
  const d = (a.assets ?? []).find(x => x?.id === item.id); if (!d) return null;
  const diff = [];
  if (d.width !== item.width || d.height !== item.height) diff.push(`顯示尺寸 ${d.width}×${d.height} → ${item.width}×${item.height}`);
  const st = item.stretch_to ?? null, dt = d.stretchTo ?? null;
  if (JSON.stringify(st) !== JSON.stringify(dt)) diff.push(`stretchTo ${JSON.stringify(dt)} → ${JSON.stringify(st)}`);
  return diff.length ? diff.join(';') : null;
}
const countGenerated = (art) => allEntries(art).filter(({ e }) => e.kind === 'trial' || e.kind === 'item').length;

// ---------- 提示詞 ----------
export function trialPrompt(plan, n) {
  const t = plan.trials.find(x => x.n === n) ?? die(`plan.trials 沒有 n = ${n}`);
  const first = (role) => plan.items.find(i => i.role === role)?.subject;
  return fill(T.trial, { high: first('symbol-high') ?? T.fallback.high, wild: first('symbol-wild') ?? T.fallback.wild, low: first('symbol-low') ?? T.fallback.low, interpretation: t.interpretation, aspect: T.aspects.landscape });
}
export function itemPrompt(plan, style, item) {
  if (item.role === 'logo' && !plan.title) die('logo 要有 plan.title(簡報的「新標題」)');
  const role = fill(T.roles[item.role] ?? die(`沒有 role ${item.role} 的範本`), { title: plan.title ?? '' });
  return fill(T.item, { role_text: role, subject: item.subject, style: style.style, palette: style.palette || '-', line: style.line || '-', avoid: style.avoid || '-', aspect: T.aspects[item.gen_aspect] });
}

// ---------- 玩法規格(art/restyle/gameplay.md,給試玩版照做)----------
const GAMEPLAY_TEMPLATE = join(dirname(ROLES_FILE), 'gameplay.md');
// 玩法規格才放行的玩法用詞(說明玩法一定會用到;其他檢查(plan 的 subject、style.json、提示詞)照樣把它們當原檔名詞)
export const GAMEPLAY_TERMS = ['jackpot', 'ways', 'multiplier', 'respin', 'cascade', 'grand', 'major', 'minor', 'mini', 'line', 'lines', 'payline', 'paylines', 'reel', 'reels', 'free', 'spin', 'spins', 'bet', 'win', 'wins', 'scatter', 'wild', 'bonus', 'feature', 'auto', 'turbo'];
function legacyComments() { const j = readJson(join(dirname(GAMEPLAY_TEMPLATE), 'gameplay.legacy-comments.json'), 'gameplay.legacy-comments.json'); if (!Array.isArray(j?.comments) || j.comments.some(c => typeof c !== 'string')) die('templates/gameplay.legacy-comments.json 的 comments 要是字串陣列(kit 檔案壞了)'); return j.comments; }
export const GAMEPLAY_SECTIONS = ['盤面', '中獎計算', '符號與賠率', '特殊符號', '特殊玩法', '押注', '流程', '無法從畫面判定'];
// --deny 比對:英數詞用 stems.mjs 的 words() 分詞(camelCase、連字號都會切開),每個詞展開所有單數候選(-s / -es / -ies → -y),
// 候選有交集就算同一個詞,比連續詞序列;另把名稱連寫(TigerClaw → tigerclaw)和文中相鄰 1–4 個詞連寫比(Tiger Claw / Tiger-Claw / TigerClaw 都算)。
// 含中日韓字的名稱:兩邊去空白後找子字串;只有 1 個中日韓字的(發、福)太短會撞到一般用字 → 不比對,列在 ignored_short。
// 名稱只有一個詞且是老虎機通用符號名(SLOT_GENERIC:Wild、Scatter、Bonus…)→ 不比對,列在 ignored。
const SLOT_GENERIC = new Set(['wild', 'scatter', 'bonus', 'free', 'spin', 'spins', 'jackpot', 'multiplier', 'respin', 'ways', 'line', 'lines', 'bet', 'win']); // 只有符號名;jackpot 等級名(Grand、Mini…)與 Turbo、Cascade 可能是遊戲名,照樣比對(等級名不要放 --deny)
// 單數候選只留 3 個字母以上的(bus 不會變成 bu);原詞本身一定保留
const cands = (w) => new Set([w, ...[w.endsWith('ies') ? w.slice(0, -3) + 'y' : w, w.endsWith('es') ? w.slice(0, -2) : w, w.endsWith('s') ? w.slice(0, -1) : w].filter(x => x.length >= 3)]);
// 撇號先拿掉(Gonzo's → gonzos,單數候選含 gonzo),文字與名稱兩邊都做
const noApos = (x) => String(x).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’ʼ`]/g, ''); // 也去重音(Pokémon = Pokemon)
const CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;
const same = (a, b) => { for (const x of a) if (b.has(x)) return true; return false; };
export function denyHits(text, deny) {
  const lowNS = noApos(text).toLowerCase().replace(/\s+/g, ''), raw = words(noApos(text)), toks = raw.map(cands);
  const hits = [], ignored = [], ignored_short = [], checked = [];
  deny.forEach((d0, i) => {
    const d = String(d0).trim(); if (!d) return;
    if (CJK.test(d)) {
      const dn = noApos(d).toLowerCase().replace(/\s+/g, '');
      if ([...dn].length < 2) { ignored_short.push(i + 1); return; }
      checked.push(i + 1); if (lowNS.includes(dn)) hits.push(i + 1); return;
    }
    const dw = words(noApos(d)); if (!dw.length) return;
    if (dw.length === 1 && [...cands(dw[0])].some(c => SLOT_GENERIC.has(c))) { ignored.push(i + 1); return; }
    checked.push(i + 1); const dt = dw.map(cands);
    for (let k = 0; k + dt.length <= toks.length; k++) if (dt.every((c, j) => same(c, toks[k + j]))) { hits.push(i + 1); return; }
    const dj = cands(dw.join('')); if (dw.join('').length < 4) return;
    for (let k = 0; k < raw.length; k++) for (let n = 1; n <= 4 && k + n <= raw.length; n++) if (n + dw.length > 2 && same(cands(raw.slice(k, k + n).join('')), dj)) { hits.push(i + 1); return; }
  });
  return { hits, ignored, ignored_short, checked };
}
export function gameplayCheck(planPath, { file, art: artArg, deny = [] } = {}) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg);
  const f = resolve(file ?? join(art, 'restyle', 'gameplay.md'));
  if (!existsSync(f)) die(`沒有 ${f}:從 game-art-kit/templates/gameplay.md 複製後填寫`);
  const raw = readFileSync(f, 'utf8'), errs = [];
  const text = raw.replace(/<!--[\s\S]*?-->/g, '').replace(/^```[\s\S]*?^```[^\n]*$/gm, ''); // 註解與 ``` 區塊不算「內容」(只用在節是否空白、結構;區塊裡的 ## 不當節標題)
  // 網址 / 詞幹 / --deny 檢查整份原文(註解也會進 git),只扣掉和範本一字不差的範本註解(範本自己的 Ways、Jackpot 等詞不算)
  const tplComments = new Set([...(readFileSync(GAMEPLAY_TEMPLATE, 'utf8').match(/<!--[\s\S]*?-->/g) ?? []), ...legacyComments()]); // 舊版範本的註解也算(從舊範本複製的檔案不會因範本改字而失敗)
  const scan = raw.replace(/<!--[\s\S]*?-->/g, (c) => tplComments.has(c) ? c.replace(/[^\n]/g, '') : c); // 範本註解換成同樣行數的空行,行號和原檔一致
  const firstLine = text.split('\n').find(l => l.trim());
  if (firstLine?.trim() !== '# 玩法規格') errs.push('第一行(註解以外的第一個非空行)要是「# 玩法規格」');
  // 依序切出各節(## 標題),標題與順序固定
  const heads = [...text.matchAll(/^## (.+?)\s*$/gm)].map(m => ({ name: m[1], at: m.index, end: m.index + m[0].length }));
  const names = heads.map(h => h.name);
  if (JSON.stringify(names) !== JSON.stringify(GAMEPLAY_SECTIONS)) errs.push(`節標題要剛好是(依序):${GAMEPLAY_SECTIONS.join('、')};目前是:${names.join('、') || '(沒有)'}`);
  const body = {};
  heads.forEach((h, i) => { body[h.name] = text.slice(h.end, i + 1 < heads.length ? heads[i + 1].at : text.length).trim(); });
  for (const n of GAMEPLAY_SECTIONS) if (n in body && !body[n].replace(/[|\-\s]/g, '').replace(/itemid角色3連4連5連/, '')) errs.push(`「${n}」是空的:看不到就寫「見無法從畫面判定」並在最後一節說明`);
  if (body['無法從畫面判定'] != null && !/rtp|機率|return to player|返還率|回報率/i.test(body['無法從畫面判定'])) errs.push('「無法從畫面判定」要寫明實際機率 / RTP 看不到、試玩版用自己的權重模擬');
  // 符號表:本節第一張表(連續的表格行;分隔行略過),第一欄是 plan 的 item id;每個 symbol-* 都要列,不能有 plan 沒有的 id
  // 本節整個看不到(只寫「見無法從畫面判定」、沒有表格)→ 不檢查表格(試玩版會因此 BLOCKED 要「玩法修正」)
  const sec = body['符號與賠率'];
  if (sec != null) {
    const lines = sec.split('\n'), isRow = (l) => l.trim().startsWith('|');
    const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    const isSep = (l) => isRow(l) && cells(l).every(c => /^:?-{1,}:?$/.test(c));
    // 表格起點 = 下一行是分隔行(|---|)的表頭行;之後連續的表格行到第一個非表格行為止
    const s0 = lines.findIndex((l, k) => isRow(l) && !isSep(l) && k + 1 < lines.length && isSep(lines[k + 1]));
    const table = []; if (s0 >= 0) for (let k = s0; k < lines.length && isRow(lines[k]); k++) table.push(lines[k]);
    const dataRows = table.slice(1).filter(l => !isSep(l)).map(cells); // 第一行是表頭
    if (!table.length && /見無法從畫面判定/.test(sec)) { /* 看不到賠率:不檢查表格 */ }
    else {
      const ids = dataRows.map(r => r[0]?.replace(/`/g, '')).filter(Boolean);
      const want = plan.items.filter(i => i.role.startsWith('symbol-')).map(i => i.id);
      const miss = want.filter(id => !ids.includes(id)), extra = ids.filter(id => !want.includes(id)), dup = [...new Set(ids.filter((id, k) => ids.indexOf(id) !== k))];
      if (!dataRows.length) errs.push('「符號與賠率」要有表格,第一欄是 item id(整節看不到才只寫「見無法從畫面判定」)');
      if (miss.length) errs.push(`符號表少了 plan 裡的符號:${miss.join(', ')}`);
      if (extra.length) errs.push(`符號表有 plan.json 沒有的符號 id:${extra.join(', ')}(只列 plan 的 symbol-* item id,不用原遊戲的符號名,也不列背景 / UI)`);
      if (dup.length) errs.push(`符號表的 id 重複:${dup.join(', ')}`);
      // 賠率格(第 3 欄起):數字(可帶 x / × / 倍 / 千分位)、「無連線賠率」或「見無法從畫面判定」,不能空白
      const PAY = /^(\d[\d,]*(\.\d+)?\s*(x|×|倍)?|[x×]\s*\d[\d,]*(\.\d+)?|-|無連線賠率|見無法從畫面判定)$/i; // 只有半形 - = 這個連數不賠(— / – 常表示看不到,不收)
      const badCells = dataRows.filter(r => r.length < 3 || r.slice(2).some(c => !PAY.test(c.replace(/`/g, '').trim()))).map(r => r[0]);
      // 整列都是 -:分不出「不賠」和「看不到 / 沒有連線賠率」→ 要改填「無連線賠率」或「見無法從畫面判定」
      const allDash = dataRows.filter(r => r.length >= 3 && r.slice(2).every(c => /^-$/.test(c.replace(/`/g, '').trim()))).map(r => r[0]);
      if (allDash.length) errs.push(`符號表整列都是 -:${allDash.join(', ')}(沒有連線獎填「無連線賠率」,看不到填「見無法從畫面判定」)`);
      if (badCells.length) errs.push(`符號表的賠率格要是數字、半形 -(這個連數不賠)、「無連線賠率」或「見無法從畫面判定」(不能空白;— / – 不收,看不到就寫見無法從畫面判定):${badCells.join(', ')}`);
    }
  }
  // 網址:有協定的、// 開頭的、www. 開頭的、常見頂級網域結尾的主機名(有沒有路徑都擋;第一段要以字母開頭,1.5x、2.Wild/ 這類不算)
  // plan 的 item id(symbol.club、ui.bet…)長得像網域,先換掉再比;另擋 IPv4、localhost、*.local(區網位址不進 git)
  const AMBIG = 'bet|vip|games|game|club|app|fun|me|tv|online|site|win|info|ai|in|id|my|us|ca|io|studio|tech|ltd|inc|gl|ws|fm|ly';
  const COMMON = 'com|net|org|co|tw|jp|cn|hk|kr|sg|uk|de|eu|asia|biz|dev|xyz|casino|cc|gg|ph|vn|ru|th|br|mx|au|nz|fr|es|it|pt|nl|se|ch|pl|tr|ua|cz';
  const ids = new Set([...plan.items.map(i => i.id), ...LAYOUT_AREAS.map(n => `area.${n}`)]), urlScan = scan.replace(/[a-z0-9]+(\.[a-z0-9-]+)+/gi, (m, _g, off, all) => (ids.has(m) || ids.has(m.replace(/-(\d+|slices)$|\.clean$/, ''))) && !(all[off + m.length] === '/' && /[A-Za-z0-9]/.test(all[off + m.length + 1] ?? '') && new RegExp(`\\.(${COMMON}|${AMBIG})$`, 'i').test(m) && !ids.has((all.slice(off + m.length + 1).match(/^[a-z0-9]+(\.[a-z0-9-]+)+/i) ?? [''])[0])) ? 'ITEMID' : m); // item id / area.* 後接「/英數」不換(ui.bet/promo、area.bet/promo 是網址);symbol.wild/symbol.high1 照換
  // 網域:協定、//、www.、「host.tld/路徑」、常見與東南亞頂級網域都不分大小寫;和玩法用字重疊的(.bet .vip .games .club .app .fun .in .id .my …)遇到「小寫詞.大寫開頭」(句子沒空格,如 pays.Bet)才放過。
  // 錯誤訊息只列行號,不回顯命中的文字(可能是原廠商網域);見下方
  // 命中只回報行號與種類,不回顯內容(可能是原廠商網域)。玩法常用字.Bet / Win…(Max.Bet)可能是句點後少空格的句子,另外提示;其他一律要刪掉
  const lineOf = (idx) => urlScan.slice(0, idx).split('\n').length;
  const domHits = [], sentenceHits = [];
  // 句子:前面是玩法常用英文字、後面是 Bet / Win / In / Me / My / Us / Id(Max.Bet、Total.Win、Line.Bet,後面可接 / 或空白);Vendor.Bet 這類前面是其他字的一律當網域
  // 句子開頭的常見字(玩法字與一般英文):只有「這些字.Bet / Win…」才可能是句點後少空格,其他一律當網域
  const SENT_WORDS = 'max|min|total|line|each|per|any|all|free|big|mega|bonus|wild|scatter|spin|auto|the|your|to|and|or|pays|pay|wins|bets|lines|spins|credit|credits|coin|coins|symbol|symbols|reel|reels|ways|jackpot|multiplier|multipliers|feature|cascade|respin|round|rounds|game|games|mode|it|this|that|is|are|then|now|here|there';
  const SENT = new RegExp(`^(${SENT_WORDS})\\.(Bet|Win|In|Me|My|Us|Id)(\\/(?![A-Za-z0-9]).*)?$`, 'i'); const isSentence = (x) => SENT.test(String(x).trim()) && /\.[A-Z]/.test(x); // 後面只能是結尾或「/ + 非英數」(Max.Bet/總注);/slots/… 這類英數路徑一律算網址
  for (const re of [/https?:\/\/[^\s)）」]*/gi, /(?:^|[\s(（「'"])(\/\/[\w-][^\s)）」]*)/gi, /\bwww\.[a-z0-9-]+\.[^\s)）」]*/gi, /\b[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,24}\/(?:[^\s)）」]+|(?=[\s)）」])|$)/gim, new RegExp(`\\b[a-z][a-z0-9-]*(?:\\.[a-z0-9-]+)*\\.(?:${COMMON})\\b`, 'gi')])
    for (const m of urlScan.matchAll(re)) { const at = m.index + (m[1] != null ? m[0].length - m[1].length : 0); const host = m[0].replace(/\/.*$/s, ''); if (/^(layout|gameplay|plan|style|assets|assets\.needs|budget|manifest|sheet|anchor|storyboard|STYLE)\.(json|md|png)$/i.test(host) && /^[^/]*\/(?![A-Za-z0-9])/.test(m[0])) continue; /* kit 檔名後面沒有英數路徑才放過(plan.md/rules 照擋) */ (isSentence(m[0]) ? sentenceHits : domHits).push(lineOf(at)); } // 檔名(layout.json/)不算;max.Bet/總注 這類「小寫.玩法字」和 AMBIG 迴圈的 pays.Bet 一樣放過,其他(slotvendor.Com、vendor.Tw/)照擋 // // 那條的前綴(換行 / 括號)不算;Max.Bet/總注 這類句子另外提示
  for (const m of urlScan.matchAll(new RegExp(`\\b([a-z][a-z0-9-]*(?:\\.[a-z0-9-]+)*)\\.(${AMBIG})\\b`, 'gi'))) {
    // 放過:小寫的句子常見字 + 大寫的 Bet / Win / In / Me / My / Us / Id(pays.Bet、max.Bet),或首字大寫的押注字 + Bet / Win(Max.Bet、Total.Win);Mega.Games、Free.Games 照擋
    if ((/^[a-z0-9-]+$/.test(m[1]) && new RegExp(`^(${SENT_WORDS})$`).test(m[1]) && /^(Bet|Win|In|Me|My|Us|Id)$/.test(m[2])) || (/^(Max|Min|Total|Line|Each|Per)$/.test(m[1]) && /^(Bet|Win)$/.test(m[2]))) continue;
    // 小寫詞.大寫玩法字(right.In、triggered.Me)多半是句點後少空格 → 提示(仍是錯誤,訊息寫明是網域就要刪);其他照 isSentence / 網域
    // 小寫詞.In / Me / My / Us / Id(right.In)多半是句點後少空格 → 提示;小寫詞.Bet / Win / Games …(slotvendor.Bet)當網域
    (isSentence(m[0]) || (/^[a-z0-9-]+$/.test(m[1]) && /^(In|Me|My|Us|Id)$/.test(m[2])) ? sentenceHits : domHits).push(lineOf(m.index));
  }
  const fmt = (a) => [...new Set(a)].sort((x, y) => x - y).join('、');
  { const dl = new Set(domHits); for (let k = sentenceHits.length - 1; k >= 0; k--) if (dl.has(sentenceHits[k])) sentenceHits.splice(k, 1); } // 同一行已經是網域就不再提示補空格
  if (/\b\d{1,3}(\.\d{1,3}){3}\b|\blocalhost\b|\b[a-z0-9-]+\.local\b/i.test(urlScan)) errs.push('不寫 IP、localhost 或 .local 位址(區網位址不進 git)');
  else {
    if (domHits.length) errs.push(`不寫網址或網域(第 ${fmt(domHits)} 行;來源記在 plan.json 的 source_url,註解裡也不行):整段刪掉,不要只加空格`);
    if (sentenceHits.length) errs.push(`第 ${fmt(sentenceHits)} 行有「英文字.大寫開頭的字」像網域:是句子就在句點後補空格;是網域(廠商名、遊戲名)一定要整段刪掉,補空格不算修好`);
  }
  // 先 NFKC(全形英數 → 半形),再在中日韓字和英數字的交界補空格再分詞(「由LuckyKoi觸發」→ 由 LuckyKoi 觸發)
  const spaced = scan.normalize('NFKC').replace(/([\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff])(?=[A-Za-z0-9])|([A-Za-z0-9])(?=[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff])/g, '$1$2 ');
  const areaRe = new RegExp(`\\barea\\.(${LAYOUT_AREAS.join('|')})\\b`, 'g'); // 只把 area.<名稱> 這個 token 換掉,單獨寫 message、autoplay 照樣檢查
  const hits = stemHits(spaced.replace(areaRe, ' '), new Set(plan.source_stems ?? []), [...(plan.allowed_stems ?? []), ...GAMEPLAY_TERMS]);
  if (hits.length) errs.push(`用了原素材檔名裡的詞 ${hits.join(', ')}:改寫(一般描述詞經使用者同意寫進 plan 的 allowed_stems;註解裡也會檢查)`);
  const { hits: denied, ignored, ignored_short, checked } = denyHits(spaced, deny);
  if (denied.length) errs.push(`用了 --deny 列的原名稱(第 ${denied.join('、')} 個):改用 item id 或新題材(註解裡也會檢查)`);
  if (errs.length) die(`gameplay.md 不通過:${errs.join(';')}`, 1, { ok: false, file: f, errors: errs });
  return { ok: true, file: f, sections: GAMEPLAY_SECTIONS.length, symbols: plan.items.filter(i => i.role.startsWith('symbol-')).length, deny_checked: checked.length, ...(ignored.length ? { deny_ignored_generic: ignored } : {}), ...(ignored_short.length ? { deny_ignored_short: ignored_short } : {}) };
}

// ---------- 畫面佈局(art/restyle/layout.json,試玩版照它擺;使用者 2026-12-02 要求佈局和參考遊戲相似)----------
// 格式:{version: 1, offscreen?: [item id…], layouts: [{name: "landscape" | "portrait", design: {width, height}, elements: [{id, box: [x, y, w, h], z?}]}]}
//   只放一個 layout:name 是 plan.design 的方向(寬 ≥ 高 = landscape)、design = plan.design(另一個方向由前端照 PX-INPUT-04 顯示旋轉提示,不另排)。
//   box 是相對遊戲畫面(canvas 可見區域,扣掉黑邊)的比例(0–1,左上為原點);z 省略 = 0;id 是 plan 的 item id,或沒有素材、由程式畫的區域 area.<名稱>(area.reels、area.balance、area.win、area.bet…)。
//   不收任何自由文字(只有 id、box、z),原名稱與網址寫不進來。
export const LAYOUT_REQUIRED_ROLES = ['background', 'reel-frame', 'button', 'panel', 'logo'];
// area.* 只收固定名稱(自由命名可能寫進原名稱);要更多就加在這裡
export const LAYOUT_AREAS = ['reels', 'balance', 'win', 'bet', 'total-bet', 'lines', 'message', 'jackpot', 'free-spins', 'multiplier', 'menu', 'info', 'autoplay', 'turbo', 'title', 'paytable'];
export function layoutCheck(planPath, { file, art: artArg } = {}) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg);
  const f = resolve(file ?? join(art, 'restyle', 'layout.json'));
  if (!existsSync(f)) die(`沒有 ${f}:依截圖量好各元件位置後寫入(格式見 restyle.mjs 檔頭 / SKILL.md)`);
  const L = readJson(f, 'layout.json'), errs = [];
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(L) || L.version !== 1) errs.push('version 要是 1');
  if (Object.keys(isObj(L) ? L : {}).some(k => !['version', 'layouts', 'offscreen'].includes(k))) errs.push('有不認得的頂層欄位(只收 version、layouts、offscreen)');
  // offscreen:只在彈出畫面(賠率表、免費遊戲結算、說明頁)出現、主畫面量不到框的 item id;不要求框
  const off = L?.offscreen == null ? [] : Array.isArray(L.offscreen) ? L.offscreen : (errs.push('offscreen 要是 item id 陣列'), []);
  off.forEach((id, k) => { if (typeof id !== 'string' || !plan.items.some(i => i.id === id)) errs.push(`offscreen 第 ${k + 1} 個不是 plan 的 item id`); });
  if (new Set(off).size !== off.length) errs.push('offscreen 的 id 重複');
  const layouts = Array.isArray(L?.layouts) ? L.layouts : (errs.push('layouts 要是陣列'), []);
  const square = plan.design && plan.design.width === plan.design.height, want = plan.design && plan.design.width >= plan.design.height ? 'landscape' : 'portrait'; // 正方形兩個 name 都收
  if (layouts.length !== 1) errs.push(`layouts 只放一個(${want},design = plan.design ${plan.design?.width}×${plan.design?.height});另一個方向前端顯示旋轉提示`);
  const itemIds = new Set(plan.items.map(i => i.id));
  layouts.forEach((l, li) => {
    const where = `layouts[${li}]`; // 不回顯使用者寫的字串(name、未知欄位、錯的 id),只寫位置
    if (!isObj(l)) { errs.push(`${where} 要是物件`); return; }
    if (Object.keys(l).some(k => !['name', 'design', 'elements'].includes(k))) errs.push(`${where}: 有不認得的欄位(只收 name、design、elements)`);
    if (!['landscape', 'portrait'].includes(l.name)) errs.push(`${where}: name 要是 landscape 或 portrait`);
    const d = l.design;
    if (!isObj(d) || !Number.isInteger(d.width) || !Number.isInteger(d.height) || d.width < 1 || d.height < 1 || Object.keys(d).some(k => !['width', 'height'].includes(k))) errs.push(`${where}: design 要是 {width, height} 正整數`);
    else if (l.name === 'landscape' && d.width < d.height || l.name === 'portrait' && d.width > d.height) errs.push(`${where}: design ${d.width}×${d.height} 和 name 的方向不符`);
    const els = Array.isArray(l.elements) ? l.elements : (errs.push(`${where}: elements 要是陣列`), []);
    const seen = new Set();
    els.forEach((e, ei) => {
      const w2 = `${where}.elements[${ei}]${typeof e?.id === 'string' && (itemIds.has(e.id) || LAYOUT_AREAS.some(n => e.id === `area.${n}`)) ? `(${e.id})` : ''}`;
      if (!isObj(e)) { errs.push(`${w2} 要是物件`); return; }
      if (Object.keys(e).some(k => !['id', 'box', 'z'].includes(k))) errs.push(`${w2}: 有不認得的欄位(只收 id、box、z,不寫說明文字)`);
      if (typeof e.id !== 'string' || !(itemIds.has(e.id) || LAYOUT_AREAS.some(n => e.id === `area.${n}`))) errs.push(`${w2}: id 要是 plan 的 item id 或 area.<${LAYOUT_AREAS.join(' / ')}>`);
      else if (seen.has(e.id)) errs.push(`${w2}: id 重複`); else seen.add(e.id);
      const b = e.box, eps = 0; // 前端也是嚴格 0–1;agent 寫 layout.json 時自己把超出一點的量測值夾回 0–1(這裡不夾)
      if (!Array.isArray(b) || b.length !== 4 || b.some(v => typeof v !== 'number' || !Number.isFinite(v))) errs.push(`${w2}: box 要是 [x, y, w, h] 四個數字(相對 design 的比例)`);
      else if (b[0] < -eps || b[1] < -eps || b[2] <= 0 || b[3] <= 0 || b[0] + b[2] > 1 + eps || b[1] + b[3] > 1 + eps) errs.push(`${w2}: box ${JSON.stringify(b)} 要在畫面內(0–1,寬高 > 0)`);
      if ('z' in e && !Number.isInteger(e.z)) errs.push(`${w2}: z 要是整數(省略 = 0)`);
    });
    // 主要元件都要有位置:滾輪區(reel-frame 素材或 area.reels)、plan 裡背景 / 框 / 按鈕 / 面板 / logo 每一項
    if (!seen.has('area.reels')) errs.push(`${where}: 要有 area.reels(盤面放的位置;滾輪框素材另外給框)`);
    // nineSlice 項目會被拉到框的大小:框要比左右 / 上下邊框加起來大,不然邊框會重疊
    for (const e of els) { const it = plan.items.find(i => i.id === e?.id); const b = e?.box; if (!it?.nineSlice || !Array.isArray(b) || !l.design?.width) continue; const [t, r, bt, lf] = it.nineSlice; if (b[2] * l.design.width <= lf + r || b[3] * l.design.height <= t + bt) errs.push(`${where}: ${it.id} 的框 ${Math.round(b[2] * l.design.width)}×${Math.round(b[3] * l.design.height)} 不比九宮格邊框大(左右 ${lf + r}、上下 ${t + bt}):量錯或要調 nineSlice`); }
    if (plan.items.some(i => i.role === 'background') && !plan.items.some(i => i.role === 'background' && seen.has(i.id))) errs.push(`${where}: 主畫面要有一個背景的框(只在免費遊戲等彈出畫面用的背景才列 offscreen)`);
    for (const id of off) if (seen.has(id) && itemIds.has(id)) errs.push(`${where}: ${id} 同時在 elements 與 offscreen`);
    const miss = plan.items.filter(i => LAYOUT_REQUIRED_ROLES.includes(i.role) && !seen.has(i.id) && !off.includes(i.id)).map(i => i.id);
    if (miss.length) errs.push(`${where}: 少了這些元件的位置:${miss.join(', ')}(只在彈出畫面出現的列進 offscreen,不要從 plan 刪掉)`);
  });
  for (const l of layouts) { const dirBad = l?.design && (l.name === 'landscape' && l.design.width < l.design.height || l.name === 'portrait' && l.design.width > l.design.height); if (['landscape', 'portrait'].includes(l?.name) && l.name !== want && !square && !dirBad) errs.push(`layout 的 name 要是 ${want}(plan.design 的方向)`); if (l?.design && (l.design.width !== plan.design?.width || l.design.height !== plan.design?.height)) errs.push(`layout 的 design 要等於 plan.design(${plan.design?.width}×${plan.design?.height})`); }
  if (errs.length) die(`layout.json 不通過:${errs.slice(0, 12).join(';')}`, 1, { ok: false, file: f, errors: errs });
  return { ok: true, file: f, layouts: layouts.map(l => ({ name: l.name, design: l.design, elements: l.elements.length })), offscreen: off.length };
}

// ---------- 專案層級張數累計 ----------
function projectBudget(art, file) {
  if (!file) die('缺 --budget art/restyle/budget.json');
  const want = join(art, 'restyle', 'budget.json');
  if (resolve(file) !== want) die(`--budget 要是專案層級的 art/restyle/budget.json(收到 ${file})`);
  const read = () => {
    if (!existsSync(want)) return { used: 0, runs: [] };
    // 壞檔是要人修的錯誤(結束碼 2)
    let b; try { b = JSON.parse(readFileSync(want, 'utf8')); } catch { die(`累計檔 ${want} 壞了(不是 JSON);不要猜,請檢查`); }
    if (!Number.isInteger(b.used) || !Array.isArray(b.runs)) die(`累計檔 ${want} 格式不對(要有 used、runs)`);
    return b;
  };
  read();
  return {
    reserve(run, what, precheck, afterReserve) {
      return withLock(want, () => {
        precheck?.(); // 在鎖內重新檢查(同 id 3 張上限、試作檔已存在):平行的 gen / trial 不會一起越過
        const b = read(), m = countGenerated(art), used = Math.max(b.used, m);
        b.used = used + 1; delete b.limit; b.runs.push({ run, what, at: new Date().toISOString(), used: b.used });
        const t = `${want}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(b, null, 1) + '\n'); renameSync(t, want);
        afterReserve?.(b.used); // 仍在鎖內:佔檔名、寫 pending 那筆 manifest,平行的 precheck 一定看得到
        return b.used;
      });
    },
  };
}
export function budgetStatus(art) {
  const f = join(art, 'restyle', 'budget.json');
  let fileUsed = 0;
  if (existsSync(f)) { const b = readJson(f, 'budget.json'); if (!Number.isInteger(b.used)) die(`${f} 的 used 不是整數`); fileUsed = b.used; }
  const manifestCount = countGenerated(art), used = Math.max(fileUsed, manifestCount);
  return { used, budget_used: fileUsed, manifest_count: manifestCount, consistent: fileUsed === manifestCount, diff: fileUsed - manifestCount };
}

// ---------- 出圖(trial / gen 共用)----------
async function generate({ art, outDir, budget, run, timeout, kind, id, n, file, text, task, ref, refs, anchor_sha, subject_sha, reserveName, precheck }) {
  if (!run) die('缺 --run <派工 id>');
  const b = projectBudget(art, budget);
  let mode; try { mode = loginMode(); } catch (e) { if (e instanceof CodexMissing) die(e.message); throw e; }
  if (mode !== 'chatgpt') die(NOT_CHATGPT(mode));
  mkdirSync(outDir, { recursive: true });
  const manifest = join(outDir, 'manifest.json'), uid = randomUUID();
  // 記帳之後到 codexImage 接手訊號之前被中止:刪佔位檔、把 pending 那筆改成被中止,不留 0 位元組的圖與永遠 pending 的紀錄
  let early = { placeholder: null, appended: false };
  const earlyAbort = (sig) => { try { if (early.placeholder && statSync(early.placeholder).size === 0) rmSync(early.placeholder); } catch { /* */ } if (early.appended) { try { updateJsonItems(manifest, (items) => { const e = items.find(x => x.uid === uid); if (!e) return 0; Object.assign(e, { status: '被中止', file: null, ...(kind === 'item' ? { n: null } : {}) }); return 1; }); } catch { /* */ } } process.exit(sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143); };
  const SIGS = ['SIGINT', 'SIGTERM', 'SIGHUP']; for (const s of SIGS) process.once(s, earlyAbort);
  const releaseEarly = () => { for (const s of SIGS) process.removeListener(s, earlyAbort); };
  let used, reservedOk = false; // reservedOk:已經記了 1 張(之後的錯誤都要說明)
  try {
    // 送出前先記;佔檔名與 pending 那筆在同一把累計檔的鎖內寫
    used = b.reserve(run, `codex ${kind} ${id}${kind === 'trial' ? ' ' + n : ''}`, precheck, (u) => {
      reservedOk = true;
      if (reserveName) { ({ n, file } = reserveName()); early.placeholder = join(outDir, file); } // 佔好檔名(wx),平行時不撞號
      appendJsonItem(manifest, { uid, run, at: new Date().toISOString(), kind, id, n, file, prompt: text, refs, anchor_sha, subject_sha, status: 'pending', verdict: null, budget_used: u });
      early.appended = true;
    });
  } catch (e) {
    releaseEarly();
    if (!early.appended && early.placeholder) { try { if (statSync(early.placeholder).size === 0) rmSync(early.placeholder); } catch { /* */ } }
    // precheck 的拒絕(Fail)照原樣丟;記帳之後(佔檔名、寫 manifest,包括 manifest 的殘留鎖)失敗要說清楚已記 1 張
    if (!reservedOk && (e instanceof Fail || e instanceof LockError)) throw e; // 記帳前的鎖問題(殘留 / 等不到)照原樣丟,不說「可能已記 1 張」
    die(`佔檔名或寫 manifest 失敗(沒有送出 Codex,但累計檔可能已記 1 張):${e.message}`);
  }
  const update = (patch) => updateJsonItems(manifest, (items) => { const e = items.find(x => x.uid === uid); if (!e) return 0; Object.assign(e, patch); return 1; });
  const part = join(outDir, `.${file}.${uid}.part`); // 含 uid:同一個 n 的試作平行跑時暫存檔不互相覆蓋
  const dropPlaceholder = () => { rmSync(part, { force: true }); if (reserveName) { try { if (statSync(join(outDir, file)).size === 0) rmSync(join(outDir, file)); } catch { /* */ } } };
  releaseEarly(); // 接下來由 codexImage 處理訊號(殺 codex、清 thread、呼叫 onAbort)
  const r = await codexImage({ task, text, ref, timeout, dst: part, onAbort: (thread, cleaned) => {
    dropPlaceholder();
    try { update({ status: '被中止', thread, thread_cleaned: cleaned, file: null, ...(kind === 'item' ? { n: null } : {}) }); } catch { /* */ }
  } });
  if (r.spawnError) { dropPlaceholder(); try { update({ status: `跑不了 codex:${r.spawnError.code ?? ''}`, file: null, ...(kind === 'item' ? { n: null } : {}) }); } catch { /* */ } die(`跑不了 codex:${r.spawnError.message}`, 3); }
  const patch = { thread: r.thread, reply: r.reply, usage: r.usage, violations: r.violations, status: r.status ?? '失敗', thread_cleaned: r.cleaned };
  // 存檔與更新 manifest 期間被中止:檔案已存好就把那筆標成 ok(之後可以照常判定),沒存好就標被中止
  const lateAbort = (sig) => { try { if (existsSync(join(outDir, file)) && statSync(join(outDir, file)).size > 0 && r.code === 0) update({ ...patch, images: r.images, sha256: r.sha256 }); else { dropPlaceholder(); update({ status: '被中止', file: null, ...(kind === 'item' ? { n: null } : {}) }); } } catch { /* */ } process.exit(sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143); };
  for (const s2 of SIGS) process.once(s2, lateAbort);
  if (r.code === 0) {
    try { renameSync(part, join(outDir, file)); }
    catch (e) { dropPlaceholder(); try { update({ ...patch, status: `抄圖失敗:${e.code ?? e.message}`, file: null, ...(kind === 'item' ? { n: null } : {}) }); } catch { /* */ } die(`Codex 出圖了,但存檔失敗(已算 1 張):${e.message}`, 3); }
    patch.images = r.images; patch.sha256 = r.sha256;
  }
  else { dropPlaceholder(); patch.file = null; if (kind === 'item') patch.n = null; }
  if (r.code === 3) patch.errors = r.errors;
  let manifest_warning;
  try { update(patch); } catch (e) { manifest_warning = `manifest 沒更新:${e.message}`; }
  for (const s2 of SIGS) process.removeListener(s2, lateAbort);
  const res = { ok: r.code === 0, kind, id, n: r.code === 0 || kind === 'trial' ? n : null, status: patch.status, file: r.code === 0 ? join(outDir, file) : null, sha256: patch.sha256, thread: r.thread, thread_cleaned: r.cleaned, violations: r.violations, errors: patch.errors, quota: r.quota, budget: { used }, manifest_warning, ...(r.orphans.length ? { unclaimed_codex_dirs: r.orphans } : {}) };
  if (r.code) die(`${patch.status}${r.errors.length ? ':' + r.errors.join(' / ') : ''}`, r.code, res);
  // 出圖成功但 manifest 沒更新(例如殘留的鎖):那筆會永遠 pending,verdict / 3 張上限都看不到它 → 當成錯誤停下,請人修 manifest
  if (manifest_warning) die(`圖已存到 ${res.file},但 ${manifest_warning}:先修好 manifest(這筆改成 status ok)再繼續,不要重出`, 2, res);
  return res;
}

export async function trial(planPath, { n, outDir, budget, run, art: artArg, timeout = 540, redo = false }) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg), o = checkOutDir(art, outDir);
  if (![1, 2, 3].includes(n)) die('--n 要是 1、2 或 3');
  const file = `trial-${n}.png`;
  if (existsSync(join(o, file)) && !redo) die(`${file} 已存在:要重做加 --redo(會再用 1 張)`);
  return generate({ art, outDir: o, budget, run, timeout, kind: 'trial', id: 'trial', n, file, text: trialPrompt(plan, n), task: T.task_trial, ref: null, refs: [], anchor_sha: null, subject_sha: null,
    precheck: () => { const all = allEntries(art); if (inFlight(all, e => e.kind === 'trial' && e.n === n)) die(`試作 ${n} 有平行的 trial 正在出圖:這次不送出,等它結束再跑`, 2); if (!redo && all.some(({ e }) => e.kind === 'trial' && e.n === n && e.status === 'ok' && e.file)) die(`試作 ${n} 之前已經做過(可能在別的日期的過程目錄):要重做加 --redo(會再用 1 張)`); if (existsSync(join(o, file)) && !redo) die(`${file} 已存在(平行的另一個 trial 剛完成):要重做加 --redo`); } });
}

export async function gen(planPath, { item: id, ref, outDir, budget, run, art: artArg, timeout = 540, redo = false }) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg), o = checkOutDir(art, outDir);
  const item = itemOf(plan, id), style = loadStyle(art);
  // style.json 的文字也會進每個提示詞:同樣不得用原檔名的詞(plan 的 source_stems / allowed_stems)
  { const stems = new Set(plan.source_stems ?? []), allowed = plan.allowed_stems ?? []; const bad = ['style', 'palette', 'line', 'avoid'].flatMap(k => typeof style[k] === 'string' ? stemHits(style[k], stems, allowed).map(w => `${k}:${w}`) : []); if (bad.length) die(`style.json 用了原素材檔名裡的詞 ${bad.join(', ')}:改寫(一般描述詞經使用者同意寫進 plan 的 allowed_stems)`); }
  const anchor = join(art, 'restyle', 'anchor.png');
  if (!ref) die('缺 --ref art/restyle/anchor.png');
  if (!existsSync(anchor)) die('沒有 art/restyle/anchor.png:先 pick 選定試作');
  if (real(ref) !== real(anchor)) die('--ref 只能是 art/restyle/anchor.png(附圖只有選定的試作)');
  const text = itemPrompt(plan, style, item);
  const anchor_sha = fileSha16(anchor), subject_sha = contentSha(item, style, plan);
  const st = itemState(allEntries(art), item, anchor_sha, redo, style, plan);
  // 有還沒判定的新圖:不記帳、不送出,交回那張讓 agent 先看圖寫 verdict
  // out_dir:那張圖所在的過程目錄(可能是較早日期的),verdict / stage / source 都要用它,不是這次的 <D>
  if (st.undecided) return { ok: true, undecided: true, reason: st.reason, id, n: st.latest.e.n, file: join(st.latest.dir, st.latest.e.file), out_dir: st.latest.dir };
  if (st.skip) { const rp = needsReprocess(art, item); return { ok: true, skipped: true, reason: st.reason, id, n: st.latest.e.n, file: join(st.latest.dir, st.latest.e.file), out_dir: st.latest.dir, ...(rp ? { reprocess: true, reprocess_reason: rp } : {}) }; }
  const same = st.generated;
  if (same >= 3) die(`${id} 在相同的 anchor 與 subject 下已生成 ${same} 次(首次 + 重出 2 次):不再送出,記失敗`, 5, { ok: false, id, generated: same });
  const reserveName = () => {
    for (let k = 1; ; k++) { const f = `${id}-${k}.png`; try { writeFileSync(join(o, f), '', { flag: 'wx' }); return { n: k, file: f }; } catch (e) { if (e.code !== 'EEXIST') throw e; } }
  };
  return generate({ art, outDir: o, budget, run, timeout, kind: 'item', id, n: null, file: null, text, task: T.task_ref, ref: anchor, refs: ['restyle/anchor.png'], anchor_sha, subject_sha, reserveName,
    precheck: () => { const s2 = itemState(allEntries(art), item, anchor_sha, redo, style, plan); if (s2.generated >= 3) die(`${id} 在相同的 anchor 與 subject 下已生成 ${s2.generated} 次:不再送出,記失敗`, 5, { ok: false, id, generated: s2.generated }); if (inFlight(allEntries(art), e => e.kind === 'item' && e.id === id && e.anchor_sha === anchor_sha && e.subject_sha === subject_sha)) die(`${id} 有平行的 gen 正在出圖(manifest 有 15 分鐘內的 pending):這次不送出,等它結束再跑`, 2); if (!redo && (s2.undecided || s2.skip)) die(`${id} 剛被平行的另一個 gen 處理過(${s2.reason}):這次不送出,重跑一次 gen 看結果`, 2); } });
}

// gen 的跳過判斷與 pending 共用:該 id 最新一筆 verdict: accepted、anchor_sha 與 subject_sha 都等於現在的值、沒有 --redo → 跳過;
// generated = 相同雜湊下成功出圖的張數(≥ 3 → gen 結束碼 5)
// subject_sha = 「這一項的內容 + 風格描述」的雜湊:subject、role、gen_aspect 與 style.json 的 style / palette / line / avoid(送給 Codex 的提示詞都由這些組成),任何一項改了都要重畫
export const contentSha = (item, style, plan = null) => sha16(JSON.stringify([item.subject, item.role, item.gen_aspect, style?.style ?? '', style?.palette ?? '', style?.line ?? '', style?.avoid ?? '', item.role === 'logo' ? (plan?.title ?? '') : '']));
export function itemState(entries, item, anchor_sha, redo = false, style = null, plan = null) {
  const subject_sha = contentSha(item, style, plan);
  const mine = entries.filter(({ e }) => e.kind === 'item' && e.id === item.id);
  const latest = mine.at(-1);
  // 相同 anchor / subject 下最近一筆 accepted 且有檔案的(之後的 --redo 失敗不會讓它失效)
  const accepted = [...mine].reverse().find(({ e }) => e.verdict === 'accepted' && e.file && e.anchor_sha === anchor_sha && e.subject_sha === subject_sha);
  const generated = mine.filter(({ e }) => e.status === 'ok' && e.anchor_sha === anchor_sha && e.subject_sha === subject_sha).length; // 出圖成功的才算(沒出圖、逾時、違規另有結束碼要停)
  // 最新一筆是 rejected(使用者或 agent 否決了)就不跳過;最新一筆只是失敗紀錄(沒有檔案)時,沿用之前 accepted 的那張
  // 只看「同 anchor / subject、比 accepted 那張更新」的紀錄裡有沒有 rejected(別的 subject 下的否決不影響)
  const accIdx = accepted ? mine.indexOf(accepted) : -1;
  const newer = accIdx >= 0 ? mine.slice(accIdx + 1).filter(({ e }) => e.anchor_sha === anchor_sha && e.subject_sha === subject_sha) : [];
  const latestRejected = newer.some(({ e }) => e.verdict === 'rejected');
  // accepted 之後有同雜湊、出圖成功但還沒判定的新圖(例如「重做」後派工中斷):不要跳過,先判定那張
  // 沒有 accepted 時(第一次出圖、或上一張 rejected 後)也一樣:同雜湊下最後一張出圖成功的還沒判定 → 先判定
  const sameHash = (accIdx >= 0 ? newer : mine.filter(({ e }) => e.anchor_sha === anchor_sha && e.subject_sha === subject_sha)).filter(({ e }) => e.status === 'ok' && e.file);
  const lastOk = sameHash.at(-1);
  const undecided = lastOk && lastOk.e.verdict == null ? lastOk : null;
  if (!redo && undecided) return { skip: false, reason: '有還沒判定的新圖(先看圖寫 verdict)', latest: undecided, undecided: true, generated: mine.filter(({ e }) => e.status === 'ok' && e.anchor_sha === anchor_sha && e.subject_sha === subject_sha).length, subject_sha };
  if (!redo && anchor_sha && accepted && !latestRejected)
    return { skip: true, reason: '已有 accepted 的一張,anchor 與 subject 都沒變', latest: accepted, generated, subject_sha };
  const reason = redo ? '重做' : !latest ? '還沒生成' : latest.e.verdict === 'accepted' ? (latest.e.anchor_sha !== anchor_sha ? '換了 anchor' : '改了 subject 或風格描述') : latest.e.verdict === 'rejected' ? '上一張 rejected' : '還沒有 accepted 的一張';
  return { skip: false, reason, latest, generated, subject_sha, blocked: generated >= 3 };
}

// 第二次派工的預估:這次要生成的 item(不送任何東西)
export function pendingItems(planPath, { art: artArg, redo = [] }) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg);
  for (const id of redo) itemOf(plan, id);
  const anchor = join(art, 'restyle', 'anchor.png');
  const anchor_sha = existsSync(anchor) ? fileSha16(anchor) : null;
  // style.json 存在就用和 gen 相同的 loadStyle(壞掉 / style 空白一樣報錯),估算才不會和 gen 不一致
  // 只拿 style.json 算雜湊:壞掉的 JSON 照樣報錯(和 gen 一致),style 還是空的(pick 後還沒寫)不報錯,輸出 style_empty 提醒
  const styleFile = join(art, 'restyle', 'style.json'); const style = existsSync(styleFile) ? readJson(styleFile, 'style.json') : null;
  const entries = allEntries(art), todo = [], skipped = [], blocked = [], undecided = [], reprocess = [];
  for (const item of plan.items) {
    const st = itemState(entries, item, anchor_sha, redo.includes(item.id), style, plan);
    if (st.skip) { skipped.push(item.id); const rp = needsReprocess(art, item); if (rp) reprocess.push({ id: item.id, reason: rp, n: st.latest.e.n, file: join(st.latest.dir, st.latest.e.file), out_dir: st.latest.dir }); }
    else if (st.undecided) undecided.push({ id: item.id, n: st.latest.e.n, file: join(st.latest.dir, st.latest.e.file), out_dir: st.latest.dir });
    else if (st.blocked) blocked.push({ id: item.id, generated: st.generated });
    else todo.push({ id: item.id, reason: st.reason });
  }
  // 中獎動畫(ComfyUI,不送 Codex、不算 Codex 張數,也不算進 ComfyUI 的 40 次、次數只記在回報):還沒交付的列在 win_anims.todo
  // 已交付但品質記錄不齊或第一格符號換過 → 也列 todo(附原因);assets.json 只讀一次
  const af = join(art, 'assets', 'assets.json'); let assetsList = [], assetsErr = null; if (existsSync(af)) { try { assetsList = JSON.parse(readFileSync(af, 'utf8')).assets ?? []; } catch (e) { assetsErr = `art/assets/assets.json 讀不到(${e.message}):中獎動畫的交付狀態無法判定`; } }
  const win_anims = { todo: [], delivered: [], ...(assetsErr ? { error: assetsErr } : {}) };
  for (const i of assetsErr ? [] : plan.items.filter(x => x.win_anim?.has)) {
    const id = winAnimId(i), a = assetsList.find(x => x?.id === id);
    if (!a) { win_anims.todo.push({ id, reason: '還沒交付' }); continue; }
    const bad = animDeliveryProblems(art, i, a);
    if (bad.length) { win_anims.todo.push({ id, reason: `交付內容不對:${bad.join(';')}` }); continue; }
    const q = animQuality(art, i, a, assetsList);
    if (q.problem) win_anims.todo.push({ id, reason: q.problem }); else win_anims.delivered.push(id);
  }
  return { ok: true, anchor: !!anchor_sha, count: todo.length, items: todo, skipped, blocked, undecided, reprocess, win_anims, ...(anchor_sha ? {} : { note: '還沒有 anchor.png:要先 pick 選定試作' }), ...(style && !style.style ? { style_empty: true } : {}) };
}

// ---------- 其他子命令 ----------
export function needs(planPath, { out, art: artArg }) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg);
  const dst = out ? resolve(out) : join(art, 'restyle', 'assets.needs.json');
  const doc = { version: 1, design: { width: plan.design.width, height: plan.design.height }, needs: plan.items.map(i => {
    const n = { id: i.id, type: i.type, group: i.group, purpose: `${i.role}: ${i.subject}${i.stretch_to ? `(nineSlice 拉到 ${i.stretch_to[0]}×${i.stretch_to[1]})` : ''}`, width: i.width, height: i.height };
    if (i.opaque) n.opaque = true;
    if (i.nineSlice) n.nineSlice = i.nineSlice;
    return n;
  }) };
  // 參考遊戲有中獎動畫的符號:自動加 anim.<名稱>-win(只照「哪些符號有」,演出內容依新題材重訂;ComfyUI wan22-i2v-14b 以交付的符號為第一格 + sprite.mjs hybrid)
  for (const i of plan.items.filter(x => x.win_anim?.has)) doc.needs.push(winAnimNeed(i));
  const errs = validate('needs', doc);
  if (errs.length) die(`產生的 needs 驗證不通過:${errs.join(';')}`, 1);
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, JSON.stringify(doc, null, 1) + '\n');
  return { ok: true, file: dst, needs: doc.needs.length };
}

// 交付的中獎動畫有沒有品質記錄(art/out/*-anim/quality.json,sprite.mjs check --ref / compare 加 --record 寫的):
// 記錄的 sheet 雜湊 = 交付檔、check_ref pass、有對照圖、第一格的符號雜湊 = 目前交付的符號(重做符號後舊動畫不算完成)
export function animQuality(art, sym, a, assetsList = null) {
  const list = assetsList ?? (() => { try { return JSON.parse(readFileSync(join(art, 'assets', 'assets.json'), 'utf8')).assets ?? []; } catch { return []; } })();
  const symAsset = list.find(x => x?.id === sym.id);
  const symFile = symAsset?.files?.[0] ? join(art, 'assets', symAsset.files[0]) : null;
  const animFile = a.files?.[0] ? join(art, 'assets', a.files[0]) : null;
  if (!animFile || !existsSync(animFile)) return { problem: '檔案不存在' };
  // 第一格符號比像素雜湊(重新存檔不算換過;check --record 記的是 --ref 的像素雜湊)
  const sheet = (() => { try { return pixelHash(decodePng(readFileSync(animFile))).slice(0, 16); } catch { return null; } })(), symSha = symFile && existsSync(symFile) ? (() => { try { return pixelHash(decodePng(readFileSync(symFile))).slice(0, 16); } catch { return null; } })() : null;
  if (!symSha) return { problem: `找不到交付的 ${sym.id} 檔案(assets.json 沒有它、檔案不見或不是 PNG):第一格的符號要先交付,中獎動畫才能確認` };
  // 所有 art/out/*-anim/quality.json 裡 id 與 sheet 雜湊都符合的記錄,依記錄的 at 排序取最新(目錄名的字典序不可靠:-anim-10 < -anim-2);壞掉的檔先記下,找不到記錄時才列出
  const out = join(art, 'out'), recs = [], broken = [];
  if (existsSync(out)) for (const d of readdirSync(out).filter(d => /-(anim|assets)(-\d+)?$/.test(d))) {
    const f = join(out, d, 'quality.json'); if (!existsSync(f)) continue;
    let q; try { q = JSON.parse(readFileSync(f, 'utf8')); } catch { broken.push(`out/${d}/quality.json`); continue; }
    for (const r of Object.values(q?.items ?? {})) if (r && r.id === a.id && r.sheet_sha === sheet) recs.push({ d, r });
  }
  recs.sort((p, q) => (Date.parse(p.r.at) || 0) - (Date.parse(q.r.at) || 0));
  // 同一張 sheet 的記錄可能分在不同 -anim 目錄(check 寫在一個、compare 寫在另一個):依時間合併,每個欄位取最新;對照圖路徑相對寫它的那個目錄
  let merged = null, compareDir = null;
  for (const { d, r } of recs) { merged = { ...(merged ?? {}), ...r }; if (r.compare != null) compareDir = d; }
  const how = `跑 sprite.mjs check <sheet> … --ref <${sym.id} 的 1x 圖> --density <d> --record art/out/<日期>-anim/quality.json --id ${a.id} 與 sprite.mjs compare … --record 同一個檔`;
  const hit = merged && { d: compareDir, r: merged };
  if (!hit) return { problem: `沒有交付的這張的 check --ref 記錄(或記錄的是別張):${how}${broken.length ? `;這些品質記錄壞了(不是 JSON),讀不到:${broken.join(', ')}` : ''}` };
  if (hit.r.check_ref !== 'pass') return { problem: `check --ref 記錄是 ${hit.r.check_ref ?? '空的'}(不通過的不能交付):照訊息 hybrid 或重跑影片` };
  if (!hit.r.compare || hit.r.compare_sheet_sha !== sheet || !existsSync(join(out, hit.d, hit.r.compare))) return { problem: `沒有這張的對照圖記錄:${how}` };
  const dOk = (v) => a.density == null || Math.abs((v ?? 0) - a.density) <= 1e-3, cOk = (v) => a.frames?.columns == null || v == null || v === a.frames.columns;
  if (hit.r.frames !== a.frames?.count || !dOk(hit.r.density) || !cOk(hit.r.columns)) return { problem: `品質記錄檢查的是 ${hit.r.frames} 格、density ${hit.r.density}、columns ${hit.r.columns ?? '—'},交付的是 ${a.frames?.count} 格、density ${a.density}、columns ${a.frames?.columns}:用交付的參數重跑 check --ref --record` };
  if (hit.r.compare_frames !== a.frames?.count || !dOk(hit.r.compare_density) || !cOk(hit.r.compare_columns)) return { problem: `對照圖記錄的參數(${hit.r.compare_frames ?? '—'} 格、density ${hit.r.compare_density ?? '—'}、columns ${hit.r.compare_columns ?? '—'})和交付的不同:用交付的參數重跑 compare --record` };
  if (hit.r.symbol_sha !== symSha) return { problem: `第一格的 ${sym.id} 已經換過(重做符號後):以新的 ${sym.id} 重做中獎動畫`, stale: true };
  return { ok: true, records: [...new Set(recs.map(x => `out/${x.d}/quality.json`))] };
}
// 交付的中獎動畫本身對不對(type frames、8 格 12 fps、顯示尺寸同符號、檔案存在);pending 與 anims 共用
export function animDeliveryProblems(art, sym, a) {
  const bad = [];
  if (a.type !== 'frames' || a.frames?.count !== WIN_ANIM.count || a.frames?.fps !== WIN_ANIM.fps) bad.push(`要是 frames ${WIN_ANIM.count} 格 ${WIN_ANIM.fps} fps`);
  if (a.width !== sym.width || a.height !== sym.height) bad.push(`顯示尺寸要是 ${sym.width}×${sym.height}(同 ${sym.id})`);
  const missing = (a.files ?? []).filter(f => !existsSync(join(art, 'assets', f)));
  if (!(a.files ?? []).length || missing.length) bad.push(`檔案不存在:${missing.join(', ') || '(沒有 files)'}`);
  return bad;
}
export const winAnimNeed = (i) => ({ id: winAnimId(i), type: 'frames', group: WIN_ANIM.group, purpose: `win-anim of ${i.id}: 中獎循環(第一格 = 交付的 ${i.id};ComfyUI wan22-i2v-14b(單向演出用 wan22-flf2v-14b)+ sprite.mjs hybrid,首尾接得上)`, width: i.width, height: i.height, frames: { count: WIN_ANIM.count, fps: WIN_ANIM.fps } });

// 中獎動畫檢查:plan 標 win_anim.has 的每個符號,assets.needs.json 要有對應的 anim.<名稱>-win(格數 / fps / 尺寸對),
// assets.json 要已交付(type frames、8 格 12 fps、尺寸同符號、檔案存在);needs 有 plan 沒標的 anim.*-win 也算錯。--needs-only 只查 needs(第一次派工)
export function animsCheck(planPath, { art: artArg, needs: needsPath, needsOnly = false } = {}) {
  const plan = loadPlan(planPath), art = artOf(planPath, artArg), errs = [];
  const want = plan.items.filter(i => i.win_anim?.has).map(i => ({ sym: i, need: winAnimNeed(i) }));
  const nf = resolve(needsPath ?? join(art, 'restyle', 'assets.needs.json'));
  const regen = `重跑 restyle.mjs needs --plan ${posix(relative(process.cwd(), resolve(planPath))) || planPath}`;
  let needs = null;
  if (!existsSync(nf)) errs.push(`沒有 ${posix(relative(process.cwd(), nf))}:${regen}`);
  else { const d = readJson(nf, 'assets.needs.json'); needs = Array.isArray(d?.needs) ? d.needs : (errs.push('assets.needs.json 沒有 needs 陣列'), []); }
  if (needs) {
    for (const { sym, need } of want) {
      const n = needs.find(x => x?.id === need.id);
      if (!n) { errs.push(`assets.needs.json 少了 ${need.id}(${sym.id} 有中獎動畫):${regen}`); continue; }
      if (n.type !== 'frames' || n.frames?.count !== WIN_ANIM.count || n.frames?.fps !== WIN_ANIM.fps || n.width !== sym.width || n.height !== sym.height) errs.push(`assets.needs.json 的 ${need.id} 要是 frames ${WIN_ANIM.count} 格、${WIN_ANIM.fps} fps、${sym.width}×${sym.height}(同 ${sym.id}):${regen}`);
    }
    const ids = new Set(want.map(w => w.need.id));
    for (const n of needs) if (typeof n?.id === 'string' && n.group === WIN_ANIM.group && /-win$/.test(n.id) && !ids.has(n.id) && !plan.items.some(i => i.id === n.id)) errs.push(`assets.needs.json 有 ${n.id},但 plan 沒有符號標 win_anim.has:${regen}`);
  }
  const delivered = [];
  if (!needsOnly) {
    const af = join(art, 'assets', 'assets.json');
    const assets = existsSync(af) ? (readJson(af, 'assets.json').assets ?? []) : [];
    for (const { sym, need } of want) {
      const a = assets.find(x => x?.id === need.id);
      const how = `以交付的 ${sym.id} 為第一格:sprite.mjs anim-ref → ComfyUI wan22-i2v-14b → sprite.mjs hybrid → check --ref ${'<'}${sym.id}.png> --density <d> 通過 → compare 對照圖 Read → deliver(單向演出例如掃光:改用 wan22-flf2v-14b,ref 與 ref_end 都是 anim-ref、length 33,單向挑 1,5,…,29)`;
      if (!assets.some(x => x?.id === sym.id)) { errs.push(`${need.id} 沒交付:先交付 ${sym.id}(中獎動畫的第一格),再 ${how}`); continue; }
      if (!a) { errs.push(`${need.id} 沒交付(${sym.id} 在參考遊戲有中獎動畫):${how}`); continue; }
      const bad = animDeliveryProblems(art, sym, a);
      if (bad.length) { errs.push(`${need.id} 交付內容不對:${bad.join(';')}`); continue; }
      const q = animQuality(art, sym, a);
      if (q.problem) errs.push(`${need.id} ${q.problem}`); else delivered.push(need.id);
    }
  }
  const r = { ok: !errs.length, win_anims: want.map(w => ({ id: w.need.id, symbol: w.sym.id })), ...(needsOnly ? { needs_only: true } : { delivered }), errors: errs };
  if (errs.length) die(`中獎動畫檢查不通過:${errs.join(';')}`, 1, r);
  return r;
}

export function verdict({ outDir, item, n, value, art: artArg }) {
  if (!['accepted', 'rejected'].includes(value)) die('最後一個參數要是 accepted 或 rejected');
  // 沒給 --art 時從 out-dir 推(art/out/<日期>-restyle → art):不依目前目錄
  checkOutDir(real(artArg ?? dirname(dirname(resolve(outDir)))), real(outDir)); // 必須是 art/out/<日期>-restyle
  const manifest = join(resolve(outDir), 'manifest.json');
  if (!existsSync(manifest)) die(`${manifest} 不存在`);
  let found = 0;
  updateJsonItems(manifest, (items) => { const e = items.filter(x => x.kind === 'item' && x.id === item && x.n === n && x.status === 'ok').at(-1); if (!e) return 0; e.verdict = value; found = 1; return 1; });
  if (!found) die(`manifest 裡沒有 ${item} 第 ${n} 張成功的紀錄`);
  return { ok: true, item, n, verdict: value };
}

export function pick(planPath, { trial: trialPath, repick = false, art: artArg }) {
  loadPlan(planPath);
  const art = artOf(planPath, artArg);
  const t = resolve(trialPath ?? die('缺 --trial art/out/<日期>-restyle/trial-<n>.png'));
  const m = /^trial-([123])\.png$/.exec(basename(t)); if (!m) die('--trial 要是 trial-<1..3>.png');
  checkOutDir(art, dirname(t));
  if (!existsSync(t)) die(`${trialPath} 不存在`);
  const n = Number(m[1]), tsha = fileSha16(t);
  const entry = readManifest(dirname(t)).filter(e => e.kind === 'trial' && e.status === 'ok' && e.file === basename(t)).at(-1);
  if (!entry || entry.sha256 !== tsha) die(`${basename(t)} 不是這個過程目錄 manifest 記錄的 Codex 試作(雜湊不符):anchor 只能用 Codex 產生的試作`);
  const anchor = join(art, 'restyle', 'anchor.png'), styleFile = join(art, 'restyle', 'style.json');
  const style = existsSync(styleFile) ? readJson(styleFile, 'style.json') : { style: '', palette: '', line: '', avoid: '', source: '', trial: null };
  if (existsSync(anchor)) {
    const cur = fileSha16(anchor);
    if (cur === tsha && (style.trial === n || style.trial == null)) { if (style.trial !== n) { style.trial = n; writeFileSync(styleFile, JSON.stringify(style, null, 1) + '\n'); } return { ok: true, reused: true, trial: n, anchor: anchor, anchor_sha: cur }; } // 同一張圖就是沿用(style.json 遺失 / 沒記 trial 時補上)
    if (!repick) {
      // 每個 id 最近一張成功出圖的(之後的失敗紀錄不算),用目前 anchor 畫的就受影響
      const latest = new Map(); for (const { e } of allEntries(art)) if (e.kind === 'item' && e.status === 'ok' && e.file) latest.set(e.id, e);
      const affected = [...latest.values()].filter(e => e.status === 'ok' && e.anchor_sha === cur).map(e => e.id).sort();
      const why = style.trial === n ? `試作 ${n} 在選定後重出過(圖和目前的 anchor 不同)` : `已選定試作 ${style.trial ?? '?'},這次要 ${n}`;
      die(`${why}:要換成這張請在簡報寫「重新選定試作 ${n}」並加 --repick(受影響要重畫 ${affected.length} 張)`, 2, { ok: false, current_trial: style.trial ?? null, requested: n, affected, count: affected.length });
    }
  }
  mkdirSync(dirname(anchor), { recursive: true });
  const changed = existsSync(anchor) && fileSha16(anchor) !== tsha;
  copyFileSync(t, anchor);
  // 換成不同的試作:舊的英文風格描述屬於上一張,清掉(source 原話保留),gen 會因 style 空白而拒絕,直到依新試作重寫
  if (changed && style.trial !== n) { for (const k of ['style', 'palette', 'line', 'avoid']) style[k] = ''; }
  style.trial = n;
  writeFileSync(styleFile, JSON.stringify(style, null, 1) + '\n');
  return { ok: true, reused: false, trial: n, anchor, anchor_sha: tsha, style_file: styleFile, style_needs_text: !style.style };
}

const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']); // 和 inventory 收的格式一致(像素雜湊只有 PNG;JPEG / WebP / GIF 重新編碼的複本抓不到)
export function audit({ art: artArg, plan: planPath, allowMissing = false }) {
  const art = resolve(artArg ?? die('缺 --art'));
  // art/ 不存在(plan 也一定不存在):先判斷,才不會先因為讀不到 plan 失敗
  if (!existsSync(art)) { if (!allowMissing) die(`找不到 ${art}(art/ 還不存在時加 --allow-missing)`); return { ok: true, missing: true, scanned: 0, fingerprints: 0, hits: [] }; }
  const plan = readJson(planPath ?? die('缺 --plan'), 'plan');
  const fps = new Set((plan.source_fingerprints ?? []).map(f => f?.sha256).filter(Boolean));
  if (!fps.size) die('plan 沒有 source_fingerprints:audit 沒有東西可比對(用 restyle.mjs plan-sources --inventory 產生並寫進 plan)');
  const hits = []; let scanned = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name), st = lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { walk(p); continue; }
      if (!IMG_EXT.has(extname(name).toLowerCase())) continue;
      scanned++;
      const buf = readFileSync(p);
      if (fps.has(sha16(buf))) { hits.push({ file: posix(relative(art, p)), match: 'file' }); continue; }
      if (extname(name).toLowerCase() === '.png') { try { if (fps.has(pixelHash(decodePng(buf)).slice(0, 16))) hits.push({ file: posix(relative(art, p)), match: 'pixels' }); } catch { /* 不是能解的 PNG */ } }
    }
  };
  walk(art);
  const res = { ok: hits.length === 0, scanned, fingerprints: fps.size, hits };
  if (hits.length) die(`art/ 裡有 ${hits.length} 個檔案和原遊戲素材相同(原圖不能進 art/):${hits.map(h => h.file).join(', ')}`, 1, res);
  return res;
}

export function cleanup({ stage, item, tmp, art: artArg }) {
  if (!stage && !tmp) die('用法:cleanup --stage <art/out/<日期>-restyle/stage> [--item <id>] 和 / 或 --tmp <$TMPDIR/game-art-kit/…>');
  if (item && !stage) die('--item 要搭配 --stage');
  const removed = [];
  if (stage) {
    const s = realish(stage);
    const parts = s.split(sep), i = parts.lastIndexOf('stage');
    // 允許 stage 本身或底下:…/out/<x>-restyle/stage[/…]
    if (i < 2 || !/-restyle$/.test(parts[i - 1]) || parts[i - 2] !== 'out') die(`--stage 只能是 art/out/*-restyle/stage 底下的路徑(收到 ${stage})`);
    // 必須在這個專案的 art/out 底下(--art 預設 = 目前目錄的 art/)
    const artOut = realish(join(artArg ?? 'art', 'out'));
    // stage 已經不存在時,用最近存在的上層轉實體路徑(/tmp → /private/tmp 這類連結才比得起來)
    if (parts.slice(0, i - 1).join(sep) !== artOut) die(`--stage 不在這個專案的 ${artOut} 底下(收到 ${stage});用 --art 指定專案的 art/`);
    if (existsSync(s)) {
      if (item) {
        if (!/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(item)) die(`--item ${item} 不合規`);
        // 只刪這一項自己的檔:<id>.<副檔名>、<id>.clean.<副檔名>、<id>-slices.<副檔名>;不碰 ui.panel.big、symbol.high1-alt 這類前綴相同的別項
        const itemFile = new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(\\.clean|-slices)?\\.[a-z0-9]+$`);
        // 檔名剛好是另一個 item 的 id(例如 ui.btn 與 ui.btn-slices 都是 id)時不刪:讀得到 plan 就排除
        let otherIds = new Set(); try { const pl = JSON.parse(readFileSync(join(artOut, '..', 'restyle', 'plan.json'), 'utf8')); otherIds = new Set((pl.items ?? []).map(x => x?.id).filter(x => x && x !== item)); } catch { /* 沒有 plan:只靠檔名規則 */ }
        const walk = (d) => { for (const name of readdirSync(d)) { const p = join(d, name), st = lstatSync(p); if (st.isDirectory()) walk(p); else if (itemFile.test(name) && !otherIds.has(name.replace(/\.[a-z0-9]+$/, ''))) { rmSync(p, { force: true }); removed.push(p); } } };
        if (statSync(s).isDirectory()) walk(s);
      } else { rmSync(s, { recursive: true, force: true }); removed.push(s); }
    }
  }
  if (tmp) {
    const roots = [...new Set([real(tmpdir()), resolve(tmpdir())])].map(r => join(r, 'game-art-kit'));
    const t = real(tmp);
    if (!roots.some(root => t.startsWith(root + sep))) die(`--tmp 只能是 $TMPDIR/game-art-kit/ 底下的路徑(收到 ${tmp})`);
    // 只能是派工 id 那一層(game-art-kit/<name>/<派工 id>):上一層會連同專案平行派工的暫存一起刪
    if (!roots.some(root => t.startsWith(root + sep) && t.slice(root.length + 1).split(sep).filter(Boolean).length === 2)) die(`--tmp 要恰好是 $TMPDIR/game-art-kit/<name>/<派工 id>(收到 ${tmp})`);
    if (existsSync(t)) { rmSync(t, { recursive: true, force: true }); removed.push(t); }
  }
  return { ok: true, removed: removed.length };
}

// ---------- CLI ----------
const isMain = (() => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  try {
    const [cmd, ...rest] = process.argv.slice(2);
    const f = {}, pos = [];
    for (let i = 0; i < rest.length; i++) { const a = rest[i]; if ((a === '--redo' && cmd !== 'pending') || a === '--repick' || a === '--allow-missing' || a === '--needs-only') f[a.slice(2)] = true; else if (a.startsWith('--')) f[a.slice(2)] = rest[++i] ?? die(`${a} 缺值`); else pos.push(a); }
    // 單張逾時上限 840 秒:平行判斷把 15 分鐘內的 pending 當成正在出圖,逾時要比它短
    const maxTimeout = (t) => { if (t > 840) die('--timeout 最多 840 秒(15 分鐘內的 pending 才算正在出圖)'); return t; };
    const int = (k, def) => { const v = f[k] ?? def; if (v == null) die(`缺 --${k}`); if (!/^\d+$/.test(String(v)) || Number(v) < 1) die(`--${k} 要是正整數`); return Number(v); };
    const plan = () => f.plan ?? die('缺 --plan <art/restyle/plan.json>');
    if (f.limit != null) die('--limit 已取消:素材改風格不設張數上限(使用者 2026-12-02 決定),照新版說明不要帶');
    let r;
    if (cmd === 'pending') {
      // --redo 可給多次:重新解析一次(f 只留最後一個值)
      const redo = []; for (let i = 0; i < rest.length; i++) if (rest[i] === '--redo') { const v = rest[i + 1]; if (!v || v.startsWith('--')) die('pending 的 --redo 要接 item id'); redo.push(v); }
      r = pendingItems(plan(), { art: f.art, redo });
    } else if (cmd === 'plan-sources') {
      // --inventory 可給多次(盤點 + 說明頁那幾次):圖片、圖集與網址合併後一起算
      const invs = []; for (let i = 0; i < rest.length; i++) if (rest[i] === '--inventory') { const v = rest[i + 1]; if (!v || v.startsWith('--')) die('--inventory 缺值'); const j = readJson(v, 'inventory'); if (!j || typeof j !== 'object' || Array.isArray(j)) die(`${v} 不是 inventory 物件`); invs.push(j); }
      if (!invs.length) die('缺 --inventory <inventory.json>');
      r = planSources(mergeInventories(invs));
      // --plan:和 plan.json 現有的值合併(只加不刪;第二次起補說明頁時用,第一次的盤點已刪)
      if (f.plan) { const p0 = readJson(f.plan, 'plan'); const fp = new Map([...(p0.source_fingerprints ?? []), ...r.source_fingerprints].filter(x => typeof x?.sha256 === 'string').map(x => [x.sha256, x])); r = { source_fingerprints: [...fp.values()].sort((a, b) => a.sha256.localeCompare(b.sha256)), source_stems: [...new Set([...(p0.source_stems ?? []), ...r.source_stems].filter(h => typeof h === 'string'))].sort() }; } // 輸出只有這兩個欄位,可直接寫回 plan
    }
    else if (cmd === 'needs') r = needs(plan(), { out: f.out, art: f.art });
    else if (cmd === 'prompt') {
      const p = loadPlan(plan()), art = artOf(plan(), f.art);
      if (f.trial != null) r = { task: 'task_trial', prompt: trialPrompt(p, int('trial')) };
      else r = { task: 'task_ref', prompt: itemPrompt(p, loadStyle(art), itemOf(p, f.item ?? die('缺 --item <id> 或 --trial <n>'))) };
    } else if (cmd === 'trial') r = await trial(plan(), { n: int('n'), outDir: f['out-dir'] ?? die('缺 --out-dir'), budget: f.budget, run: f.run, art: f.art, timeout: maxTimeout(int('timeout', 540)), redo: !!f.redo });
    else if (cmd === 'gen') r = await gen(plan(), { item: f.item ?? die('缺 --item'), ref: f.ref, outDir: f['out-dir'] ?? die('缺 --out-dir'), budget: f.budget, run: f.run, art: f.art, timeout: maxTimeout(int('timeout', 540)), redo: !!f.redo });
    else if (cmd === 'verdict') r = verdict({ art: f.art, outDir: f['out-dir'] ?? die('缺 --out-dir'), item: f.item ?? die('缺 --item'), n: int('n'), value: pos[0] ?? die('缺 accepted|rejected') });
    else if (cmd === 'pick') r = pick(plan(), { trial: f.trial, repick: !!f.repick, art: f.art });
    else if (cmd === 'budget') r = budgetStatus(resolve(f.art ?? die('缺 --art')));
    else if (cmd === 'audit') r = audit({ art: f.art, plan: f.plan, allowMissing: f['allow-missing'] === true });
    else if (cmd === 'gameplay') {
      // --deny 可給多次:說明頁上看到的原遊戲名稱 / 原符號名(只在指令列,不寫進任何檔案)
      const deny = []; for (let i = 0; i < rest.length; i++) if (rest[i] === '--deny') { const v = rest[i + 1]; if (!v || v.startsWith('--')) die('--deny 要接一個詞'); deny.push(v); }
      r = gameplayCheck(plan(), { file: f.file, art: f.art, deny });
    }
    else if (cmd === 'layout') r = layoutCheck(plan(), { file: f.file, art: f.art });
    else if (cmd === 'cleanup') r = cleanup({ stage: f.stage, item: f.item, tmp: f.tmp, art: f.art });
    else if (cmd === 'anims') r = animsCheck(plan(), { art: f.art, needs: f.needs, needsOnly: f['needs-only'] === true });
    else die('用法:restyle.mjs pending | plan-sources | needs | prompt | trial | gen | verdict | pick | budget | audit | gameplay | layout | anims | cleanup(見檔頭)');
    console.log(JSON.stringify(r));
  } catch (e) {
    if (e instanceof Fail && e.extra) console.log(JSON.stringify(e.extra));
    console.error(`錯誤:${e instanceof Fail || e instanceof LockError ? e.message : e?.stack || e}`);
    process.exit(e instanceof LockError ? 2 : e instanceof Fail ? e.code : 2); // 殘留的鎖:結束碼 2
  }
}
