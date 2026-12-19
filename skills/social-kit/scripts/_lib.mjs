// social-kit 共用函式庫(不是入口,不要單獨執行)。
// 設定:~/.config/social-kit/config(shell KEY=value,權限 600);測試時可用 SK_CONFIG 指到別的檔。
// 秘密:macOS 鑰匙圈 service social-kit;測試模式(SK_GRAPH_BASE 指向 127.0.0.1)可用 SK_FAKE_KEYCHAIN=<目錄>。
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync, readdirSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PLATFORMS = ['fb', 'ig', 'threads'];
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const DATE_RE = /^\d{8}$/;

export function fail(msg, code = 1) {
  process.stderr.write(`錯誤:${msg}\n`);
  process.exit(code);
}

export function out(obj) { process.stdout.write(JSON.stringify(obj, null, 1) + '\n'); }

// ---------- 測試模式 ----------
export function testMode() {
  const b = process.env.SK_GRAPH_BASE;
  if (!b) return false;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(b)) fail('SK_GRAPH_BASE 只允許 http://127.0.0.1:<埠>(測試用)', 2);
  return true;
}

// ---------- 設定 ----------
export function configPath() {
  if (process.env.SK_CONFIG) {
    if (!testMode()) fail('SK_CONFIG 只能在測試模式使用', 2);
    return process.env.SK_CONFIG;
  }
  return join(homedir(), '.config', 'social-kit', 'config');
}

export function loadConfig({ required = true } = {}) {
  const p = configPath();
  const cfg = { SK_WORKSPACE: join(homedir(), 'Social'), SK_GRAPH_VERSION: 'v25.0' };
  if (!existsSync(p)) {
    if (required) fail(`找不到設定檔 ${p}(使用者建立,權限 600;見 social-kit SKILL.md)`, 3);
    return { ...cfg, _missing: true };
  }
  const mode = statSync(p).mode & 0o777;
  if (mode & 0o077) fail(`設定檔權限要 600(目前 ${mode.toString(8)})`, 3);
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (v.startsWith('~/')) v = join(homedir(), v.slice(2));
    cfg[m[1]] = v;
  }
  return cfg;
}

export function workspace(cfg = loadConfig()) { return resolve(cfg.SK_WORKSPACE); }

// ---------- 路徑 ----------
export function checkId(id) { if (!ID_RE.test(id || '')) fail(`帳號 id 不合法:${id}(小寫英數與連字號,最長 40)`, 2); return id; }
export function checkDate(d) { if (!DATE_RE.test(d || '')) fail(`日期格式要 YYYYMMDD:${d}`, 2); return d; }
export function today() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}
export function accountDir(ws, id) { return join(ws, 'accounts', checkId(id)); }

/** 判斷 child 是否在 parent 底下(都先 realpath;不存在的部分用上層 realpath 拼回)。 */
export function realish(p) {
  let cur = resolve(p); const rest = [];
  while (!existsSync(cur)) { rest.unshift(cur.split(sep).pop()); const up = dirname(cur); if (up === cur) break; cur = up; }
  return join(realpathSync(cur), ...rest);
}
export function inside(child, parent) {
  const r = relative(realish(parent), realish(child));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

/** 從草稿目錄反推 {ws, id, date, n, accountDir} */
export function parseDraftDir(draftDir, ws) {
  const r = relative(realish(join(ws, 'accounts')), realish(draftDir)).split(sep);
  if (r.length !== 4 || r[1] !== 'drafts' || !ID_RE.test(r[0]) || !DATE_RE.test(r[2]) || !/^\d+$/.test(r[3]))
    fail(`不是草稿目錄(要 <ws>/accounts/<id>/drafts/<YYYYMMDD>/<n>):${draftDir}`, 2);
  return { id: r[0], date: r[2], n: Number(r[3]), accountDir: join(ws, 'accounts', r[0]), dir: join(ws, 'accounts', ...r) };
}

// ---------- JSON / 檔案 ----------
export function readJSON(p, fallback) {
  if (!existsSync(p)) { if (fallback !== undefined) return fallback; fail(`找不到 ${p}`, 2); }
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { fail(`${p} 不是合法 JSON:${e.message}`, 2); }
}
export function writeJSON(p, obj) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n');
  renameSync(tmp, p);
}
export function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }
export function sha256File(p) { return sha256(readFileSync(p)); }

export function listDirs(p) {
  if (!existsSync(p)) return [];
  return readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

// ---------- persona.md ----------
export const PERSONA_HEADINGS = ['定位與人設', '口吻與用語', '禁用詞與禁忌話題', 'emoji 與 hashtag', 'AI 標示語', '範例貼文', '圖片風格', '影片風格', '聲音', '內容主題'];

export function parsePersona(text) {
  const sections = {}; let cur = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) { cur = m[1]; sections[cur] = []; continue; }
    if (cur) sections[cur].push(line);
  }
  const res = {};
  for (const [k, v] of Object.entries(sections)) res[k] = v.join('\n').trim();
  return res;
}
export function bannedWords(persona) {
  return (persona['禁用詞與禁忌話題'] || '').split('\n').map((l) => l.match(/^\s*-\s+(.+?)\s*$/)).filter(Boolean)
    .map((m) => m[1]).filter((w) => !/[::]/.test(w));   // 「話題:說明」這類敘述不當禁用詞
}

// ---------- 鑰匙圈 ----------
const SERVICE = 'social-kit';
function fakeKeychain() {
  const d = process.env.SK_FAKE_KEYCHAIN;
  if (!d) return null;
  if (!testMode()) fail('SK_FAKE_KEYCHAIN 只能在測試模式使用', 2);
  return d;
}
export function secretGet(account) {
  const fk = fakeKeychain();
  if (fk) { const p = join(fk, encodeURIComponent(account)); return existsSync(p) ? readFileSync(p, 'utf8') : null; }
  const r = spawnSync('/usr/bin/security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null;
}
export function secretSet(account, value) {
  const fk = fakeKeychain();
  if (fk) { mkdirSync(fk, { recursive: true }); writeFileSync(join(fk, encodeURIComponent(account)), value, { mode: 0o600 }); return; }
  // 秘密不放進 argv(ps 看得到):用 security -i 從 stdin 讀指令,值以十六進位(-X)傳,寫完讀回比對
  if (!/^[\w.@/-]+$/.test(account)) fail(`鑰匙圈帳號名稱不合法:${account}`, 2);
  const hex = Buffer.from(String(value), 'utf8').toString('hex');
  spawnSync('/usr/bin/security', ['-i'], { input: `add-generic-password -U -s ${SERVICE} -a ${account} -X ${hex}\n`, encoding: 'utf8' });
  if (secretGet(account) !== String(value)) fail(`寫入鑰匙圈失敗(${account})`, 3);
}
/** 讀帳號平台的 token JSON:{token, expires_at, scopes[]};沒有回 null。 */
export function tokenGet(id, platform) {
  const raw = secretGet(`${id}/${platform}`);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// ---------- Graph API ----------
export function graphBase(platform, cfg) {
  if (testMode()) return `${process.env.SK_GRAPH_BASE}/${platform.startsWith('threads') ? 'threads' : 'graph'}`;
  if (platform === 'threads-oauth') return 'https://graph.threads.net'; // token 交換 / 續期不帶版本
  if (platform === 'fb-video') return `https://graph-video.facebook.com/${cfg.SK_GRAPH_VERSION || 'v25.0'}`; // 粉專影片上傳要走 graph-video
  return platform === 'threads' ? 'https://graph.threads.net/v1.0' : `https://graph.facebook.com/${cfg.SK_GRAPH_VERSION || 'v25.0'}`;
}

export class GraphError extends Error {
  constructor(status, body) {
    const e = body?.error || {};
    super(`HTTP ${status} code=${e.code ?? '-'} subcode=${e.error_subcode ?? '-'}:${redact(e.message || JSON.stringify(body).slice(0, 200))}`);
    this.status = status; this.code = e.code; this.subcode = e.error_subcode; this.type = e.type;
  }
  get isPermission() { return [10, 200, 190, 3, 294].includes(this.code) || (this.code >= 200 && this.code < 300); }
}

/** 呼叫 Graph API。form:FormData(檔案上傳);token 只放在 query / body,錯誤訊息會遮蔽。 */
export async function graph(cfg, platform, method, path, params = {}, token, form, { timeoutMs } = {}) {
  const url = new URL(graphBase(platform, cfg) + (path.startsWith('/') ? path : `/${path}`));
  const body = method === 'GET' ? undefined : (form || new URLSearchParams());
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    if (method === 'GET') url.searchParams.set(k, String(v)); else body.append(k, String(v));
  }
  if (token) { if (method === 'GET') url.searchParams.set('access_token', token); else body.append('access_token', token); }
  let res;
  try {
    res = await fetch(url, { method, body, signal: AbortSignal.timeout(timeoutMs ?? Number(process.env.SK_HTTP_TIMEOUT_MS || 60000)) });
  } catch (e) {
    const err = new Error(`連線失敗:${redact(String(e.cause?.code || e.message))}`); err.network = true; throw err;
  }
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  if (!res.ok || json.error) throw new GraphError(res.status, json);
  return json;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 遮蔽與掃描 ----------
const SECRET_PATTERNS = [
  ['token', /\b(EAA[A-Za-z0-9]{20,}|THAA[A-Za-z0-9_-]{20,}|IGQV[A-Za-z0-9_-]{20,})/g],
  ['access_token 參數', /access_token=[^&\s"']{8,}/g],
  ['私鑰', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['private_key 欄位', /"private_key"\s*:/g],
  ['簽名網址', /X-Goog-Signature=[0-9a-f]{20,}/gi],
  ['私有 IP', /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g],
];
export function redact(s) {
  let t = String(s);
  for (const [, re] of SECRET_PATTERNS) t = t.replace(re, '<redacted>');
  return t;
}
/** 回傳 [{kind, line}];paths:另查本機路徑 / 家目錄。extra:額外要找的字串(例如金鑰路徑)。 */
export function scanText(text, { paths = true, extra = [] } = {}) {
  const hits = [];
  const lines = text.split('\n');
  lines.forEach((ln, i) => {
    for (const [kind, re] of SECRET_PATTERNS) { re.lastIndex = 0; if (re.test(ln)) hits.push({ kind, line: i + 1 }); }
    if (paths && (/\/Users\/[^/\s"']+/.test(ln) || ln.includes(homedir()))) hits.push({ kind: '本機路徑', line: i + 1 });
    for (const x of extra) if (x && ln.includes(x)) hits.push({ kind: '設定值', line: i + 1 });
  });
  return hits;
}

// ---------- 媒體資訊 ----------
export function imageSize(p) {
  const b = readFileSync(p);
  // 壞檔(截斷、填充位元組)回 null,不丟例外
  if (b.length >= 24 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 3 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; } // 填充
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // 沒有長度欄位的標記
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return i + 8 < b.length ? { format: 'jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) } : null;
      const len = b.readUInt16BE(i + 2);
      if (len < 2) return null;
      i += 2 + len;
    }
  }
  return null;
}
export function videoInfo(p) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name:format=duration,format_name', '-of', 'json', p], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const j = JSON.parse(r.stdout); const s = j.streams?.[0];
  if (!s) return null;
  return { width: s.width, height: s.height, codec: s.codec_name, duration: Number(j.format?.duration), container: j.format?.format_name };
}
export function mediaType(p) {
  const e = p.toLowerCase().split('.').pop();
  if (['jpg', 'jpeg', 'png'].includes(e)) return 'image';
  if (['mp4', 'mov'].includes(e)) return 'video';
  return null;
}
