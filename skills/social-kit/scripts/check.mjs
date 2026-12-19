#!/usr/bin/env node
// 環境與帳號檢查(只讀 API;GCS 測試物件立刻刪)。
//   node check.mjs <id>       單一帳號:設定、帳號結構、token 存在 / 到期 / 權限、GCS 來回、ComfyUI、Chrome、ffprobe
//   node check.mjs all        所有帳號的彙總表(不讀帳號內容細節)
//   node check.mjs gcs-ls     列出 bucket 中 social-kit/ 的殘留物件
// 輸出 JSON;每項 {item, status: ok|warn|fail|unknown, detail}
import { existsSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { loadConfig, workspace, checkId, readJSON, listDirs, out, tokenGet, secretGet, graph, redact, ID_RE, testMode } from './_lib.mjs';
import { checkAccount } from './_account.mjs';
import { PLATFORM_MODULES } from '../platforms/index.mjs';
import { Storage } from './_storage.mjs';

const arg = process.argv[2];
if (!arg) { process.stderr.write('用法:node check.mjs <id>|all|gcs-ls\n'); process.exit(2); }
const cfg = loadConfig({ required: false });
const rows = [];
const add = (item, status, detail = '') => rows.push({ item, status, detail: redact(detail) });

if (cfg._missing) { add('設定檔', 'fail', '~/.config/social-kit/config 不存在(見 SKILL.md「初次設定」)'); out({ rows }); process.exit(1); }
const ws = workspace(cfg);

async function tokenRow(id, p) {
  const t = tokenGet(id, p);
  if (!t?.token) { add(`${id} ${p} token`, 'fail', `鑰匙圈沒有(使用者執行 node <kit>/scripts/tokens.mjs add ${id} ${p})`); return; }
  const days = t.expires_at ? (t.expires_at * 1000 - Date.now()) / 864e5 : Infinity;
  if (days < 0) add(`${id} ${p} token`, 'fail', '已過期');
  else if (days < 7) add(`${id} ${p} token`, 'warn', `${days.toFixed(1)} 天後到期`);
  else add(`${id} ${p} token`, 'ok', t.expires_at ? `${days.toFixed(0)} 天後到期` : '不會到期');
  const mod = PLATFORM_MODULES[p];
  const scopes = t.scopes || [];
  if (!scopes.length) { add(`${id} ${p} 權限`, 'unknown', '沒有權限清單(Threads token 無法查;以實際呼叫為準)'); return; }
  const missPub = mod.publishScopes.filter((s) => !scopes.includes(s));
  const missRead = mod.readScopes.filter((s) => !scopes.includes(s));
  add(`${id} ${p} 發文權限`, missPub.length ? 'fail' : 'ok', missPub.length ? `缺 ${missPub.join('、')}` : mod.publishScopes.join('、'));
  add(`${id} ${p} 讀來源權限`, missRead.length ? 'warn' : 'ok', missRead.length ? `缺 ${missRead.join('、')}${mod.readFeature ? `;另需 ${mod.readFeature}` : ''}(這個平台的來源會是「無法判定」)` : '有');
}

async function checkOne(id) {
  const r = checkAccount(ws, id);
  add(`${id} 設定`, r.ok ? (r.warnings.length ? 'warn' : 'ok') : 'fail', [...r.errors, ...r.warnings].join(';'));
  add(`${id} 啟用`, r.enabled ? 'ok' : 'warn', r.enabled ? '已啟用' : '未啟用(使用者確認後主 agent 執行 profile.mjs enable)');
  if (!existsSync(join(ws, 'accounts', id, 'account.json'))) return;
  const a = readJSON(join(ws, 'accounts', id, 'account.json'));
  for (const p of Object.keys(a.platforms || {})) if (PLATFORM_MODULES[p]) await tokenRow(id, p);
}

function tools() {
  const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  add('Chrome(文字卡)', existsSync(chrome) ? 'ok' : 'fail', existsSync(chrome) ? '' : '找不到 Google Chrome');
  add('ffprobe(影片檢查)', spawnSync('ffprobe', ['-version']).status === 0 ? 'ok' : 'fail');
  add('sips(轉 JPEG)', spawnSync('sips', ['--help']).status === 0 ? 'ok' : 'fail');
  if (!testMode()) add('gcloud(GCS)', spawnSync('gcloud', ['--version']).status === 0 ? 'ok' : 'fail');
  add('meta-app-secret', secretGet('meta-app-secret') ? 'ok' : 'warn', '換長效 token 用;沒有時 tokens.mjs add 無法換長效');
  add('threads-app-secret', secretGet('threads-app-secret') ? 'ok' : 'warn', 'Threads 換長效 / 續期用');
}

function gcs() {
  const st = new Storage(cfg);
  const tmp = mkdtempSync(join(tmpdir(), 'sk-check-'));
  try {
    const f = join(tmp, 'check.txt'); writeFileSync(f, 'social-kit check\n');
    const u = st.upload(f);
    st.remove(u.object);
    add('GCS 上傳 / 簽名 / 刪除', 'ok', '來回成功');
    add('GCS lifecycle(1 天刪除)', st.lifecycleOk() ? 'ok' : 'fail', '要有 social-kit/ 前綴 age ≤ 1 的 Delete 規則(第二道防線)');
  } catch (e) { add('GCS', 'fail', e.message); } finally { st.close(); rmSync(tmp, { recursive: true, force: true }); }
}

if (arg === 'gcs-ls') {
  const st = new Storage(cfg);
  // 不在 try 裡 process.exit(finally 才會刪掉 gcloud 暫存設定)
  let code = 1;
  try { const l = st.list(); out({ leftover: l.length, objects: l }); code = l.length ? 1 : 0; } catch (e) { out({ error: redact(e.message) }); } finally { st.close(); }
  process.exit(code);
} else if (arg === 'all') {
  const ids = listDirs(join(ws, 'accounts')).filter((x) => ID_RE.test(x)).sort();
  if (!ids.length) add('帳號', 'warn', '還沒有任何社群');
  for (const id of ids) {
    const r = checkAccount(ws, id);
    add(id, r.ok ? 'ok' : 'fail', `${r.enabled ? '已啟用' : '未啟用'};錯誤 ${r.errors.length}、提醒 ${r.warnings.length}`);
  }
  tools(); gcs();
} else {
  checkId(arg);
  await checkOne(arg);
  tools(); gcs();
}
out({ rows, summary: { ok: rows.filter((r) => r.status === 'ok').length, warn: rows.filter((r) => r.status === 'warn').length, fail: rows.filter((r) => r.status === 'fail').length, unknown: rows.filter((r) => r.status === 'unknown').length } });
process.exit(rows.some((r) => r.status === 'fail') ? 1 : 0);
