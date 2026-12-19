#!/usr/bin/env node
// 發布核准過的草稿(social-editor 發布模式)。
//   node publish.mjs run <YYYYMMDD> --account <id>
// 整段在排他鎖內(<ws>/.publish.lock;拿不到 → 結束碼 4「發布進行中」)。每則依序:
//   ① 已有 published.json → 略過  ② draft-hash 等於核准的 sha256,且核准時看的那版總覽頁上這則的 hash 也相同  ③ user_text 不可空
//   ④ 重跑 lint 必須 pass  ⑤ 帳號啟用、token 在、配額夠  ⑥ 需要公開網址的平台先上傳 GCS → 發布  ⑦ GCS 物件 finally 刪除
// 失敗重試 1 次。結果寫草稿 published.json 與帳號 published.jsonl。
import { existsSync, openSync, closeSync, writeSync, readFileSync, rmSync, appendFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, workspace, accountDir, checkId, checkDate, readJSON, writeJSON, out, fail, tokenGet, redact, sleep, GraphError } from './_lib.mjs';
import { draftHash, loadPost, mediaAbs } from './_draft.mjs';
import { lintDraft } from './_lint.mjs';
import { historyPage } from './_review.mjs';
import { platform } from '../platforms/index.mjs';
import { Storage } from './_storage.mjs';

const args = process.argv.slice(2);
if (args[0] !== 'run') fail('用法:node publish.mjs run <YYYYMMDD> --account <id>', 2);
const date = checkDate(args[1]);
const ai = args.indexOf('--account');
const id = checkId(ai >= 0 ? args[ai + 1] : undefined);
const cfg = loadConfig();
const ws = workspace(cfg);
const ad = accountDir(ws, id);

// ---------- 排他鎖 ----------
const lockPath = join(ws, '.publish.lock');
function takeLock() {
  for (let i = 0; i < 2; i++) {
    try { const fd = openSync(lockPath, 'wx'); writeSync(fd, `${process.pid}\n`); closeSync(fd); return true; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(readFileSync(lockPath, 'utf8').trim());
      let alive = false; try { process.kill(pid, 0); alive = true; } catch (err) { alive = err.code === 'EPERM'; }
      if (alive) return false;
      // 前一次當掉留下的鎖:先原子改名(只有一個程序會成功),確認改走的仍是那個舊鎖才刪,避免刪到別人剛建立的鎖
      const stale = `${lockPath}.stale-${process.pid}`;
      try { renameSync(lockPath, stale); } catch (err) { if (err.code === 'ENOENT') continue; throw err; }
      const moved = Number(readFileSync(stale, 'utf8').trim());
      if (moved !== pid) { try { renameSync(stale, lockPath); } catch { /* */ } return false; }
      rmSync(stale, { force: true });
    }
  }
  return false;
}
if (!takeLock()) { out({ date, account: id, status: 'busy', message: '發布進行中(另一個發布程序持有鎖),這次略過' }); process.exit(4); }
const release = () => { try { if (readFileSync(lockPath, 'utf8').trim() === String(process.pid)) rmSync(lockPath, { force: true }); } catch { /* 已不存在 */ } };
process.on('exit', release);
// 中斷時:刪掉這次上傳還沒刪的物件、清 gcloud 暫存設定,再放鎖
const pending = new Set();
let storageRef = null;
let inFlight = null; // { dir, ctx, h }:發文請求進行中的草稿
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { try {
  // 已送出發文請求(phase=final)時被中斷:結果不明,寫 publish-unknown.json,之後不重發
  if (inFlight?.ctx.phase === 'final' && !existsSync(join(inFlight.dir, 'published.json'))) { try { writeJSON(join(inFlight.dir, 'publish-unknown.json'), { at: new Date().toISOString(), sha256: inFlight.h, error: `發布中被 ${sig} 中斷` }); } catch { /* */ } } for (const o of pending) { try { storageRef?.remove(o); } catch { /* lifecycle 1 天會刪 */ } } storageRef?.close(); } finally { release(); process.exit(130); } });

const results = [];
const storage = new Storage(cfg);
storageRef = storage;
// fail() / process.exit 不會跑 finally:結束時也清掉 gcloud 暫存設定(close 可重複呼叫)
process.on('exit', () => { try { storage.close(); } catch { /* */ } });
try {
  const ap = join(ws, 'approvals', `${date}.json`);
  if (!existsSync(ap)) { out({ date, account: id, results: [], message: '沒有核准檔' }); process.exit(3); }
  const approvals = readJSON(ap).items.filter((x) => x.account === id);
  if (!approvals.length) { out({ date, account: id, results: [], message: '核准檔裡沒有這個帳號的條目' }); process.exit(0); }
  const enabled = existsSync(join(ws, 'enabled', id));
  const account = readJSON(join(ad, 'account.json'));
  const quotaLeft = {};
  for (const a of approvals) {
    const n = a.draft.split('/')[1];
    const dir = join(ad, 'drafts', date, n);
    const r = { draft: `${id}:${n}` };
    results.push(r);
    if (!/^\d{8}\/\d+$/.test(a.draft) || !a.draft.startsWith(`${date}/`)) { r.status = 'rejected'; r.reason = '核准條目格式不對'; continue; }
    if (existsSync(join(dir, 'published.json'))) { r.status = 'skipped'; r.reason = '已發布'; r.permalink = readJSON(join(dir, 'published.json')).permalink; continue; }
    if (existsSync(join(dir, 'publish-unknown.json'))) { r.status = 'rejected'; r.reason = '上次發布結果不明(可能已發出):請使用者到平台確認;沒發出的話刪掉 publish-unknown.json 再核准'; continue; }
    let h; try { h = draftHash(dir); } catch (e) { r.status = 'rejected'; r.reason = e.message; continue; }
    if (h !== a.sha256) { r.status = 'rejected'; r.reason = '雜湊不一致(核准後草稿被改過)'; continue; }
    const hp = historyPage(ws, date, a.reviewGeneratedAt);
    const hi = hp?.items.find((x) => x.account === id && String(x.n) === n);
    if (!hi || hi.sha256 !== a.sha256 || hi.status !== 'pass') { r.status = 'rejected'; r.reason = '核准時看的總覽頁版本找不到這則,或內容 / 狀態不符'; continue; }
    if (!String(a.user_text || '').trim()) { r.status = 'rejected'; r.reason = '核准檔沒有使用者原話'; continue; }
    let lint; try { lint = lintDraft(dir, { accountDir: ad, date }); } catch (e) { lint = { status: 'fail', errors: [`lint 例外:${redact(e.message)}`] }; }
    if (lint.status !== 'pass') { r.status = 'rejected'; r.reason = `lint ${lint.status}:${lint.errors.join(';')}`; continue; }
    if (!enabled) { r.status = 'rejected'; r.reason = '帳號未啟用'; continue; }
    const post = loadPost(dir);
    const mod = platform(post.platform);
    const tok = tokenGet(id, post.platform);
    if (!tok?.token) { r.status = 'rejected'; r.reason = `缺 ${post.platform} token`; continue; }
    const ctx = { cfg, token: tok.token, account, phase: 'prepare' };
    try {
      if (!(post.platform in quotaLeft)) { const q = await mod.quota(ctx); quotaLeft[post.platform] = q ? q.limit - q.used : Infinity; }
    } catch (e) { r.status = 'failed'; r.reason = `查配額失敗:${redact(e.message)}`; continue; }
    if (quotaLeft[post.platform] <= 0) { r.status = 'rejected'; r.reason = `${mod.label} 24 小時發文配額已用完`; continue; }
    // ⑥ 發布(失敗重試 1 次;每次的 GCS 物件都在 finally 刪除)
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const uploaded = [];
      ctx.phase = 'prepare';
      inFlight = { dir, ctx, h }; // 上傳前就設好:中斷時只看這一則的 phase
      try {
        const media = (post.media || []).map((m) => ({ ...m, path: mediaAbs(dir, m) }));
        if (mod.needsPublicUrl) for (const m of media) { const u = storage.upload(m.path); uploaded.push(u.object); pending.add(u.object); m.url = u.url; }
        const res = await mod.publish(ctx, post, media);
        const rec = { platform: post.platform, id: res.id, permalink: res.permalink, publishedAt: new Date().toISOString(), sha256: h, attempt };
        writeJSON(join(dir, 'published.json'), rec);
        appendFileSync(join(ad, 'published.jsonl'), JSON.stringify({ draft: `${date}/${n}`, ...rec }) + '\n');
        Object.assign(r, { status: 'published', permalink: res.permalink, postId: res.id });
        quotaLeft[post.platform]--;
        lastErr = null;
      } catch (e) {
        lastErr = e;
        // 發文請求送出後失敗(逾時、斷線、5xx):平台可能已發出,不重試,標「不明」等使用者確認(避免重複發文)。
        // 明確被拒(4xx)或還在準備階段(建容器、上傳)才可重試。
        if (ctx.phase === 'final' && !(e instanceof GraphError && e.status >= 400 && e.status < 500)) {
          r.status = 'unknown'; r.reason = `發文請求送出後失敗,可能已發出,請到 ${mod.label} 確認:${redact(e.message)}`;
          writeJSON(join(dir, 'publish-unknown.json'), { at: new Date().toISOString(), sha256: h, error: redact(e.message) });
        }
      } finally {
        inFlight = null;
        for (const o of uploaded) { try { storage.remove(o); pending.delete(o); } catch (e) { r.cleanupError = redact(e.message); } }
      }
      if (!lastErr || r.status === 'unknown') break;
      ctx.phase = 'prepare';
      if (attempt === 1) await sleep(Number(process.env.SK_RETRY_MS || 3000));
    }
    if (lastErr && r.status !== 'unknown') { r.status = 'failed'; r.reason = redact(lastErr.message); }
  }
} finally { storage.close(); }

let leftover = null;
{ const st = new Storage(cfg); try { leftover = st.list().length; } catch { leftover = 'unknown'; } finally { st.close(); } }
out({ date, account: id, results, gcsLeftover: leftover });
process.exit(results.some((r) => ['failed', 'unknown'].includes(r.status)) ? 1 : 0);
