#!/usr/bin/env node
// 來源。只用官方 API 與使用者貼在 inbox.txt 的文字;不開任何連結、不爬網頁。
//   node sources.mjs fetch <id> [YYYYMMDD]    抓新來源,合併進 drafts/<date>/sources.json(此時不寫 seen.json)
//   node sources.mjs commit <id> [YYYYMMDD] [--hold <key>,…]   當天草稿都通過 lint(pass / pending)後,把 sources.json 的 key 寫進 state/seen.json;
//        --hold:暫緩的來源(爭議、等使用者決定)另記到 state/held.json(不會再自動出現,但可放行)
//   node sources.mjs fetch <id> [YYYYMMDD] --release <key>,…   使用者同意後,把暫緩的來源放回當天 sources.json
// sources.json:{items:[{key, platform, id, author, text, permalink, timestamp, game}], unavailable:[{source, reason, code}], recordings:[…]}
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { loadConfig, workspace, accountDir, checkId, checkDate, today, readJSON, writeJSON, out, fail, tokenGet, GraphError, sha256, redact } from './_lib.mjs';
import { checkAccount } from './_account.mjs';
import { platform } from '../platforms/index.mjs';
import { lintDraft } from './_lint.mjs';
import { draftNumbers, sourcesFile } from './_draft.mjs';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return (v || '').split(',').map((x) => x.trim()).filter(Boolean); };
const holdKeys = opt('--hold') || [], releaseKeys = opt('--release') || [];
const [cmd, idArg, dateArg] = argv;
if (!['fetch', 'commit'].includes(cmd)) fail('用法:node sources.mjs fetch|commit <id> [YYYYMMDD]', 2);
const id = checkId(idArg);
const date = checkDate(dateArg || today());
const cfg = loadConfig();
const ws = workspace(cfg);
const ad = accountDir(ws, id);
const chk = checkAccount(ws, id);
if (!chk.ok) { out({ id, ...chk }); fail('帳號設定檢查沒過', 1); }
const account = readJSON(join(ad, 'account.json'));
const seenPath = join(ad, 'state', 'seen.json');
const seen = readJSON(seenPath, {});
const heldPath = join(ad, 'state', 'held.json');
const held = readJSON(heldPath, {});

/** inbox.txt:每筆以一行 `---` 分隔;第一行是連結,可有一行「作者:@xxx」,其餘是使用者貼的原文或重點 */
export function parseInbox(text) {
  const items = [], bad = [];
  for (const block of text.split(/^---\s*$/m).map((b) => b.trim()).filter(Boolean)) {
    const lines = block.split('\n');
    const link = lines.shift().trim();
    let u;
    try { u = new URL(link); } catch { bad.push({ source: link.slice(0, 80), reason: '第一行不是網址' }); continue; }
    if (!/^https?:$/.test(u.protocol) || /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/i.test(u.hostname)) { bad.push({ source: link.slice(0, 80), reason: '只收 http(s) 網域網址' }); continue; }
    let author = '';
    const rest = [];
    for (const l of lines) { const m = l.match(/^\s*作者[::]\s*(\S+)/); if (m && !author) author = m[1]; else rest.push(l); }
    if (!author) { const m = u.pathname.match(/^\/@?([\w.]+)/); author = m ? `@${m[1]}` : u.hostname; }
    const text = rest.join('\n').trim();
    if (!text) { bad.push({ source: link.slice(0, 80), reason: '連結底下沒有貼原文或重點(不會去開連結)' }); continue; }
    const host = u.hostname.replace(/^www\./, '');
    const plat = /facebook\.com|fb\.com/.test(host) ? 'fb' : /instagram\.com/.test(host) ? 'ig' : /threads\.(net|com)/.test(host) ? 'threads' : 'web';
    // key 用連結的雜湊(FB 連結常有 ? = & ,,不適合當指令參數)
    items.push({ key: `inbox:${sha256(link).slice(0, 16)}`, platform: plat, id: link, author, text, permalink: link, timestamp: null, game: null });
  }
  return { items, bad };
}

async function fetchAll() {
  const items = [], unavailable = [];
  for (const src of account.sources || []) {
    const label = `${src.platform} ${src.username || src.page_id}`;
    const tok = tokenGet(id, src.platform);
    if (!account.platforms[src.platform]) { unavailable.push({ source: label, reason: `本帳號沒有 ${src.platform} 平台,無法讀取` }); continue; }
    if (!tok?.token) { unavailable.push({ source: label, reason: `缺 ${src.platform} token(使用者用 tokens.mjs add 放入)` }); continue; }
    try {
      const posts = await platform(src.platform).fetchSources({ cfg, token: tok.token, account }, src);
      for (const p of posts) items.push({ key: `${src.platform}:${p.id}`, platform: src.platform, ...p, game: src.game || null });
    } catch (e) {
      if (e instanceof GraphError) {
        const mod = platform(src.platform);
        const need = e.isPermission ? `(缺權限:${[...mod.readScopes, mod.readFeature].filter(Boolean).join('、')} 其中之一,或目標不是可讀的帳號)` : '';
        unavailable.push({ source: label, reason: `無法判定${need}`, code: e.code ?? e.status, error: e.message });
      } else unavailable.push({ source: label, reason: '無法判定(連線失敗)', error: e.message });
    }
  }
  const inboxPath = join(ad, 'inbox.txt');
  if (existsSync(inboxPath)) {
    const { items: inb, bad } = parseInbox(readFileSync(inboxPath, 'utf8'));
    items.push(...inb);
    for (const b of bad) unavailable.push({ ...b, source: `inbox ${redact(b.source)}` });
  }
  // 錄影(Codex 實況用):以檔名 + 大小 + 修改時間當 key,不讀內容
  const recDir = join(ad, 'recordings');
  const recordings = [];
  if (existsSync(recDir)) for (const f of readdirSync(recDir)) {
    if (!/\.(mp4|mov|mkv)$/i.test(f)) continue;
    const st = statSync(join(recDir, f));
    recordings.push({ key: `rec:${sha256(`${f}\0${st.size}\0${st.mtimeMs}`).slice(0, 16)}`, file: f, size: st.size });
  }
  return { items, unavailable, recordings };
}

if (cmd === 'fetch') {
  const r = await fetchAll();
  const sf = sourcesFile(ad, date);
  const prev = readJSON(sf, { items: [], unavailable: [], recordings: [] });
  const known = new Set(prev.items.map((i) => i.key));
  const fresh = r.items.filter((i) => !seen[i.key] && !known.has(i.key));
  const prevRec = new Set((prev.recordings || []).map((x) => x.key));
  const newRec = r.recordings.filter((x) => !seen[x.key] && !prevRec.has(x.key));
  const released = [];
  for (const k of releaseKeys) {
    if (!held[k]) fail(`state/held.json 沒有暫緩的來源 ${k}`, 2);
    if (!known.has(k) && !fresh.some((i) => i.key === k)) { fresh.push({ ...held[k].item, released: true }); released.push(k); }
    delete held[k];
  }
  if (releaseKeys.length) writeJSON(heldPath, held);
  const merged = { items: [...prev.items, ...fresh], unavailable: r.unavailable, recordings: [...(prev.recordings || []), ...newRec], fetchedAt: new Date().toISOString() };
  writeJSON(sf, merged);
  out({ id, date, new: fresh.length, released, held: Object.keys(held), total: merged.items.length, byPlatform: fresh.reduce((a, i) => ((a[i.platform] = (a[i.platform] || 0) + 1), a), {}), newRecordings: newRec.map((x) => x.file), unavailable: r.unavailable, file: `accounts/${id}/drafts/${date}/sources.json` });
} else {
  const sf = sourcesFile(ad, date);
  if (!existsSync(sf)) fail('當天沒有 sources.json(先跑 fetch)', 2);
  const nums = draftNumbers(ad, date);
  const bad = [];
  for (const n of nums) {
    const r = lintDraft(join(ad, 'drafts', date, String(n)), { accountDir: ad, date });
    if (r.status === 'fail') bad.push({ draft: n, errors: r.errors });
  }
  if (bad.length) { out({ id, date, committed: 0, failing: bad }); fail('還有草稿沒通過 lint,不寫 seen.json(來源保留到下次)', 1); }
  const s = readJSON(sf);
  const now = new Date().toISOString();
  let added = 0;
  // 錄影只在當天有 video-brief.json 用到它時才算處理過(沒排影片的錄影留到下次)
  const used = new Set();
  for (const n of nums) {
    const bp = join(ad, 'drafts', date, String(n), 'video-brief.json');
    if (existsSync(bp)) { const b = readJSON(bp); if (b.recording) used.add(basename(b.recording)); }
  }
  const recs = (s.recordings || []).filter((r) => used.has(r.file));
  for (const k of holdKeys) if (!s.items.some((i) => i.key === k)) fail(`--hold 的 ${k} 不在當天 sources.json`, 2);
  for (const i of [...s.items, ...recs]) if (!seen[i.key]) { seen[i.key] = now; added++; }
  for (const k of holdKeys) held[k] = { heldAt: now, date, item: s.items.find((i) => i.key === k) };
  writeJSON(seenPath, seen);
  if (holdKeys.length) writeJSON(heldPath, held);
  out({ id, date, committed: added, held: holdKeys, drafts: nums.length });
}
