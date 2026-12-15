#!/usr/bin/env node
// 把 xhe 的全域 hook 寫進 <CLAUDE_HOME>/settings.json(只補缺少的,不改、不刪其他設定)。由 scripts/link-all.sh 呼叫。
// 用法:node settings.mjs <CLAUDE_HOME> [--check]
//   --check  只檢查;缺少時印「缺少」並結束碼 1
// 已有任何 command 含「zh-reply.mjs <mode>」的同事件 hook 就算已設定(使用者自己改過路徑或逾時也不覆寫)。
// settings.json 不是合法 JSON → 不動,結束碼 1(請使用者自己修)。
import { readFileSync, writeFileSync, renameSync, existsSync, statSync, chmodSync, realpathSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

const [dest, flag] = process.argv.slice(2);
if (!dest || (flag && flag !== '--check')) { console.error('用法:node settings.mjs <CLAUDE_HOME> [--check]'); process.exit(2); }
const link = join(dest, 'settings.json');
let isLink = false; try { isLink = lstatSync(link).isSymbolicLink(); } catch { /* 不存在 */ }
if (isLink && !existsSync(link)) { console.error(`settings.json 是斷掉的連結,不動:${link}`); process.exit(1); }
const file = isLink ? realpathSync(link) : link;   // settings.json 是連結時改寫它指到的檔,不把連結換成實體檔
const script = join(dest, 'hooks', 'zh-reply.mjs');
// node 寫絕對路徑(執行 link-all.sh 的那個 node):從 GUI 開的桌面 app 常沒有 nvm / Homebrew 的 PATH,裸的 node 會找不到。
// 換了 node 版本、舊路徑失效時,刪掉 settings.json 裡這三個 hook 再跑一次 link-all.sh。
const cmd = (mode) => `"${process.execPath}" "${script}" ${mode}`;
const WANT = [
  { event: 'PostToolUse', mode: 'post', entry: { matcher: '*', hooks: [{ type: 'command', command: cmd('post'), timeout: 10 }] } },
  { event: 'Stop', mode: 'stop', entry: { hooks: [{ type: 'command', command: cmd('stop'), timeout: 10 }] } },
  { event: 'SessionStart', mode: 'compact', entry: { matcher: 'compact', hooks: [{ type: 'command', command: cmd('compact'), timeout: 10 }] } },
];

let s = {};
if (existsSync(file)) {
  try { s = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`settings.json 不是合法 JSON,不動:${file}(${e.message})`); process.exit(1); }
  if (!s || typeof s !== 'object' || Array.isArray(s)) { console.error(`settings.json 最外層不是物件,不動:${file}`); process.exit(1); }
}
const has = (event, mode) => (s.hooks?.[event] ?? []).some(g => (g?.hooks ?? []).some(h => typeof h?.command === 'string' && new RegExp(`zh-reply\\.mjs"?\\s+${mode}\\b`).test(h.command)));
const missing = WANT.filter(w => !has(w.event, w.mode));
if (!missing.length) { console.log('hook:已設定 3'); process.exit(0); }
if (flag === '--check') { for (const w of missing) console.log(`缺少:${file} 的 hooks.${w.event}(zh-reply.mjs ${w.mode})`); process.exit(1); }
if (s.hooks !== undefined && (typeof s.hooks !== 'object' || Array.isArray(s.hooks))) { console.error(`settings.json 的 hooks 不是物件,不動:${file}`); process.exit(1); }
s.hooks ??= {};
for (const w of missing) {
  if (s.hooks[w.event] !== undefined && !Array.isArray(s.hooks[w.event])) { console.error(`settings.json 的 hooks.${w.event} 不是陣列,不動:${file}`); process.exit(1); }
  (s.hooks[w.event] ??= []).push(w.entry);
}
const tmp = `${file}.xhe-tmp`;
writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
if (existsSync(file)) chmodSync(tmp, statSync(file).mode & 0o777);   // 保留原本的權限
renameSync(tmp, file);
for (const w of missing) console.log(`已加入 hook:hooks.${w.event}(zh-reply.mjs ${w.mode})`);
