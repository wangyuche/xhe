#!/usr/bin/env node
// 當天所有帳號的草稿總覽頁(單一自足 HTML,無外部資源、無 JavaScript)。
//   node review.mjs <YYYYMMDD>            重建 review/<date>.html,另存歷史版 review/<date>-<generatedAt>.html;產生後自動 scrub
//   node review.mjs --check <YYYYMMDD>     重算目前頁面上每則草稿的 hash 與內容摘要,和頁面一致才結束碼 0(主 agent 核准前必跑)
// 頁面內嵌 <script type="application/json" id="sk-data">{generatedAt, items:[{account, draft, n, platform, sha256, digest, status}]}</script>
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadConfig, workspace, checkDate, listDirs, sha256, out, fail, scanText, imageSize, videoInfo, ID_RE } from './_lib.mjs';
import { draftHash, draftNumbers, loadPost, mediaAbs } from './_draft.mjs';
import { lintDraft } from './_lint.mjs';
import { pageDataOf } from './_review.mjs';

const args = process.argv.slice(2);
const check = args[0] === '--check';
const date = checkDate(check ? args[1] : args[0]);
const cfg = loadConfig();
const ws = workspace(cfg);
const reviewDir = join(ws, 'review');

const digestOf = (post) => sha256(JSON.stringify({ platform: post.platform, kind: post.kind, text: post.text, media: post.media, link: post.link ?? null, source: post.source ?? null }));

function collect() {
  const items = [];
  for (const id of listDirs(join(ws, 'accounts')).filter((x) => ID_RE.test(x)).sort()) {
    const ad = join(ws, 'accounts', id);
    for (const n of draftNumbers(ad, date)) {
      const dir = join(ad, 'drafts', date, String(n));
      let post, hash, lint;
      try { post = loadPost(dir); hash = draftHash(dir); lint = lintDraft(dir, { accountDir: ad, date }); } catch (e) { items.push({ account: id, n, dir, error: e.message }); continue; }
      const published = existsSync(join(dir, 'published.json')) ? JSON.parse(readFileSync(join(dir, 'published.json'), 'utf8')) : null;
      items.push({ account: id, n, dir, post, hash, lint, published, enabled: existsSync(join(ws, 'enabled', id)) });
    }
  }
  return items;
}

function thumb(dir, m) {
  const abs = mediaAbs(dir, m);
  if (m.type === 'image') {
    const tmp = mkdtempSync(join(tmpdir(), 'sk-thumb-'));
    try {
      const t = join(tmp, 't.jpg');
      const r = spawnSync('sips', ['-Z', '360', '-s', 'format', 'jpeg', abs, '--out', t]);
      const sz = imageSize(abs);
      if (r.status === 0 && existsSync(t)) return `<img alt="" src="data:image/jpeg;base64,${readFileSync(t).toString('base64')}"><small>${sz?.width}×${sz?.height}</small>`;
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    return `<small>${esc(m.path)}(縮圖失敗)</small>`;
  }
  const v = videoInfo(abs);
  return `<small>影片 ${esc(m.path)}:${v ? `${v.width}×${v.height}、${v.duration.toFixed(1)} 秒` : '讀不到'}</small>`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

if (check) {
  const p = join(reviewDir, `${date}.html`);
  if (!existsSync(p)) fail(`沒有 ${date} 的總覽頁`, 2);
  const data = pageDataOf(readFileSync(p, 'utf8'));
  const diffs = [];
  for (const it of data.items) {
    const dir = join(ws, 'accounts', it.account, 'drafts', date, String(it.n));
    try {
      const h = draftHash(dir), dg = digestOf(loadPost(dir));
      if (h !== it.sha256 || dg !== it.digest) diffs.push({ draft: it.draft, reason: '內容在總覽頁產生後被改過' });
    } catch (e) { diffs.push({ draft: it.draft, reason: e.message }); }
  }
  out({ date, generatedAt: data.generatedAt, items: data.items.length, approvable: data.items.filter((i) => i.status === 'pass').map((i) => i.draft), diffs });
  if (diffs.length) fail('總覽頁和草稿不一致:先重跑 review.mjs,請使用者重新看過再核准', 1);
  process.exit(0);
}

const items = collect();
const generatedAt = new Date().toISOString().replace(/[:.]/g, '-');
const data = { date, generatedAt, items: items.filter((i) => !i.error).map((i) => ({
  account: i.account, n: i.n, draft: `${i.account}:${i.n}`, platform: i.post.platform, sha256: i.hash, digest: digestOf(i.post),
  status: i.published ? 'published' : !i.enabled ? 'disabled' : i.lint.status })) };
const rows = items.map((i) => {
  if (i.error) return `<section class="bad"><h3>${esc(i.account)} #${i.n}</h3><p>讀取失敗:${esc(String(i.error).split(ws).join('<ws>'))}</p></section>`;
  const st = i.published ? '已發布' : !i.enabled ? '帳號未啟用' : { pass: '可核准', pending: '等影片(不可核准)', fail: '檢查未過(不可核准)' }[i.lint.status];
  const cls = i.published ? 'done' : i.lint.status === 'pass' && i.enabled ? 'ok' : 'bad';
  const media = (i.post.media || []).map((m) => { try { return thumb(i.dir, m); } catch (e) { return `<small>${esc(e.message)}</small>`; } }).join('');
  const lnk = i.post.link ? `<p class="src">連結預覽:${esc(i.post.link)}</p>` : '';
  const src = i.post.source ? `<p class="src">來源:${esc(i.post.source.author)}(${esc(i.post.source.platform)})${esc(i.post.source.permalink)}</p>` : '';
  const errs = [...i.lint.errors.map((e) => `<li>✗ ${esc(e)}</li>`), ...i.lint.warnings.map((w) => `<li>△ ${esc(w)}</li>`)].join('');
  return `<section class="${cls}" id="${esc(i.account)}-${i.n}"><h3>${esc(i.account)} #${i.n} · ${esc(i.post.platform)} · ${i.post.kind === 'reshare' ? '轉分享' : '原創'} · <span>${st}</span></h3>
<div class="row"><pre>${esc(i.post.text)}</pre><div class="media">${media}</div></div>${lnk}${src}${errs ? `<ul>${errs}</ul>` : ''}
<p class="hash">核准用:${esc(i.account)}:${i.n} sha256 ${i.hash}</p></section>`;
}).join('\n');
const html = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>草稿總覽 ${date}</title>
<style>:root{color-scheme:light dark}body{font:15px/1.6 -apple-system,"PingFang TC",sans-serif;margin:24px;max-width:1100px}
section{border:1px solid #8886;border-radius:8px;padding:12px 16px;margin:12px 0}section.ok{border-left:6px solid #2a9d5c}section.bad{border-left:6px solid #c0392b}section.done{opacity:.6}
.row{display:flex;gap:16px;flex-wrap:wrap}pre{white-space:pre-wrap;flex:1 1 420px;margin:0;font:inherit}.media img{max-width:240px;display:block;border-radius:4px}
.hash{font:12px ui-monospace,monospace;opacity:.75;word-break:break-all}.src{font-size:13px}small{display:block;opacity:.7}</style>
<h1>草稿總覽 ${date}</h1><p>產生時間 ${generatedAt}。核准請說「核准 &lt;帳號&gt; 的 1、3」;只有標「可核准」的能發。</p>
${rows || '<p>今天沒有草稿。</p>'}
<script type="application/json" id="sk-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script></html>\n`;
const hits = scanText(html.replace(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, ''));
if (hits.length) fail(`總覽頁含敏感內容,未寫出:${hits.map((h) => `${h.kind}@${h.line}`).join(', ')}`, 1);
mkdirSync(reviewDir, { recursive: true });
writeFileSync(join(reviewDir, `${date}-${generatedAt}.html`), html);
writeFileSync(join(reviewDir, `${date}.html`), html);
out({ date, generatedAt, page: `review/${date}.html`, items: data.items.length, approvable: data.items.filter((i) => i.status === 'pass').map((i) => i.draft) });
