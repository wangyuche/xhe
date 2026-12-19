#!/usr/bin/env node
// 寫核准檔(只給主 agent,在使用者說「核准 xx 的 1、3」之後;social-editor 的 hook 會擋)。
//   node approve.mjs <YYYYMMDD> --items <帳號>:<n>[,<帳號>:<n>…] --user-text "<使用者原話>"
// 先做 review.mjs --check 的同樣核對;hash 從目前的總覽頁抄(不自己重算),每則記下使用者看的頁面版本 reviewGeneratedAt。
// 同一天多次核准會合併(同一則以最後一次為準)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, workspace, checkDate, readJSON, writeJSON, out, fail } from './_lib.mjs';
import { draftHash } from './_draft.mjs';
import { pageDataOf } from './_review.mjs';

const args = process.argv.slice(2);
const date = checkDate(args[0]);
const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const itemsArg = get('--items'), userText = (get('--user-text') || '').trim();
if (!itemsArg) fail('--items 必填,例如 game-cat:1,game-cat:3', 2);
if (!userText) fail('--user-text 必填(使用者核准的原話)', 2);
const ws = workspace(loadConfig());
const page = join(ws, 'review', `${date}.html`);
if (!existsSync(page)) fail(`沒有 ${date} 的總覽頁`, 2);
const data = pageDataOf(readFileSync(page, 'utf8'));
const wanted = itemsArg.split(',').map((s) => s.trim()).filter(Boolean);
const approved = [], problems = [];
for (const w of wanted) {
  const it = data.items.find((x) => x.draft === w);
  if (!it) { problems.push(`${w}:總覽頁上沒有這則`); continue; }
  if (it.status !== 'pass') { problems.push(`${w}:狀態是 ${it.status},不可核准`); continue; }
  const dir = join(ws, 'accounts', it.account, 'drafts', date, String(it.n));
  let h; try { h = draftHash(dir); } catch (e) { problems.push(`${w}:${e.message}`); continue; }
  if (h !== it.sha256) { problems.push(`${w}:草稿在總覽頁產生後被改過,要重建總覽頁請使用者重看`); continue; }
  approved.push({ account: it.account, draft: `${date}/${it.n}`, sha256: it.sha256, reviewGeneratedAt: data.generatedAt });
}
if (problems.length) { out({ date, approved: [], problems }); fail('有項目不能核准,整批都沒寫入', 1); }
const ap = join(ws, 'approvals', `${date}.json`);
const cur = readJSON(ap, { items: [], log: [] });
const key = (x) => `${x.account}/${x.draft}`;
const merged = new Map(cur.items.map((x) => [key(x), x]));
for (const a of approved) merged.set(key(a), { ...a, user_text: userText, approvedAt: new Date().toISOString() });
writeJSON(ap, { items: [...merged.values()], log: [...(cur.log || []), { at: new Date().toISOString(), user_text: userText, items: wanted }] });
out({ date, approved: approved.map((a) => `${a.account}:${a.draft.split('/')[1]}`), file: `approvals/${date}.json`, next: '派 social-editor 發布模式(每個帳號一次)' });
