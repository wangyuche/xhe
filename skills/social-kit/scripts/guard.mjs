#!/usr/bin/env node
// social-editor 的 PreToolUse hook(Bash / Read / Write / Edit / MultiEdit / NotebookEdit / Grep / Glob)。
// stdin:Claude Code hook JSON;允許 → 結束碼 0;拒絕 → 結束碼 2,原因寫 stderr(會回給 agent)。任何內部錯誤都當拒絕。
// 測試:node guard.mjs --test '<hook JSON>'(印 allow / deny 與原因,結束碼同上)。
//
// 規則摘要(見 social-kit SKILL.md「守門」):
//   帳號鎖定:以 agent_id 為 key(沒有 agent_id 就拒絕),第一次 `profile.mjs init|check <id>` 時把 id 記在 ~/.cache/social-kit/guard/<key>;之後換 id 一律拒絕。
//   Bash:只准「單一允許入口 + 參數」;引號外不得有 shell 特殊字元;雙引號內不得有 $ ` \;不得換行。
//   Write / Edit:只准鎖定帳號的 account.json、persona.md、inbox.txt、drafts/<date>/<n>/post.json(已發布不可)、video-brief.json。
//   Read / Grep / Glob / cat / ls:拒絕 social-kit 設定目錄、SA 金鑰、gcloud / codex 設定、鑰匙圈、.env、其他帳號目錄。
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, basename, dirname, isAbsolute, relative, sep } from 'node:path';

const realExit = process.exit.bind(process);
process.exit = (c) => realExit(c === 0 ? 0 : 2);   // _lib 的 fail() 等任何非 0 都變成「拒絕」
process.on('uncaughtException', (e) => { process.stderr.write(`social-kit guard 內部錯誤,拒絕:${e.message}\n`); realExit(2); });

const lib = await import('./_lib.mjs');
const { KIT, ID_RE, DATE_RE, realish, inside, loadConfig, workspace } = lib;
const SKILLS = dirname(KIT);
// 同 repo 的 kit 與 ~/.claude/skills 下的 kit 都認(兩者可能是不同的 checkout)
const kitDirs = (name) => [...new Set([join(SKILLS, name), join(homedir(), '.claude', 'skills', name)].map((p) => realish(p)))];
const GAKS = kitDirs('game-art-kit');
const MVKS = kitDirs('motion-video-kit');
const GAK = GAKS[0];

let input;
const testIdx = process.argv.indexOf('--test');
try { input = JSON.parse(testIdx >= 0 ? process.argv[testIdx + 1] : readFileSync(0, 'utf8')); } catch { deny('hook 輸入不是 JSON'); }

function deny(msg) { process.stderr.write(`social-kit guard 拒絕:${msg}\n`); if (testIdx >= 0) process.stdout.write(`deny ${msg}\n`); realExit(2); }
function allow(msg = '') { if (testIdx >= 0) process.stdout.write(`allow ${msg}\n`); realExit(0); }

const cfg = loadConfig({ required: false });
const ws = workspace(cfg);
const accountsDir = join(ws, 'accounts');

// ---------- 帳號鎖定 ----------
// 鎖定以 subagent 的 agent_id 為單位(每次派工不同);沒有 agent_id 就拒絕,不退回 session_id(同一主 session 的多次派工會共用)
if (!input.agent_id) deny('缺 agent_id:social-kit 守門只用在 social-editor subagent');
const key = String(input.agent_id).replace(/[^\w-]/g, '_');
const lockDir = process.env.SK_GUARD_STATE && lib.testMode() ? process.env.SK_GUARD_STATE : join(homedir(), '.cache', 'social-kit', 'guard');
const lockFile = join(lockDir, key);
// 清掉 3 天以上的舊鎖定檔
try { for (const f of readdirSync(lockDir)) { const p = join(lockDir, f); if (Date.now() - statSync(p).mtimeMs > 3 * 864e5) rmSync(p, { force: true }); } } catch { /* 目錄不存在 */ }
let locked = existsSync(lockFile) ? readFileSync(lockFile, 'utf8').trim() : null;
function lockTo(id) {
  if (locked && locked !== id) deny(`這個 agent 已鎖定帳號 ${locked},不能改操作 ${id}`);
  if (!locked) { mkdirSync(lockDir, { recursive: true }); writeFileSync(lockFile, id + '\n'); locked = id; }
}
const acct = () => (locked ? join(accountsDir, locked) : null);

// ---------- 受保護路徑 ----------
function protectedPaths() {
  const h = homedir();
  // ~/.config 整個(含 game-art-kit 的區網位址)、其他工具的憑證、~/.claude(skill 是連到 repo 的連結,解析後不在這裡)
  const ps = [join(h, '.config'), join(h, '.codex'), join(h, 'Library', 'Keychains'), join(h, '.ssh'), join(h, '.cache', 'social-kit'), join(h, '.aws'), join(h, '.netrc'), join(h, '.docker'), join(h, '.kube'), join(h, '.gnupg'), join(h, '.npmrc'), join(h, '.claude'), join(h, '.local', 'state')];
  if (cfg.SK_GCS_SA_KEY_FILE) ps.push(cfg.SK_GCS_SA_KEY_FILE);
  if (process.env.SK_CONFIG) ps.push(process.env.SK_CONFIG);
  return ps.map((p) => realish(p));
}
function readBlocked(p, { tree = false } = {}) {
  const abs = realish(isAbsolute(p) ? p : resolve(input.cwd || process.cwd(), p));
  if (/^\.env/.test(basename(abs))) return '.env 檔';
  // Claude Code 把太長的工具輸出存到 ~/.claude/projects/<專案>/tool-results/,要讓 agent 讀得到自己的輸出
  // 只限這個 session 的(路徑裡要有 session_id),不能讀其他專案 / session 的輸出
  const tr = relative(realish(join(homedir(), '.claude', 'projects')), abs).split(sep);
  const sid = String(input.session_id || '');
  const toolResult = !tree && sid.length >= 8 && tr[0] !== '..' && !isAbsolute(tr[0]) && tr.includes('tool-results') && tr.slice(1, tr.indexOf('tool-results')).includes(sid);
  for (const q of protectedPaths()) {
    if (inside(abs, q) && !toolResult) return '受保護的設定 / 金鑰';
    if (tree && inside(q, abs)) return '範圍包含受保護的設定 / 金鑰';
  }
  // 總覽頁與核准檔含所有帳號的草稿:subagent 不能讀(review.mjs 的輸出只有摘要)
  for (const q of [join(ws, 'review'), join(ws, 'approvals')].map((x) => realish(x))) {
    if (inside(abs, q)) return '總覽頁 / 核准檔含其他帳號的內容';
    if (tree && inside(q, abs)) return '範圍包含總覽頁 / 核准檔(指定到自己的帳號目錄)';
  }
  if (inside(abs, accountsDir)) {
    const rel = relative(realish(accountsDir), abs);
    const id = rel.split(sep)[0];
    if (!id) return tree ? '範圍包含所有帳號(指定到自己的帳號目錄)' : null;
    if (!locked) return '還沒鎖定帳號(先跑 profile.mjs check <id>)';
    if (id !== locked) return `其他帳號 ${id}`;
  } else if (tree && inside(accountsDir, abs)) return '範圍包含所有帳號(指定到自己的帳號目錄)';
  // 白名單:只准鎖定的帳號目錄、kit 目錄、模板、這個 session 的長工具輸出(其他一律不能讀,不靠列舉憑證檔)
  const okRoots = [acct(), ...kitDirs('social-kit'), ...GAKS, ...MVKS, join(ws, 'templates')].filter(Boolean).map((x) => realish(x));
  if (toolResult || okRoots.some((r) => inside(abs, r))) return null;
  return '不在可讀範圍(只能讀自己的帳號目錄、kit 與模板)';
}

// ---------- shell 字串切詞(只接受簡單引號) ----------
function tokenize(cmd) {
  if (/[\n\r]/.test(cmd)) deny('指令不能換行');
  const toks = []; let cur = '', i = 0, has = false;
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === ' ' || c === '\t') { if (has) { toks.push(cur); cur = ''; has = false; } i++; continue; }
    if (c === "'") { const j = cmd.indexOf("'", i + 1); if (j < 0) deny('單引號沒有關'); cur += cmd.slice(i + 1, j); has = true; i = j + 1; continue; }
    if (c === '"') {
      const j = cmd.indexOf('"', i + 1); if (j < 0) deny('雙引號沒有關');
      const seg = cmd.slice(i + 1, j);
      if (/[$`\\]/.test(seg)) deny('雙引號內不能有 $ ` \\(改用單引號)');
      cur += seg; has = true; i = j + 1; continue;
    }
    if (/[;&|<>()$`\\*?[\]{}~!#]/.test(c)) deny(`引號外不能有 shell 特殊字元 ${c}(一次只跑一個指令)`);
    cur += c; has = true; i++;
  }
  if (has) toks.push(cur);
  return toks;
}

const isDate = (s) => DATE_RE.test(s || '');
const inAcct = (p) => locked && p && isAbsolute(p) && inside(p, acct());
const draftDirOk = (p) => {
  if (!inAcct(p)) return false;
  const r = relative(realish(acct()), realish(p)).split(sep);
  return r.length === 3 && r[0] === 'drafts' && isDate(r[1]) && /^\d+$/.test(r[2]);
};

function checkBash(cmd) {
  const t = tokenize(cmd);
  if (!t.length) deny('空指令');
  const [prog, ...rest] = t;
  const RO = ['ls', 'cat', 'head', 'tail', 'wc', 'shasum', 'file', 'date', 'pwd'];
  if (RO.includes(prog)) {
    // ls 沒給路徑會列出 cwd:cwd 也要在可讀範圍
    if (prog === 'ls' && !rest.some((a) => !a.startsWith('-'))) { const why = readBlocked(input.cwd || process.cwd(), { tree: true }); if (why) deny(`ls(目前目錄):${why}(請給自己帳號目錄的絕對路徑)`); }
    // date 的參數只准 +格式 / 選項(不碰檔案);head / tail 的 -n 數值不是路徑
    if (prog === 'date') { if (rest.some((a) => !/^[+-]/.test(a))) deny('date 只准 +格式 與選項'); if (rest.some((a) => /^-[a-zA-Z]*[rf]/.test(a))) deny('date 不能讀檔(-r / -f)'); return allow('date'); }
    for (const [k, a] of rest.entries()) {
      if (['head', 'tail'].includes(prog) && /^\d+$/.test(a) && /^-[nc]$/.test(rest[k - 1] || '')) continue;
      if (a.startsWith('-')) {
        // 選項只准各指令固定的幾個(路徑黏在選項後面、--files-from 這類會繞過檢查)
        const OPT = { ls: /^-[lahtSrF1]+$/, cat: /^-[nbsvetu]+$/, head: /^-(?:[nc]\d*|\d+)$/, tail: /^-(?:[nc]\d*|\d+)$/, wc: /^-[lwcm]+$/, shasum: /^-a$|^-[bp]$/, file: /^-[bLi]+$/, pwd: /^-[LP]$/ }[prog];
        if (!OPT || !OPT.test(a)) deny(`${prog} 不允許選項 ${a}`);
        continue;
      }
      if (prog === 'shasum' && rest[k - 1] === '-a') { if (!/^(?:1|256|512)$/.test(a)) deny('shasum -a 只准 1 / 256 / 512'); continue; }
      const why = readBlocked(a, { tree: prog === 'ls' }); if (why) deny(`${prog} ${a}:${why}`);
    }
    return allow(prog);
  }
  if (prog !== 'node') deny(`不允許的指令 ${prog}(只准 kit 入口腳本與 ${RO.join(' / ')})`);
  const [script, sub, ...more] = rest;
  if (!script || script.startsWith('-')) deny('node 後面要直接接允許的腳本絕對路徑(不能加 node 參數、不能 -e)');
  if (!isAbsolute(script)) deny('腳本要寫絕對路徑');
  const s = realish(script);
  const S = (name) => realish(join(KIT, 'scripts', name));
  // --out=/x 這類寫法:把 = 後面的值也當參數檢查
  const args = rest.slice(1).flatMap((a) => (/^--?[\w-]+=/.test(a) ? [a.split('=')[0], a.slice(a.indexOf('=') + 1)] : [a]));
  const absArgs = args.filter((a) => isAbsolute(a));
  // 同一個參數不能出現兩次(腳本取最後一個、這裡可能只檢查第一個);路徑參數一定要絕對路徑
  const seenFlags = new Set();
  const PATH_FLAGS = new Set(['--out', '--record', '--frames-dir', '--dir', '--file', '--input', '--image', '--ref', '--workflow', '--deliver']);
  for (const [k, a] of args.entries()) {
    if (!/^--?[\w-]+$/.test(a)) continue;
    if (seenFlags.has(a) && a !== '--set') deny(`參數 ${a} 重複`); // --set 本來就可以帶多個
    seenFlags.add(a);
    if (PATH_FLAGS.has(a) && !isAbsolute(args[k + 1] || '')) deny(`${a} 要寫絕對路徑`);
  }
  // 相對路徑參數:含 .. 或指到實際存在的檔案 / 目錄都不行(一律寫絕對路徑,才能檢查是否在本帳號內)
  // 文字參數(標題、提示詞、顏色…)不是路徑:不套相對路徑規則
  const TEXT_FLAGS = new Set(['--title', '--sub', '--set', '--name', '--seeds', '--seed', '--text', '--prompt', '--bg', '--fg', '--note', '--size', '--width', '--height', '--lang']);
  for (const [k, a] of args.entries()) {
    if (TEXT_FLAGS.has(args[k - 1])) continue;
    if (isAbsolute(a) || a.startsWith('-') || a === locked || /^\d{8}$/.test(a)) continue;
    // 像路徑的(含 /、有副檔名、~ 開頭、.. / .)或實際存在的都要寫絕對路徑;新檔名用相對路徑會寫到帳號外
    if (/(^|\/)\.\.(\/|$)/.test(a) || a.startsWith('./') || a === '.' || a.startsWith('~') || (a.includes('/') && !/^https?:\/\//.test(a)) || /\.[A-Za-z][A-Za-z0-9]{0,4}$/.test(a) || existsSync(resolve(input.cwd || process.cwd(), a))) deny(`參數要寫絕對路徑(不接受相對路徑):${a}`);
  }

  if (s === S('profile.mjs')) {
    if (!['init', 'check'].includes(sub)) deny('profile.mjs 只准 init / check(啟用 / 停用由主 agent 在使用者確認後執行)');
    if (!ID_RE.test(more[0] || '') || more.length !== 1) deny('profile.mjs init|check <id>');
    lockTo(more[0]); return allow('profile');
  }
  if (s === S('check.mjs')) {
    if (['all', 'gcs-ls'].includes(sub) && args.length === 1) return allow('check');
    if (!locked) deny('先跑 profile.mjs check <id> 鎖定帳號');
    if (sub !== locked || args.length !== 1) deny(`check.mjs 只能查 ${locked} / all / gcs-ls`);
    return allow('check');
  }
  if (!locked) deny('先跑 profile.mjs check <id>(或新增社群時 profile.mjs init <id>)鎖定帳號');
  if (s === S('sources.mjs')) {
    const m2 = [...more]; const fl = sub === 'fetch' ? '--release' : '--hold';
    const fi = m2.indexOf(fl); if (fi >= 0) { if (!/^[\w:./@%-]+(,[\w:./@%-]+)*$/.test(m2[fi + 1] || '')) deny(`${fl} 後面要接來源 key`); m2.splice(fi, 2); }
    if (!['fetch', 'commit'].includes(sub) || m2[0] !== locked || (m2[1] && !isDate(m2[1])) || m2.length > 2) deny(`sources.mjs fetch ${locked} [YYYYMMDD] [--release k,…] | commit ${locked} [YYYYMMDD] [--hold k,…]`);
    return allow('sources');
  }
  if (s === S('draft.mjs')) {
    if (sub === 'next') { if (more[0] !== locked || (more[1] && !isDate(more[1])) || more.length > 2) deny(`draft.mjs next ${locked} [YYYYMMDD]`); return allow('draft next'); }
    if (sub === 'hash') { if (!draftDirOk(more[0]) || more.length !== 1) deny('draft.mjs hash <本帳號草稿目錄>'); return allow('draft hash'); }
    if (sub === 'add-media') { if (!draftDirOk(more[0]) || !inAcct(more[1]) || more.length !== 2) deny('draft.mjs add-media <本帳號草稿目錄> <本帳號內的圖>'); return allow('draft add-media'); }
    if (sub === 'instructions') { if (!draftDirOk(more[0]) || more.length !== 1) deny('draft.mjs instructions <本帳號草稿目錄>'); return allow('draft instructions'); }
    deny('draft.mjs 只准 next / hash / add-media / instructions(attach 由主 agent 執行)');
  }
  if (s === S('lint.mjs')) {
    if ((args.length === 1 && draftDirOk(args[0])) || (args.length === 2 && args[0] === locked && isDate(args[1]))) return allow('lint');
    deny(`lint.mjs <本帳號草稿目錄> | ${locked} <YYYYMMDD>`);
  }
  if (s === S('card.mjs')) { if (!draftDirOk(sub)) deny('card.mjs <本帳號草稿目錄> …'); if (absArgs.some((a) => a !== sub)) deny('card.mjs 其他參數不能是路徑'); return allow('card'); }
  if (s === S('review.mjs')) deny('review.mjs 由主 agent 執行(總覽頁含所有帳號;重建會改變使用者要核准的版本)');
  if (s === S('publish.mjs')) {
    if (sub === 'run' && isDate(more[0]) && more[1] === '--account' && more[2] === locked && more.length === 3) return allow('publish');
    deny(`publish.mjs 只准 run <YYYYMMDD> --account ${locked}`);
  }
  if (s === S('scrub.mjs')) {
    if (!args.length) deny('scrub.mjs <路徑>');
    for (const a of args) if (!(inAcct(a) || inside(a, join(ws, 'review')) || inside(a, join(ws, 'logs')))) deny(`scrub.mjs 只掃本帳號、review、logs:${a}`);
    return allow('scrub');
  }
  const gakDir = GAKS.find((g) => s === realish(join(g, 'scripts', 'comfy.mjs')) || s === realish(join(g, 'scripts', 'sprite.mjs')));
  if (gakDir && s === realish(join(gakDir, 'scripts', 'comfy.mjs'))) {
    if (sub === 'check' && args.length === 1) return allow('comfy check');
    if (sub === 'run') {
      const wf = more[0];
      if (!wf || !inside(wf, join(gakDir, 'workflows'))) deny('comfy.mjs run 只能用 game-art-kit/workflows 裡的骨架');
      const oi = more.indexOf('--out');
      if (oi < 0 || !inAcct(more[oi + 1]) || !relative(realish(acct()), realish(more[oi + 1])).startsWith(`drafts${sep}`)) deny('comfy.mjs run 的 --out 要在本帳號 drafts/ 底下');
      if (more.includes('--url')) deny('不能用 --url 改 ComfyUI 位址');
      for (const a of absArgs) if (!(inAcct(a) || inside(a, join(gakDir, 'workflows')))) deny(`comfy.mjs 的路徑參數要在本帳號內:${a}`);
      return allow('comfy run');
    }
    deny('comfy.mjs 只准 check / run');
  }
  if (gakDir && s === realish(join(gakDir, 'scripts', 'sprite.mjs'))) {
    if (!absArgs.length || absArgs.some((a) => !inAcct(a))) deny('sprite.mjs 的路徑都要在本帳號內');
    return allow('sprite');
  }
  if (MVKS.some((m) => s === realish(join(m, 'scripts', 'voice-audition.mjs')))) {
    const ai = args.indexOf('--account');
    if (ai < 0 || realish(args[ai + 1] || '/') !== realish(acct())) deny(`voice-audition.mjs 的 --account 要是 ${acct()}`);
    if (absArgs.some((a) => !inAcct(a))) deny('voice-audition.mjs 的路徑要在本帳號內');
    return allow('voice-audition');
  }
  deny(`不在允許清單的腳本:${basename(script)}(approve / tokens / 其他 kit 的腳本由主 agent 或使用者執行)`);
}

function checkWrite(p) {
  if (!locked) deny('先跑 profile.mjs check|init <id> 鎖定帳號');
  if (!p || !isAbsolute(p)) deny('路徑要寫絕對路徑');
  if (!inAcct(p)) deny(`只能寫鎖定帳號 ${locked} 的檔案`);
  const r = relative(realish(acct()), realish(p)).split(sep);
  const ok1 = r.length === 1 && ['account.json', 'persona.md', 'inbox.txt'].includes(r[0]);
  const ok2 = r.length === 4 && r[0] === 'drafts' && isDate(r[1]) && /^\d+$/.test(r[2]) && ['post.json', 'video-brief.json'].includes(r[3]);
  if (!ok1 && !ok2) deny(`不能用 Write / Edit 寫 ${r.join('/')}(只准 account.json、persona.md、inbox.txt、drafts/<日期>/<n>/post.json、video-brief.json;其他由 kit 腳本寫)`);
  if (ok2 && existsSync(join(acct(), r[0], r[1], r[2], 'published.json'))) deny('這則已發布,不能再改');
  return allow('write');
}

const tool = input.tool_name;
const ti = input.tool_input || {};
switch (tool) {
  case 'Bash': checkBash(String(ti.command || '')); break;
  case 'Write': case 'Edit': case 'MultiEdit': checkWrite(ti.file_path); break;
  case 'NotebookEdit': deny('不能編輯 notebook'); break;
  case 'Read': { const why = readBlocked(String(ti.file_path || '')); if (why) deny(`讀 ${ti.file_path}:${why}`); allow('read'); break; }
  case 'Grep': case 'Glob': {
    if (!ti.path) deny(`${tool} 要指定 path(本帳號目錄或 kit 目錄)`);
    const why = readBlocked(String(ti.path), { tree: true }); if (why) deny(`${tool} ${ti.path}:${why}`);
    // pattern / glob 不能用 .. 或絕對路徑跳出 path
    for (const g of [ti.pattern, ti.glob].filter((x) => tool === 'Glob' ? x != null : x === ti.glob && x != null)) if (/(^|[\/{,])\.\.([\/},]|$)|^[\/~]|[{,][\/~]/.test(String(g))) deny(`${tool} 的 pattern 不能用 .. 或絕對路徑:${g}`);
    allow(tool); break;
  }
  default: allow(tool);
}
