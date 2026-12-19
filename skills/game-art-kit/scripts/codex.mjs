// game-art-kit:Codex 呼叫共用(actions.mjs 角色動作、restyle.mjs 素材改風格出圖;short-video-kit codex-live.mjs 用 runCodexWorkspace)。純 Node。
// codex exec --skip-git-repo-check --ephemeral -s read-only -C <空暫存目錄> --json -o <回覆檔> - [-i <附圖>]
//   - 子程序環境只留白名單(ENV_KEEP:不含任何金鑰 / token);
//   - 任務前言由呼叫端提供(要不要附圖、附圖代表什麼都不同);附圖可選(沒附就不帶 -i);
//   - --json 事件白名單:item 只允許 agent_message、reasoning、todo_list、error 與 image_gen* 開頭的出圖工具,其他算違規;
//   - 圖從 $CODEX_HOME/generated_images/<thread id>/(預設 ~/.codex)抄出、核對雜湊,不論成敗都刪掉該 thread 目錄
//     (thread id 要是 UUID 樣式、realpath 在 generated_images 底下);
//   - 逾時殺整個程序群組;父程序被 SIGINT / SIGTERM / SIGHUP 中止時也殺程序群組、刪 thread 目錄、交給呼叫端收尾後結束。
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, readdirSync, statSync, copyFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, sep } from 'node:path';
import { tmpdir, homedir } from 'node:os';

export const ALLOWED_ITEMS = new Set(['agent_message', 'reasoning', 'todo_list', 'error']); // 不是工具的 item(規劃清單、錯誤訊息)
// 出圖工具本身(實測 codex 0.172 不會出現在事件裡;之後的版本若發出 image_generation 類 item 也算允許)
export const allowedItem = (t) => ALLOWED_ITEMS.has(t) || /^image_gen/.test(String(t));
// 違規事件只記類型與指令,不記指令輸出(輸出可能含金鑰);再遮蔽常見金鑰樣式
export const redactSecrets = (s) => String(s ?? '').replace(/(sk[-_][A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1…').replace(/((?:xi-)?api[-_]?key|token|secret|password|authorization)(["']?\s*[=:]\s*["']?)[^\s"',]+/gi, '$1$2<redacted>').replace(/\b[0-9a-f]{32,}\b/gi, '<hex>');
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const QUOTA_RE = /quota|usage limit|rate limit|limit reached|credits/i;

// ---------- 路徑遮蔽(manifest 不留本機絕對路徑)----------
export function scrubPaths(s, codexHome) {
  let out = String(s ?? '');
  if (codexHome) out = out.split(join(codexHome, 'generated_images')).join('<codex>');
  const home = homedir(); if (home && home.length > 1) out = out.split(home).join('~');
  return out.replace(/(^|[\s"'=(:])\/(Users|home)\/[^/\s"']+/g, '$1~');
}

// ---------- 環境 / 登入 ----------
export const codexExe = () => process.env.CODEX_EXE || 'codex';
export const codexHomeDir = () => process.env.CODEX_HOME || join(homedir(), '.codex');
// codex 子程序只拿白名單內的環境變數(Codex 的 shell 工具關不掉:不讓它從環境讀到任何金鑰 / token);FAKE_CODEX_* 只給離線測試的假 codex
export const ENV_KEEP = /^(PATH|HOME|USER|LOGNAME|SHELL|TERM|TMPDIR|LANG|LC_[A-Z]+|TZ|CODEX_HOME|FAKE_CODEX_[A-Z]+|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy|ALL_PROXY|all_proxy|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS)$/; // 含 proxy / CA(公司網路),不含任何金鑰
export function cleanEnv() { return Object.fromEntries(Object.entries(process.env).filter(([k]) => ENV_KEEP.test(k))); }

export class CodexMissing extends Error { constructor(m) { super(m); this.code = 2; } }
// 'chatgpt' | 'apikey' | 'none' | 'unknown';找不到 codex 丟 CodexMissing(結束碼 2)
export function loginMode() {
  const r = spawnSync(codexExe(), ['login', 'status'], { encoding: 'utf8', env: cleanEnv() });
  if (r.error) throw new CodexMissing(`找不到 codex(${r.error.code}):安裝 Codex CLI 並用 ChatGPT 帳號登入(codex login)`);
  const out = `${r.stdout}\n${r.stderr}`;
  return /Logged in using ChatGPT/i.test(out) ? 'chatgpt' : /api key/i.test(out) ? 'apikey' : /not logged in/i.test(out) ? 'none' : 'unknown';
}
export const NOT_CHATGPT = (mode) => `codex 不是用 ChatGPT 登入(${mode}):為了只用 ChatGPT 方案額度、不走 API 計費,請改用 ChatGPT 帳號登入(codex login)`;

// ---------- 執行 ----------
// input = 任務前言 + 提示詞(整段寫進 stdin);ref = 附圖路徑或 null(不帶 -i)
// 出圖模式:唯讀沙箱、空暫存工作目錄(這裡的參數不要放寬)
export function runCodex(input, ref, timeoutSec, onAbort) {
  const work = mkdtempSync(join(tmpdir(), 'gak-codex-')), last = join(work, 'last.txt'), cwd = join(work, 'cwd'); mkdirSync(cwd);
  const argv = ['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-C', cwd, '--json', '-o', last, '-', ...(ref ? ['-i', ref] : [])];
  return spawnCodex({ argv, input, timeoutSec, onAbort, work, last });
}

// 工作目錄模式(short-video-kit 的 Codex 實況):Codex 只能寫 cwd(呼叫端建立的專用目錄),網路關、web search 關、
// 不載入使用者的 config.toml(MCP 伺服器、模型設定)與 execpolicy rules;/tmp 與 $TMPDIR 也排除在可寫範圍外。
// 沙箱是第一道;呼叫端仍要用 onEvent 逐筆檢查指令(網路、工作目錄外的路徑),回傳 'stop' 就立刻殺整個程序群組。
export const WORKSPACE_ARGS = ['--ignore-user-config', '--ignore-rules', '-s', 'workspace-write',
  '-c', 'sandbox_workspace_write.network_access=false', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
  '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-c', 'web_search="disabled"'];
export function runCodexWorkspace({ input, cwd, timeoutSec, onAbort, onEvent }) {
  const work = mkdtempSync(join(tmpdir(), 'gak-codex-')), last = join(work, 'last.txt');
  const argv = ['exec', '--skip-git-repo-check', '--ephemeral', ...WORKSPACE_ARGS, '-C', cwd, '--json', '-o', last, '-'];
  return spawnCodex({ argv, input, timeoutSec, onAbort, onEvent, work, last });
}

// 共用:環境白名單、逾時 / 中止殺程序群組;onEvent(事件物件)逐行回呼,回傳 'stop' → 殺程序群組(stopped:true)
function spawnCodex({ argv, input, timeoutSec, onAbort, onEvent, work, last }) {
  return new Promise((done) => {
    const p = spawn(codexExe(), argv, { env: cleanEnv(), detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false, stopped = false, buf = '';
    // 父程序被中止(例如 Bash 逾時)時連 codex 整個程序群組一起結束,不讓它在背景繼續花額度
    const killGroup = () => { try { process.kill(-p.pid, 'SIGTERM'); } catch { /* */ } };
    // 中止時:殺程序群組 → 用已收到的事件找 thread id,交給呼叫端刪 thread 目錄、刪佔位檔、補一筆 manifest → 才結束
    const onSig = (sig) => { killGroup(); try { onAbort?.(parseEvents(out).thread); } catch { /* */ } rmSync(work, { recursive: true, force: true }); process.exit(sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143); };
    const unhook = () => { process.removeListener('SIGTERM', onSig); process.removeListener('SIGINT', onSig); process.removeListener('SIGHUP', onSig); };
    process.once('SIGTERM', onSig); process.once('SIGINT', onSig); process.once('SIGHUP', onSig);
    let killer = null;
    const hardKill = () => { if (killer) return; clearTimeout(timer); killGroup(); killer = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* */ } }, 5000); killer.unref(); };
    p.stdout.setEncoding('utf8'); // 中文字跨 chunk 不會被切壞
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      out += d;
      if (!onEvent || stopped) return;
      buf += d; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        if (!l.trim().startsWith('{')) continue;
        let e; try { e = JSON.parse(l); } catch { continue; }
        // 檢查本身丟例外也當違規停止(否則 node 結束、Codex 程序群組會留在背景繼續跑)
        let v; try { v = onEvent(e); } catch { v = 'stop'; }
        if (v === 'stop') { stopped = true; hardKill(); break; }
      }
    });
    p.stderr.on('data', d => err += d);
    const timer = setTimeout(() => { timedOut = true; hardKill(); }, timeoutSec * 1000);
    p.on('error', (e) => { clearTimeout(timer); unhook(); rmSync(work, { recursive: true, force: true }); done({ spawnError: e }); });
    p.on('close', (code) => {
      // 最後一行沒有換行時也要過白名單
      if (onEvent && !stopped && buf.trim().startsWith('{')) { let e = null; try { e = JSON.parse(buf); } catch { /* 不是完整 JSON */ } if (e) { let v; try { v = onEvent(e); } catch { v = 'stop'; } if (v === 'stop') stopped = true; } }
      clearTimeout(timer); if (killer) clearTimeout(killer);
      unhook();
      const reply = existsSync(last) ? readFileSync(last, 'utf8').trim() : '';
      rmSync(work, { recursive: true, force: true });
      done({ code, out, err, reply, timedOut, stopped });
    });
    p.stdin.on('error', () => { /* codex 提早結束(EPIPE):照 close 的結束碼處理,不讓整支程式掛掉 */ });
    p.stdin.end(input);
  });
}

export function parseEvents(out) {
  const ev = out.replace(/^﻿/, '').split('\n').filter(l => l.trim().startsWith('{')).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const thread = ev.find(e => e.type === 'thread.started')?.thread_id ?? null;
  const usage = ev.find(e => e.type === 'turn.completed')?.usage ?? null;
  const violations = ev.filter(e => e.item && !allowedItem(e.item.type)).map(e => ({ type: e.item.type, detail: redactSecrets(String(e.item.command ?? e.item.query ?? e.item.tool ?? e.item.server ?? e.item.path ?? (Array.isArray(e.item.changes) ? e.item.changes.map(c => c.path).join(', ') : '')).slice(0, 200)) }));
  const errors = [...new Set(ev.filter(e => e.type === 'error' || e.type === 'turn.failed').map(e => redactSecrets(e.message ?? e.error?.message ?? JSON.stringify(e).slice(0, 300))))];
  return { thread, usage, violations, errors };
}

export function threadDir(codexHome, thread) {
  if (!thread || !UUID.test(thread)) return null;
  const root = join(codexHome, 'generated_images'), dir = join(root, thread);
  if (!existsSync(dir)) return null;
  try { const r = realpathSync(dir), rr = realpathSync(root); return r.startsWith(rr + sep) ? r : null; } catch { return null; }
}
export const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

// 出一張圖抄到 dst(呼叫端先用佔位檔佔好檔名)。不論成敗都刪 thread 目錄。
// onAbort(thread, cleaned):被中止時(thread 目錄已刪)呼叫,讓呼叫端刪佔位檔、補 manifest。
// 回傳 {spawnError} 或 {code(0 / 3 沒出圖 / 4 逾時 / 7 違規), status, thread, usage, violations, errors, reply, cleaned, orphans, images, sha256, quota, codexHome}
export async function codexImage({ task, text, ref = null, timeout, dst, onAbort }) {
  const codexHome = codexHomeDir();
  const genRoot = join(codexHome, 'generated_images');
  const before = new Set(existsSync(genRoot) ? readdirSync(genRoot) : []);
  const r = await runCodex(task + text, ref, timeout, (thread) => {
    const d = threadDir(codexHome, thread); if (d) rmSync(d, { recursive: true, force: true });
    onAbort?.(thread, !!d);
  });
  if (r.spawnError) return { spawnError: r.spawnError, codexHome };
  const ev = parseEvents(r.out);
  // 事件裡沒有合法 thread id:不猜(平行的另一個 gen 可能剛好新增目錄),當成沒出圖,回報新增的目錄讓人檢查
  const orphans = !ev.thread && existsSync(genRoot) ? readdirSync(genRoot).filter(x => !before.has(x)) : [];
  const dir = threadDir(codexHome, ev.thread);
  let made = [];
  try { made = dir ? readdirSync(dir).filter(f => f.endsWith('.png')).map(f => join(dir, f)).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs) : []; } catch { made = []; }
  let status, code = 0, cleaned = false, images, sha256;
  try {
    if (ev.violations.length) { status = '不符合(Codex 用了白名單以外的工具)'; code = 7; } // 違規優先於逾時:一定要停
    else if (r.timedOut) { status = '逾時'; code = 4; }
    else if (!made.length) { status = '沒出圖'; code = 3; }
    else {
      try {
        const src = made[made.length - 1];
        copyFileSync(src, dst);
        if (sha(src) !== sha(dst)) { status = '抄出的圖雜湊不符(磁碟滿?)'; code = 3; ev.errors.push(status); }
        else { status = 'ok'; images = made.length; sha256 = sha(dst).slice(0, 16); }
      } catch (e) { status = `抄圖失敗:${e.code ?? e.message}`; code = 3; ev.errors.push(status); }
    }
  } finally {
    // 不論成敗,只要 thread id 合法就刪掉 Codex 留下的圖(不留副本)
    if (dir) { rmSync(dir, { recursive: true, force: true }); cleaned = true; }
  }
  return {
    code, status, thread: ev.thread, usage: ev.usage, cleaned, orphans, images, sha256, codexHome,
    violations: ev.violations.map(v => ({ type: v.type, detail: scrubPaths(v.detail, codexHome) })),
    errors: ev.errors.map(e => scrubPaths(e, codexHome).slice(0, 300)),
    reply: redactSecrets(scrubPaths(r.reply, codexHome)).slice(0, 500),
    quota: code === 3 && ev.errors.some(e => QUOTA_RE.test(e)),
  };
}
