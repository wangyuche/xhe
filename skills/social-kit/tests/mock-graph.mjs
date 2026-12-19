#!/usr/bin/env node
// 假 Meta Graph / Threads API + 假儲存的公開網址(只聽 127.0.0.1)。selftest 用,不連真的 Meta。
//   node mock-graph.mjs <假儲存目錄>   → stdout 第一行 {"port":N}
// 特殊值:
//   來源 username / page_id = noperm → error code 10(缺權限)
//   發文內容含 FAILME → 每次都 500;含 FAILONCE → 第一次 500、第二次成功
//   IG 帳號 ID 99999 → 配額已滿
//   IG / Threads 建容器時會真的去抓 image_url / video_url(驗證有上傳到假儲存);抓不到 → 400
// 管理:GET /__log(所有發文呼叫)、POST /__reset
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, normalize } from 'node:path';

const storeDir = process.argv[2];
const log = [];
let seq = 1000;
const failOnce = new Set();
const containers = {};

const SOURCES = {
  ig: { gamenews: [
    { id: 'ig1', caption: '【公告】新角色「星夜騎士」12 月 24 日正式上線,上線期間登入就送十連抽券,活動到一月七日為止,大家快去試試看吧!', permalink: 'https://www.instagram.com/p/AAA111/', timestamp: '2026-12-18T10:00:00+0000', username: 'gamenews' },
    { id: 'ig2', caption: '冬季改版維護預告:12/20 凌晨 2 點到 6 點停機,維護後開放新地圖「霜雪迴廊」。', permalink: 'https://www.instagram.com/p/AAA222/', timestamp: '2026-12-18T12:00:00+0000', username: 'gamenews' },
  ] },
  threads: { gamedev: [{ id: 'th1', text: '開發日誌:新地圖的雪地腳印是即時運算的', permalink: 'https://www.threads.com/@gamedev/post/TH1', timestamp: '2026-12-18T09:00:00+0000', username: 'gamedev' }] },
  fb: { '123456789': [{ id: '123456789_1', message: '粉專公告:聖誕活動抽獎名單已公布', permalink_url: 'https://www.facebook.com/123456789/posts/1', created_time: '2026-12-18T08:00:00+0000', from: { name: '遊戲官方粉專' } }] },
};

function send(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }
const gerr = (res, code, status = 400, msg = 'error') => send(res, status, { error: { message: msg, code, type: 'OAuthException' } });

async function body(req) {
  const chunks = []; for await (const c of req) chunks.push(c);
  const buf = Buffer.concat(chunks);
  const ct = req.headers['content-type'] || '';
  if (ct.startsWith('multipart/form-data')) {
    const fd = await new Response(buf, { headers: { 'content-type': ct } }).formData();
    const o = {}; for (const [k, v] of fd) o[k] = typeof v === 'string' ? v : `<file ${v.size} bytes>`; return o;
  }
  return Object.fromEntries(new URLSearchParams(buf.toString()));
}

async function mediaOk(url) {
  try { const r = await fetch(url); return r.ok && (await r.arrayBuffer()).byteLength > 0; } catch { return false; }
}

function maybeFail(res, text, what) {
  if (/FAILME/.test(text || '')) { gerr(res, 2, 500, `temporary ${what} failure`); return true; }
  if (/FAILONCE/.test(text || '') && !failOnce.has(text)) { failOnce.add(text); gerr(res, 2, 500, 'temporary failure once'); return true; }
  return false;
}

const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname; const q = Object.fromEntries(u.searchParams);
  try {
    if (p.startsWith('/media/')) {
      const f = normalize(join(storeDir, decodeURIComponent(p.slice(7))));
      if (!f.startsWith(normalize(storeDir)) || !existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200); return res.end(readFileSync(f));
    }
    if (p === '/__log') return send(res, 200, log);
    if (p === '/__reset') { log.length = 0; failOnce.clear(); return send(res, 200, { ok: true }); }
    const b = req.method === 'POST' ? await body(req) : {};
    const P = { ...q, ...b };
    if (!P.access_token) return gerr(res, 190, 400, 'missing token');
    // ---------- Threads ----------
    if (p.startsWith('/threads/')) {
      const rest = p.slice('/threads'.length);
      if (rest === '/profile_posts') {
        if (P.username === 'noperm') return gerr(res, 10, 403, 'Application does not have permission for this action');
        return send(res, 200, { data: SOURCES.threads[P.username] || [] });
      }
      if (rest === '/me') return send(res, 200, { id: '17840000000000002', username: 'me' });
      if (rest === '/access_token' || rest === '/refresh_access_token') return send(res, 200, { access_token: 'THAAfake' + 'x'.repeat(30), expires_in: 5184000 });
      let m;
      if ((m = rest.match(/^\/(\d+)\/threads_publishing_limit$/))) return send(res, 200, { data: [{ quota_usage: 0, config: { quota_total: 250 } }] });
      if ((m = rest.match(/^\/(\d+)\/threads$/)) && req.method === 'POST') {
        if (maybeFail(res, P.text, 'threads')) return;
        const url = P.image_url || P.video_url;
        if (url && !(await mediaOk(url))) return gerr(res, 100, 400, 'media url not fetchable');
        const id = String(++seq); containers[id] = 'FINISHED';
        log.push({ platform: 'threads', step: 'container', id, text: P.text, media_type: P.media_type, hasUrl: !!url });
        return send(res, 200, { id });
      }
      if ((m = rest.match(/^\/(\d+)\/threads_publish$/)) && req.method === 'POST') {
        const id = String(++seq); log.push({ platform: 'threads', step: 'publish', id, creation_id: P.creation_id });
        return send(res, 200, { id });
      }
      if ((m = rest.match(/^\/(\d+)$/))) {
        if (containers[m[1]]) return send(res, 200, { id: m[1], status: containers[m[1]] });
        return send(res, 200, { id: m[1], permalink: `https://www.threads.com/@me/post/${m[1]}` });
      }
      return gerr(res, 100, 404, `no route ${rest}`);
    }
    // ---------- Facebook / Instagram Graph ----------
    if (!p.startsWith('/graph/')) return gerr(res, 100, 404, 'no route');
    const rest = p.slice('/graph'.length);
    let m;
    if (rest === '/debug_token') return send(res, 200, { data: { scopes: ['pages_manage_posts', 'pages_read_engagement', 'pages_show_list'], expires_at: 0 } });
    if (rest === '/oauth/access_token') return send(res, 200, { access_token: 'EAAfake' + 'y'.repeat(30), expires_in: 5184000 });
    if ((m = rest.match(/^\/([\w]+)\/posts$/))) {
      if (m[1] === 'noperm') return gerr(res, 10, 403, 'requires Page Public Content Access');
      return send(res, 200, { data: SOURCES.fb[m[1]] || [] });
    }
    if ((m = rest.match(/^\/(\d+)\/content_publishing_limit$/))) return send(res, 200, { data: [{ quota_usage: m[1] === '99999' ? 100 : 3, config: { quota_total: 100 } }] });
    if ((m = rest.match(/^\/(\d+)\/media$/)) && req.method === 'POST') {
      if (maybeFail(res, P.caption, 'ig')) return;
      const url = P.image_url || P.video_url;
      if (!url || !(await mediaOk(url))) return gerr(res, 9004, 400, 'media url not fetchable');
      const id = String(++seq); containers[id] = 'IN_PROGRESS';
      setTimeout(() => { containers[id] = 'FINISHED'; }, 30);
      log.push({ platform: 'ig', step: 'container', id, caption: P.caption, media_type: P.media_type || 'IMAGE' });
      return send(res, 200, { id });
    }
    if ((m = rest.match(/^\/(\d+)\/media_publish$/)) && req.method === 'POST') {
      if (containers[P.creation_id] !== 'FINISHED') return gerr(res, 9007, 400, 'not ready');
      const id = String(++seq); log.push({ platform: 'ig', step: 'publish', id, creation_id: P.creation_id });
      return send(res, 200, { id });
    }
    if ((m = rest.match(/^\/(\d+)\/(feed|photos|videos)$/)) && req.method === 'POST') {
      const text = P.message || P.caption || P.description;
      if (maybeFail(res, text, 'fb')) return;
      const id = `${m[1]}_${++seq}`; log.push({ platform: 'fb', step: m[2], id, text, hasFile: !!P.source });
      return send(res, 200, m[2] === 'feed' ? { id } : { id: String(seq), post_id: id });
    }
    if ((m = rest.match(/^\/([\w]+)$/))) {
      const id = m[1];
      if (q.fields?.startsWith('business_discovery')) {
        const un = q.fields.match(/username\(([^)]+)\)/)?.[1];
        if (un === 'noperm') return gerr(res, 10, 403, 'permission');
        return send(res, 200, { id, business_discovery: { id: '1784', media: { data: SOURCES.ig[un] || [] } } });
      }
      if (containers[id]) return send(res, 200, { id, status_code: containers[id] });
      if (q.fields === 'access_token') return send(res, 200, { id, access_token: 'EAApage' + 'z'.repeat(30) });
      if (q.fields === 'id,username') return send(res, 200, { id, username: 'me' });
      return send(res, 200, { id, permalink_url: `https://www.facebook.com/${id}`, permalink: `https://www.instagram.com/p/${id}/` });
    }
    return gerr(res, 100, 404, `no route ${rest}`);
  } catch (e) { return gerr(res, 1, 500, e.message); }
});
server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n'));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.close(() => process.exit(0)));
