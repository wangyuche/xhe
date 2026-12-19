#!/usr/bin/env node
// 社群設定。
//   node profile.mjs init <id>                       建目錄骨架(不建 account.json 內容、不啟用);persona.md 只有固定標題
//   node profile.mjs check <id>                      檢查結構與 schema;stdout JSON {ok, enabled, errors[], warnings[]};不合格結束碼 1
//   node profile.mjs enable <id> --user-text "<原話>" 啟用(只給主 agent,在使用者確認後)
//   node profile.mjs disable <id> --user-text "<原話>"
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, workspace, accountDir, checkId, out, fail, PERSONA_HEADINGS } from './_lib.mjs';
import { checkAccount } from './_account.mjs';

const [cmd, id, ...rest] = process.argv.slice(2);
if (!cmd || !id) fail('用法:node profile.mjs init|check|enable|disable <id> [--user-text "…"]', 2);
checkId(id);
const cfg = loadConfig();
const ws = workspace(cfg);
const dir = accountDir(ws, id);

function userText() {
  const i = rest.indexOf('--user-text');
  const t = i >= 0 ? rest[i + 1] : '';
  if (!t || !t.trim()) fail('--user-text 必填(使用者確認的原話)', 2);
  return t.trim();
}

if (cmd === 'init') {
  if (existsSync(dir)) fail(`帳號目錄已存在:${id}`, 2);
  for (const d of ['state', 'drafts', 'recordings']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'persona.md'), PERSONA_HEADINGS.map((h) => `## ${h}\n`).join('\n'));
  writeFileSync(join(dir, 'inbox.txt'), '');
  writeFileSync(join(dir, 'state', 'seen.json'), '{}\n');
  out({ ok: true, id, accountDir: dir, workspace: ws, created: ['persona.md(只有標題)', 'inbox.txt', 'state/', 'drafts/', 'recordings/'], next: '依使用者描述寫 account.json 與 persona.md 內容' });
} else if (cmd === 'check') {
  const r = checkAccount(ws, id);
  out({ id, accountDir: dir, workspace: ws, ...r });
  process.exit(r.ok ? 0 : 1);
} else if (cmd === 'enable') {
  const r = checkAccount(ws, id);
  if (!r.ok) { out({ id, ...r }); fail('檢查沒過,不能啟用', 1); }
  mkdirSync(join(ws, 'enabled'), { recursive: true });
  writeFileSync(join(ws, 'enabled', id), JSON.stringify({ enabledAt: new Date().toISOString(), user_text: userText() }) + '\n');
  out({ id, enabled: true });
} else if (cmd === 'disable') {
  userText();
  rmSync(join(ws, 'enabled', id), { force: true });
  out({ id, enabled: false });
} else fail(`不認得的子指令 ${cmd}`, 2);
