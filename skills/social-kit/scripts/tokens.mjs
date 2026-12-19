#!/usr/bin/env node
// token 管理。**add 只給使用者在自己的終端機執行**(從 stdin 貼 token);agent 與主 agent 不執行 add。
//   node tokens.mjs add <id> <fb|ig|threads>     貼上短效 token → 換長效(fb / ig 再換成粉專 token)→ 查權限 → 存鑰匙圈
//   node tokens.mjs secret <meta|threads>        貼上 App secret 存鑰匙圈
//   node tokens.mjs refresh                      所有帳號:Threads 長效 token 續期;fb / ig 7 天內到期警示(主 agent 每日流程開頭跑)
// 不印 token。
import { join } from 'node:path';
import { loadConfig, workspace, checkId, readJSON, listDirs, out, fail, secretGet, secretSet, tokenGet, graph, redact, ID_RE } from './_lib.mjs';

const [cmd, a1, a2] = process.argv.slice(2);
const cfg = loadConfig();
const ws = workspace(cfg);

async function readStdin(prompt) {
  if (process.stdin.isTTY) process.stderr.write(prompt);
  let s = '';
  for await (const c of process.stdin) s += c;
  return s.trim();
}

async function debugToken(input) {
  const secret = secretGet('meta-app-secret');
  if (!secret || !cfg.SK_META_APP_ID) return null;
  const j = await graph(cfg, 'fb', 'GET', '/debug_token', { input_token: input }, `${cfg.SK_META_APP_ID}|${secret}`);
  return j.data;
}

if (cmd === 'secret') {
  const which = { meta: 'meta-app-secret', threads: 'threads-app-secret' }[a1];
  if (!which) fail('用法:node tokens.mjs secret meta|threads', 2);
  const v = await readStdin(`貼上 ${a1} App secret 後按 Ctrl-D:\n`);
  if (!/^[0-9a-f]{20,64}$/i.test(v)) fail('格式看起來不是 App secret', 2);
  secretSet(which, v);
  out({ saved: which });
} else if (cmd === 'add') {
  const id = checkId(a1), p = a2;
  if (!['fb', 'ig', 'threads'].includes(p)) fail('平台要是 fb / ig / threads', 2);
  const account = readJSON(join(ws, 'accounts', id, 'account.json'));
  if (!account.platforms?.[p]) fail(`account.json 沒有 ${p} 平台`, 2);
  const short = await readStdin(`貼上 ${id} 的 ${p} 短效 token(Graph API Explorer / Threads 授權取得)後按 Ctrl-D:\n`);
  if (short.length < 20 || /\s/.test(short)) fail('token 格式不對', 2);
  let rec;
  try {
    if (p === 'threads') {
      const secret = secretGet('threads-app-secret');
      if (!secret) fail('先執行 node tokens.mjs secret threads', 2);
      const j = await graph(cfg, 'threads-oauth', 'GET', '/access_token', { grant_type: 'th_exchange_token', client_secret: secret }, short);
      rec = { token: j.access_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 5184000), scopes: [] };
      const me = await graph(cfg, 'threads', 'GET', '/me', { fields: 'id,username' }, rec.token);
      if (String(me.id) !== String(account.platforms.threads.user_id)) fail(`這個 token 是 @${me.username}(${me.id}),和 account.json 的 user_id 不同`, 2);
    } else {
      const secret = secretGet('meta-app-secret');
      if (!secret || !cfg.SK_META_APP_ID) fail('先執行 node tokens.mjs secret meta,並在設定檔填 SK_META_APP_ID', 2);
      const ll = await graph(cfg, 'fb', 'GET', '/oauth/access_token', { grant_type: 'fb_exchange_token', client_id: cfg.SK_META_APP_ID, client_secret: secret, fb_exchange_token: short });
      const pageId = p === 'fb' ? account.platforms.fb.page_id : account.platforms.fb?.page_id;
      let token = ll.access_token, expires = ll.expires_in ? Math.floor(Date.now() / 1000) + ll.expires_in : null;
      if (pageId) { const pg = await graph(cfg, 'fb', 'GET', `/${pageId}`, { fields: 'access_token' }, ll.access_token); if (pg.access_token) { token = pg.access_token; expires = null; } }
      const dbg = await debugToken(token);
      rec = { token, expires_at: dbg?.expires_at || expires || null, scopes: dbg?.scopes || [] };
      if (p === 'ig') {
        const me = await graph(cfg, 'ig', 'GET', `/${account.platforms.ig.ig_user_id}`, { fields: 'id,username' }, token);
        if (String(me.id) !== String(account.platforms.ig.ig_user_id)) fail('IG 帳號 ID 不符', 2);
      }
    }
  } catch (e) { fail(redact(e.message), 1); }
  secretSet(`${id}/${p}`, JSON.stringify(rec));
  out({ saved: `${id}/${p}`, expires_at: rec.expires_at, scopes: rec.scopes });
} else if (cmd === 'refresh') {
  const rows = [];
  for (const id of listDirs(join(ws, 'accounts')).filter((x) => ID_RE.test(x))) {
    for (const p of ['fb', 'ig', 'threads']) {
      const t = tokenGet(id, p);
      if (!t?.token) continue;
      const days = t.expires_at ? (t.expires_at * 1000 - Date.now()) / 864e5 : Infinity;
      if (p === 'threads' && days < 30 && days > 0) {
        try {
          const j = await graph(cfg, 'threads-oauth', 'GET', '/refresh_access_token', { grant_type: 'th_refresh_token' }, t.token);
          secretSet(`${id}/${p}`, JSON.stringify({ ...t, token: j.access_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 5184000) }));
          rows.push({ account: id, platform: p, status: 'refreshed' });
        } catch (e) { rows.push({ account: id, platform: p, status: 'failed', detail: redact(e.message) }); }
      } else if (days <= 0) rows.push({ account: id, platform: p, status: 'expired', detail: `使用者重新執行 tokens.mjs add ${id} ${p}` });
      else if (days < 7) rows.push({ account: id, platform: p, status: 'expiring', detail: `${days.toFixed(1)} 天後到期` });
      else rows.push({ account: id, platform: p, status: 'ok' });
    }
  }
  out({ rows });
  process.exit(rows.some((r) => ['failed', 'expired'].includes(r.status)) ? 1 : 0);
} else fail('用法:node tokens.mjs add <id> <fb|ig|threads> | secret meta|threads | refresh', 2);
