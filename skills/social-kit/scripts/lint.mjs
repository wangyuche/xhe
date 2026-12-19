#!/usr/bin/env node
// 草稿檢查。
//   node lint.mjs <草稿目錄>            檢查一則,寫 <草稿>/lint.json,stdout JSON
//   node lint.mjs <id> <YYYYMMDD>        檢查該帳號當天全部草稿
// 結束碼:全部 pass / pending → 0;有 fail → 1;參數錯 → 2。pending = 等影片,不可核准。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, workspace, accountDir, parseDraftDir, checkId, checkDate, writeJSON, out, fail } from './_lib.mjs';
import { lintDraft } from './_lint.mjs';
import { draftNumbers } from './_draft.mjs';

const args = process.argv.slice(2);
if (!args.length) fail('用法:node lint.mjs <草稿目錄> | <id> <YYYYMMDD>', 2);
const ws = workspace(loadConfig());
let targets = [];
if (args.length === 1) {
  const d = parseDraftDir(args[0], ws);
  targets = [d];
} else {
  const id = checkId(args[0]), date = checkDate(args[1]);
  const ad = accountDir(ws, id);
  if (!existsSync(ad)) fail(`帳號不存在:${id}`, 2);
  targets = draftNumbers(ad, date).map((n) => ({ id, date, n, accountDir: ad, dir: join(ad, 'drafts', date, String(n)) }));
}
const results = [];
for (const t of targets) {
  const r = lintDraft(t.dir, { accountDir: t.accountDir, date: t.date });
  writeJSON(join(t.dir, 'lint.json'), { ...r, checkedAt: new Date().toISOString() });
  results.push({ draft: `${t.id}/${t.date}/${t.n}`, ...r });
}
out({ results, summary: { pass: results.filter((r) => r.status === 'pass').length, pending: results.filter((r) => r.status === 'pending').length, fail: results.filter((r) => r.status === 'fail').length } });
process.exit(results.some((r) => r.status === 'fail') ? 1 : 0);
