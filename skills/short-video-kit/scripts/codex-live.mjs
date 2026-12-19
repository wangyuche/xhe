#!/usr/bin/env node
// short-video-kit:Codex 實況模式(付費例外:用使用者 ChatGPT 方案的 Codex 額度)。純 Node + ffmpeg。
// 使用者自有的遊戲錄影 + 該社群的「Codex 影片指令」原文 → Codex 分析與剪輯、kit 配音 / 配樂 / 驗證。
//
// 目錄(<job> = short-video-maker 的工作目錄):
//   <job>/work/codex/      Codex 唯一能寫的專用工作目錄:recording.<ext>(複本)、INSTRUCTIONS.md(使用者原文)、
//                          narration.txt / edit-plan.json(第一段 Codex)、narration.wav / narration.json(kit 配音)、
//                          audio/(kit 配樂音效 + audio.json)、final.mp4 / caption.md(第二段 Codex)、tmp/(Codex 暫存)
//   <job>/work/live.json   kit 的狀態(錄影指紋、目標長度、各段雜湊、停止原因);<job>/work/tts、audio-raw:kit 中間檔
//   <job>/1/               交付:final.mp4(kit 響度正規化後)、caption.md、edit-plan.json、narration.txt、checks/
//
// 用法:
//   node codex-live.mjs prepare  --job <job> --recording <錄影絕對路徑> --instructions <指令檔>
//   node codex-live.mjs analyze  --job <job> --run <派工 id> [--ledger <累計檔>] [--timeout 1200]
//   node codex-live.mjs validate --job <job>                         (第一段產出的格式與時間檢查;analyze 會自己跑)
//   node codex-live.mjs narrate  --job <job> --voice-profile <voice.json>    (依 engine 分派:qwen3 = tts.mjs --voice-profile 逐句同聲音接成一段;
//                                                                          bluemagpie = BlueMagpie-TTS V2 整篇一次送出,成品要標示「AI 合成語音」)
//   node codex-live.mjs audio    --job <job> (--spec <audio-spec.json> | --no-comfy)
//   node codex-live.mjs edit     --job <job> --run <派工 id> [--ledger <累計檔>] [--timeout 1800]
//   node codex-live.mjs verify   --job <job>
//   node codex-live.mjs ledger   [--ledger <累計檔>]                 (Codex 用量累計:次數、token)
//
// Codex 執行(game-art-kit codex.mjs 的 runCodexWorkspace):`codex login status` 必須是 ChatGPT 登入;子程序只拿環境白名單;
//   沙箱 workspace-write、網路關、web search 關、不載入使用者 config.toml / rules、cwd = <job>/work/codex。
//   事件白名單(逐筆即時檢查,違規立刻殺整個程序群組、整批停止,之後各步驟都拒絕):
//     item 只允許 agent_message、reasoning、todo_list、error、command_execution、file_change、view_image;
//     command_execution:出現網路存取(curl、wget、pip / npm / brew 安裝、git clone…、任何 http(s):// 網址、urllib / requests / socket)
//       或工作目錄外的路徑(絕對路徑不在工作目錄或系統工具目錄、~、$HOME、$TMPDIR、..)→ 違規;
//     file_change / view_image 的路徑要在工作目錄內;其他 item 類型(web_search、mcp_tool_call…)→ 違規。
//   每段結束再比對 <job> 內工作目錄以外的檔案清單(多出檔案 = 寫出工作目錄 → 違規)。
// 用量:每次呼叫在累計檔記一筆(kind live-analyze / live-edit,不設上限;預設 ${XDG_STATE_HOME:-~/.local/state}/short-video-kit/codex-ledger.json)。
//
// 結束碼:0 成功;1 產出 / 驗證不通過;2 用法 / 設定 / 不是 ChatGPT 登入 / 前一步沒做;3 Codex 失敗或沒產出("quota":true = 額度上限);
//         4 逾時(已殺程序群組);5 ComfyUI 連不上(配音);7 Codex 違規(網路 / 寫出工作目錄 / 白名單外工具),整批停止。
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, readdirSync, statSync, rmSync, realpathSync, lstatSync, openSync, readSync, closeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve, dirname, basename, extname, isAbsolute, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GAK = resolve(KIT, '..', 'game-art-kit');
const MVK = resolve(KIT, '..', 'motion-video-kit');
const codexLib = await import(join(GAK, 'scripts', 'codex.mjs'));
const { appendJsonItem, updateJsonItems } = await import(join(GAK, 'scripts', 'budget.mjs'));
const { measureLoudness, loudnormFilter } = await import(join(KIT, 'scripts', '_mix.mjs'));

class Fail extends Error { constructor(m, code = 1, extra) { super(m); this.code = code; this.extra = extra; } }
const die = (m, code = 1, extra) => { throw new Fail(m, code, extra); };
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const r3 = (x) => Math.round(x * 1000) / 1000;
const VIDEO_EXT = ['.mp4', '.mov', '.m4v', '.mkv', '.webm'];

// ---------- 小工具 ----------
function run(cmd, argv, label, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.error) die(`${label}:跑不了 ${cmd}(${r.error.code})`, 2);
  if (r.status !== 0 && !opts.allowFail) die(`${label}失敗:${(r.stderr || r.stdout || '').trim().split('\n').slice(-4).join(' ')}`, 1);
  return r;
}
function probe(file) {
  const r = run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 'ffprobe ');
  const j = JSON.parse(r.stdout);
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  const [fn, fd] = String(v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return { duration: r3(Number(j.format.duration)), width: v?.width ?? null, height: v?.height ?? null, fps: fd ? Math.round(fn / fd * 100) / 100 : 0,
    vcodec: v?.codec_name ?? null, pixFmt: v?.pix_fmt ?? null, hasVideo: !!v, hasAudio: !!a, acodec: a?.codec_name ?? null, sampleRate: a?.sample_rate ? Number(a.sample_rate) : null };
}
function faststart(file) {
  const buf = readFileSync(file); const order = []; let off = 0;
  while (off + 8 <= buf.length && order.length < 50) {
    let len = buf.readUInt32BE(off); const type = buf.toString('latin1', off + 4, off + 8);
    if (len === 1) len = Number(buf.readBigUInt64BE(off + 8)); else if (len === 0) len = buf.length - off;
    if (len < 8) break; order.push(type); off += len;
  }
  return order.includes('moov') && order.includes('mdat') && order.indexOf('moov') < order.indexOf('mdat');
}
function loudness(file) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const L = (r.stderr || '').slice((r.stderr || '').lastIndexOf('Summary:'));
  const num = (re) => { const m = L.match(re); return m ? Number(m[1]) : null; };
  return { lufs: num(/I:\s+(-?[\d.]+) LUFS/), truePeak: num(/True peak:\s+Peak:\s+(-?[\d.]+) dBFS/) };
}
// t 超過最後一格時 ffmpeg 結束碼 0 卻不出圖:先夾在 [0, duration − 0.1],擷完確認檔案存在
const frame = (src, t, out, dur) => { const tt = Number.isFinite(dur) ? Math.min(Math.max(0, t), Math.max(0, dur - 0.1)) : t; run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(tt), '-i', src, '-frames:v', '1', out], '擷圖'); return existsSync(out); };

function parseFlags(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-comfy' || a === '--allow-bad-tts') f[a.slice(2)] = true;
    else if (a.startsWith('--')) { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) die(`${a} 缺值`, 2); f[a.slice(2)] = v; i++; }
    else f._.push(a);
  }
  return f;
}

// ---------- 路徑 / 狀態 ----------
function paths(jobArg) {
  if (!jobArg) die('缺 --job <工作目錄>', 2);
  const job = resolve(jobArg), work = join(job, 'work');
  return { job, work, ws: join(work, 'codex'), state: join(work, 'live.json'), deliver: join(job, '1') };
}
function loadState(p) {
  if (!existsSync(p.state)) die(`找不到 ${p.state}:先跑 prepare`, 2);
  const s = JSON.parse(readFileSync(p.state, 'utf8'));
  if (s.stopped) die(`這一批已停止(${s.stopped}):不再繼續,刪掉 <job> 後重新派工`, 7, { stopped: s.stopped });
  return s;
}
const saveState = (p, s) => writeFileSync(p.state, JSON.stringify(s, null, 1) + '\n');
const wsRoots = (ws) => { const r = new Set([resolve(ws)]); try { r.add(realpathSync(ws)); } catch { /* */ } for (const x of [...r]) { if (x.startsWith('/private/')) r.add(x.slice(8)); else if (/^\/(tmp|var)\//.test(x)) r.add('/private' + x); } return [...r]; };
const inside = (p, roots) => roots.some(r => p === r || p.startsWith(r + sep));

// <job> 內工作目錄以外的檔案清單(偵測寫出工作目錄)
function listOutside(p) {
  const out = []; const wsAbs = resolve(p.ws);
  // 名稱 + 大小 + 修改時間:新增、修改、刪除都看得出來
  const walk = (d) => { let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = join(d, e.name); if (f === wsAbs) continue; let st = null; try { st = lstatSync(f); } catch { /* */ } out.push(relative(p.job, f) + (e.isDirectory() ? '/' : `|${st?.size}|${st?.mtimeMs}`)); if (e.isDirectory()) walk(f); } };
  walk(p.job);
  return out.sort();
}

// ---------- 目標長度(從使用者指令解析)----------
export function targetFromInstructions(text) {
  const ZH = { 一: 1, 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5 };
  const sec = (n) => String(Math.round(Number(n) * 60));
  // 分鐘寫法先換成秒:1～1.5 分鐘、2 分鐘、1 分半、一分半、兩分鐘
  const t = String(text).replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))
    .replace(/(\d+)\s*分\s*(\d+)\s*秒/g, (_, m, ss) => `${Number(m) * 60 + Number(ss)}秒`)
    .replace(/([一兩二三四五])分半/g, (_, z) => `${ZH[z] * 60 + 30}秒`).replace(/([一兩二三四五])分鐘/g, (_, z) => `${ZH[z] * 60}秒`)
    .replace(/(\d+(?:\.\d+)?)\s*[～~〜\-–—至到]\s*(\d+(?:\.\d+)?)\s*分鐘/g, (_, a, b) => `${sec(a)}～${sec(b)}秒`)
    .replace(/(\d+(?:\.\d+)?)\s*分半/g, (_, a) => `${Number(a) * 60 + 30}秒`).replace(/(\d+(?:\.\d+)?)\s*分鐘/g, (_, a) => `${sec(a)}秒`);
  // 指令裡可能有好幾個「N～M 秒」(節奏、開場、結尾停留…):先找前面有「全片 / 片長 / 影片長度 / 總長」的,
  // 其次排除前面是「每 / 開場 / 前 / 結尾 / 停留 / hook」這類片段描述的,最後才退回第一個
  const RANGE = /(\d+(?:\.\d+)?)\s*(?:秒)?\s*[～~〜\-–—至到]\s*(\d+(?:\.\d+)?)\s*秒/g;
  const ranges = [...t.matchAll(RANGE)].map((x) => ({ a: Number(x[1]), b: Number(x[2]), src: x[0], before: t.slice(Math.max(0, x.index - 12), x.index).split(/[,，。;；、!！?？\n]/).pop() })).filter((x) => x.a > 0 && x.b >= x.a);
  const WHOLE = /(全片|片長|影片長度|影片長|總長|總長度|整支|整部|成片|影片)/, PART = /(每|開場|前|頭|結尾|最後|停留|hook|Hook|笑點|(?:這|那|某|片|一|分)段|句|畫面)/;
  // 範圍全是片段描述時不退回第一個(「每段 2-3 秒,60 秒以內」要取 60 秒以內)
  const pick = ranges.find((x) => WHOLE.test(x.before) && !PART.test(x.before)) ?? ranges.find((x) => !PART.test(x.before.slice(-6)));
  if (pick) return { min: pick.a, max: pick.b, source: pick.src };
  const before = (i) => t.slice(Math.max(0, i - 12), i).split(/[,，。;；、!！?？\n]/).pop();
  const lims = [...t.matchAll(/(\d+(?:\.\d+)?)\s*秒\s*(?:以內|內|以下)/g), ...t.matchAll(/(?:不超過|最多|最長|≤|<=)\s*(\d+(?:\.\d+)?)\s*秒/g)].filter((x) => !PART.test(before(x.index).slice(-6)));
  const m = lims.find((x) => WHOLE.test(before(x.index))) ?? lims[0];
  if (m) return { min: 0, max: Number(m[1]), source: m[0] };
  return { min: 0, max: 60, source: '指令沒寫長度:預設 ≤ 60 秒' };
}
// 驗證的容許範圍:min − 3 秒到 max + 3 秒(「約 30～40 秒」);沒寫長度時嚴格 ≤ 60
// 「60 秒以內 / 不超過 45 秒」這類上限不加容許值
export const allowedRange = (tg) => /預設/.test(tg.source) ? { lo: 0, hi: 60.05 } : tg.min === 0 ? { lo: 0, hi: tg.max + 0.05 } : { lo: Math.max(0, tg.min - 3), hi: tg.max + 3 };

// ---------- 事件白名單 ----------
// 網路指令(只在指令位置比對:行首、; && || | $( ` 之後;變數名稱 nc、ln 不算)
const NET_CMD = /^(?:curl|wget|aria2c|ncat|netcat|nc|telnet|ssh|scp|sftp|rsync|ftp|yt-dlp|youtube-dl|huggingface-cli|brew|apt-get|apt|npx|pnpm|yarn|open|osascript)$/i;
const NET_SUB = /^(?:gem\s+install|cargo\s+(?:install|add)|go\s+(?:get|install)|git\s+(?:clone|fetch|pull|push|ls-remote|submodule)|npm\s+(?:i|install|add|ci)|bun\s+(?:add|install|x)|pip3?\s+(?:install|download)|python3?(?:\.\d+)?\s+-m\s+(?:pip|http\.server|urllib)|uv\s+(?:pip|add|tool|run)|conda\s+install)\b/i;
// 任何位置都算的網路函式庫 / 網址
const NET_LIB = /\b[a-z][a-z0-9+.-]*:\/\/|\b(?:import\s+socket|from\s+socket\s+import|import\s+(?:requests|urllib\d?|http|ftplib|telnetlib|paramiko|websocket)\b|asyncio\.open_connection|\bcreate_connection\b)|\burllib\b|\brequests\.(?:get|post|put|head|Session)|\bhttp\.client\b|\bsocket\.|\bfetch\(|\b(?:node:)?(?:https?|net|dgram|tls)['"]\)|\baiohttp\b|\bhttpx\b|\bftplib\b|\bsmtplib\b/i;
const LINK_CMD = /^(?:ln|link|symlink|eval|exec|source|\.)$/;
const ESCAPE_CMD = /^(?:dirname|realpath|readlink|pushd|popd)$/;
const SHELL_RE = /^(?:\S*\/)?(?:ba|z|da|k)?sh$/;
const INTERP_RE = /^(?:\S*\/)?(?:(?:ba|z|da|k)?sh|python3?(?:\.\d+)?|node|perl|ruby|php|lua|tclsh)$/;
const TEXT_FILE = /\.(?:md|txt|json|srt|csv)$/i;
const SYS_PREFIX = ['/bin/', '/usr/bin/', '/usr/sbin/', '/sbin/', '/usr/local/bin/', '/usr/local/Cellar/', '/usr/local/opt/', '/opt/homebrew/bin/', '/opt/homebrew/opt/', '/opt/homebrew/Cellar/', '/usr/lib/', '/System/Library/Fonts/', '/Library/Fonts/', '/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin'];
// Codex 回報的指令常包成 `/bin/zsh -lc '…'`:拆開並照 shell 規則去掉引號,才能正確辨認 heredoc 與檔案內容
export function unwrapShell(c) {
  const m = /^\s*(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+([\s\S]+?)\s*$/.exec(c);
  if (!m) return c;
  const a = m[1]; let out = '', i = 0;
  while (i < a.length) {
    const ch = a[i];
    if (ch === "'") { const j = a.indexOf("'", i + 1); if (j < 0) return c; out += a.slice(i + 1, j); i = j + 1; }
    else if (ch === '"') { let j = i + 1; for (; j < a.length && a[j] !== '"'; j++) { if (a[j] === '\\' && /["\\$`]/.test(a[j + 1] || '')) { out += a[j + 1]; j++; } else out += a[j]; } if (j >= a.length) return c; i = j + 1; }
    else if (/\s/.test(ch)) return c; // 後面還有別的參數:不拆
    else { out += ch; i++; }
  }
  return out;
}
// 拆出 heredoc 內容:{ shell: 去掉內容的指令, bodies: [{ owner: 開頭那行, quoted, text }] }
export function splitHeredocs(c) {
  const lines = c.split('\n'), shell = [], bodies = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; shell.push(line);
    for (const t of line.matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g)) {
      const body = []; i++;
      while (i < lines.length && lines[i].replace(/^\t+/, '') !== t[2]) { body.push(lines[i]); i++; }
      bodies.push({ owner: line, quoted: !!t[1], text: body.join('\n') });
    }
  }
  return { shell: shell.join('\n'), bodies };
}
const words = (seg) => (seg.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^["']|["']$/g, ''));
// 程式碼內容(Python / JS 等,heredoc 給直譯器或非 shell 腳本):只看網路函式庫、外部指令 / 連結、路徑
export function checkCode(txt, roots) {
  if (NET_LIB.test(txt)) return '網路存取';
  if (/\b(?:os\.symlink|os\.link|symlink_to|symlinkSync|linkSync|os\.system|os\.popen|subprocess\.\w+\([^)]*\b(?:curl|wget|ssh|nc|ln|open)\b|child_process)/.test(txt)) return '外部指令或建立連結';
  // 動態執行(內容無法事先檢查):exec / eval / compile / runpy / importlib / __import__ / new Function / vm
  if (/(?<![\w.])(?:exec|eval|compile|__import__)\s*\(|\brunpy\b|\bimportlib\b|\bnew\s+Function\b|\bvm\.run|\bvm\.Script\b/.test(txt)) return '動態執行程式碼';
  // 用根目錄字串 / os.sep 組路徑、切換目錄、往上層走:都可能離開工作目錄
  if (/(?:^|[(=,\[]\s*)(['"])\/\1\s*\+|\bopen\(\s*['"]\/['"]|\bos\.sep\b|\bos\.chdir\b|\bprocess\.chdir\b|\bcwd\(\)\s*\.parents?\b|\bdirname\(\s*(?:os\.getcwd|process\.cwd|os\.path\.dirname|path\.dirname)|\bPath\(\s*['"]\/['"]\s*\)|\bos\.path\.join\(\s*['"]\/['"]|\bpath\.(?:join|resolve)\(\s*['"]\/['"]/.test(txt)) return '工作目錄外的路徑(組出根目錄或上層路徑)';
  if (/\bexpanduser\b|\bPath\.home\b|\bos\.environ\b|\bgetenv\(|\bprocess\.env\b|\bhomedir\(/.test(txt)) return '工作目錄外的路徑(家目錄 / 環境變數)';
  return checkPaths(txt, '', roots);
}
// shell 指令(不含 heredoc 內容):逐段看指令位置的第一個字
function checkShell(sh, c, roots) {
  if (NET_LIB.test(sh)) return `網路存取:${c}`;
  // -c / -e 的行內程式碼(引號裡可能有 ; 會被切段):先整段取出檢查
  for (const m of sh.matchAll(/(?:^|[\s;&|(`])((?:\S*\/)?(?:python3?(?:\.\d+)?|node|perl|ruby|(?:ba|z|da|k)?sh))\s+(?:-[\w-]+\s+)*?-(?:c|e|-eval|\w*c)\s+("(?:[^"\\]|\\.)*"|'[^']*')/g)) {
    const code = m[2].slice(1, -1);
    const v = SHELL_RE.test(m[1]) ? checkCommand(code, roots) : checkCode(code, roots);
    if (v) return String(v).includes(c) ? v : `${v}:${c}`;
  }
  // 已檢查過的行內程式碼換成佔位字,不再逐段當指令看(open(、nc= 這類不是指令)
  sh = sh.replace(/((?:^|[\s;&|(`])(?:\S*\/)?(?:python3?(?:\.\d+)?|node|perl|ruby)\s+(?:-[\w-]+\s+)*?-(?:c|e|-eval|\w*c)\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1CODE');
  // <( … ) 程序替換餵給直譯器 / source:等於執行產生出來的內容
  if (/(?:^|[\s;&|(`])(?:\S*\/)?(?:(?:ba|z|da|k)?sh|python3?(?:\.\d+)?|node|perl|ruby|source|\.)\s+(?:-\S+\s+)*<\s*\(/.test(sh)) return `執行程序替換的內容:${c}`;
  // 單一 & (背景執行)也是分隔;>&、2>&1、&> 不是
  const parts = sh.split(/(\n|;|&&|\|\||\||(?<![>&<])&(?![>&])|\$\(|`|\(|\)|\{|\})/);
  let prevSep = '';
  for (let k = 0; k < parts.length; k += 2) {
    let seg = parts[k].trim(); const sep = prevSep; prevSep = parts[k + 1] || '';
    // 包裝指令(env、timeout、nice…)後面才是真正執行的指令
    seg = seg.replace(/^(?:(?:\w+=\S*|then|do|else|elif|if|while|until|!|time|command|builtin|nohup|xargs(?:\s+-\S+)*|env(?:\s+-\S+)*|timeout(?:\s+-\S+)*\s+\d+[smhd]?|gtimeout(?:\s+-\S+)*\s+\d+[smhd]?|nice(?:\s+-n\s*-?\d+|\s+-\d+)?|stdbuf(?:\s+-\S+)*|caffeinate(?:\s+-\S+)*|arch(?:\s+-\S+)*|sudo(?:\s+-\S+)*)\s+)+/, '');
    if (!seg) continue;
    const w = words(seg);
    const base = (w[0] || '').split('/').pop();
    if (NET_CMD.test(base) || NET_SUB.test(seg)) return `網路存取:${c}`;
    if (LINK_CMD.test(base)) return `執行文字檔或建立連結:${c}`;
    if (ESCAPE_CMD.test(base)) return `工作目錄外的路徑:${c}`;
    // cd / pushd:解析目標,沒給(回家目錄)、空字串、~、- 開頭或解析後不在工作目錄內都不行
    if (base === 'cd' || base === 'pushd' || base === 'chdir') {
      const tgt = w.slice(1).find((x) => !/^-[LPe@]+$/.test(x));
      if (tgt === undefined || tgt === '' || /^[~-]/.test(tgt) || !inside(resolve(roots[0] ?? '.', tgt), roots)) return `工作目錄外的路徑(cd ${tgt ?? ''}):${c}`;
    }
    // 用 echo / printf 等寫 shell 腳本(內容無法逐行檢查):heredoc 以外一律不行
    if (!/<</.test(seg) && /(?:>|\btee\s+(?:-a\s+)?)\s*\S+\.(?:sh|bash|zsh|command)\b/.test(seg)) return `用 shell 寫 shell 腳本:${c}`;
    if (base === 'find') { const ex = w.findIndex((x) => /^-(?:exec|execdir|ok|okdir)$/.test(x)); if (ex >= 0) { const b = (w[ex + 1] || '').split('/').pop(); if (NET_CMD.test(b) || LINK_CMD.test(b) || ESCAPE_CMD.test(b) || INTERP_RE.test(b)) return `執行文字檔或建立連結:${c}`; } }
    // 要執行的檔(直譯器的腳本參數、./x 直接執行):不管副檔名與深度,執行前讀內容檢查
    const runFile = (f) => {
      const ap = resolve(roots[0] ?? '.', f);
      if (!inside(ap, roots)) return `工作目錄外的路徑 ${f}:${c}`;
      let txt; try { if (statSync(ap).size > 5 * 1024 * 1024) return `要執行的檔太大(無法檢查):${c}`; txt = readFileSync(ap, 'utf8'); } catch { return null; }
      const isSh = SHELL_RE.test(w[0]) || (/^#!.*\b(?:ba|z|da|k)?sh\b/.test(txt) && !INTERP_RE.test(w[0]));
      const v = isSh ? txt.split('\n').map((l) => checkCommand(l, roots)).find(Boolean) : checkCode(txt, roots);
      return v ? `執行的檔 ${f} 內容:${String(v).split(':')[0]}` : null;
    };
    if (/\//.test(w[0] || '') && !INTERP_RE.test(w[0]) && !SYS_PREFIX.some((x) => (w[0] || '').startsWith(x))) { const v = runFile(w[0]); if (v) return v; }
    if (INTERP_RE.test(w[0] || '')) {
      const args = w.slice(1);
      const hasCode = args.some((a) => /^-(?:c|m|e|-eval)$/.test(a) || /^-\w*c$/.test(a));
      const script = args.find((a) => !a.startsWith('-') && !/^[<>]/.test(a));
      if (script && TEXT_FILE.test(script)) return `執行文字檔:${c}`;
      if (script && script !== '-' && !hasCode) { const v = runFile(script); if (v) return v; }
      // -c / -e 的行內程式碼:和腳本內容同一套規則
      if (hasCode) { const ci = args.findIndex((a) => /^-(?:c|e|-eval)$/.test(a) || /^-\w*c$/.test(a)); const code = args[ci + 1]; if (code && !/^-m$/.test(args[ci])) { const v = SHELL_RE.test(w[0]) ? checkCommand(code, roots) : checkCode(code, roots); if (v) return String(v).includes(c) ? v : `${v}:${c}`; } }
      // 從 stdin 讀程式:被管線餵(| python3)或重新導向文字檔(< x.txt);heredoc 另外檢查
      const fromFile = /<\s*[^<\s]+/.test(seg) && !/<</.test(seg);
      if (!hasCode && (!script || script === '-') && (sep === '|' || fromFile)) return `執行文字檔:${c}`;
    }
  }
  return checkPaths(sh, c, roots);
}
export function checkCommand(cmd, roots) {
  const raw = Array.isArray(cmd) ? cmd.join(' ') : String(cmd ?? '');
  const c = unwrapShell(raw);
  const { shell, bodies } = splitHeredocs(c);
  const v = checkShell(shell, c, roots); if (v) return v;
  for (const b of bodies) {
    // heredoc 交給 shell 執行:內容逐行當指令;交給直譯器或寫成檔:當程式碼 / 資料;未加引號的 tag 會展開 $( ) 與 `
    const toShell = /(?:>|\btee\s+(?:-a\s+)?)\s*\S+\.(?:sh|bash|zsh|command)\b/.test(b.owner) || /(?:^|[|;&]\s*)(?:\S*\/)?(?:ba|z|da|k)?sh\b(?![^|;&]*\.\w+\b)/.test(b.owner.replace(/^\s*(?:\S*\/)?(?:cat|tee)\b[^|]*$/, ''));
    if (toShell || (!b.quoted && /\$\(|`/.test(b.text))) { const r = checkShell(b.text, c, roots); if (r) return r; }
    const r = checkCode(b.text, roots); if (r) return `${r}:${c}`;
  }
  return null;
}
// 工作目錄外的路徑(~、$HOME、..、絕對路徑);指令與腳本內容共用
function checkPaths(cs, c, roots) {
  if (/(^|[\s'"=(:;&|<>])~(\/|[\s'";]|$)|\$\{?(HOME|TMPDIR|PWD|OLDPWD|USER|LOGNAME)\b|\bpwd\s+-P\b|(^|[\s'"=/(:])\.\.(\/|[\s'";]|$)/.test(cs)) return `工作目錄外的路徑:${c}`;
  for (const m of cs.matchAll(/(?:^|[\s'"=(:;&|<>,\[])(\/[^\s'";|&<>()\],]*)/g)) {
    const pth = m[1];
    if (/^\/[\d.]+$/.test(pth)) continue; // 除法(1080 /2、iw/16),不是路徑
    // 單層且不存在的(w /h 這類除法):不是可讀的東西,略過(寫入另有沙箱擋)
    if (/^\/[A-Za-z_]\w*$/.test(pth) && !existsSync(pth)) continue;
    // 不是 /<名稱>… 的(/、//、/' 這類運算子或字串)只在檔案指令直接對根目錄時才算
    if (!/^\/[\w.~-]/.test(pth)) { if (/\b(?:cd|ls|find|du|cp|tar|zip|rsync|cat|open)\s+\/(?:\s|$)/.test(cs)) return `工作目錄外的路徑 /:${c}`; continue; }
    if (SYS_PREFIX.some(x => pth === x.replace(/\/$/, '') || pth.startsWith(x))) continue;
    if (inside(resolve(pth), roots)) continue;
    return `工作目錄外的路徑 ${pth}:${c}`;
  }
  return null;
}
// Codex 用檔案編輯工具寫的腳本(python3 tmp/x.py)內容也要檢查:每次執行指令前掃工作目錄裡的腳本與文字檔
const SCRIPT_EXT = /\.(py|sh|bash|zsh|js|mjs|cjs|pl|rb|php|lua|txt|md|json)$/i;
const scanCache = new Map(); // 檔案 → 上次檢查時的「大小|修改時間」(有問題的會在下面刪掉重查)
export function scanScripts(ws, roots) {
  const walk = (d, depth) => { let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const e of es) {
      const f = join(d, e.name);
      if (e.isDirectory()) { if (depth < 12) { const v = walk(f, depth + 1); if (v) return v; } continue; }
      if (/^(INSTRUCTIONS\.md)$/.test(e.name)) continue;
      // 不分副檔名:5 MB 以下、不是二進位(前 8 KB 沒有 \\0)的檔都檢查
      if (/\.(?:png|jpe?g|webp|gif|bmp|tiff?|mp4|mov|m4v|mkv|webm|wav|m4a|mp3|aac|flac|ogg|opus)$/i.test(e.name)) continue;
      let txt; try {
        const st = statSync(f); if (st.size > 5 * 1024 * 1024) continue;
        // 沒變過(大小 + 修改時間相同)且上次沒問題的檔不重讀
        const key = `${st.size}|${st.mtimeMs}`; if (scanCache.get(f) === key) continue;
        const fd = openSync(f, 'r'); const head = Buffer.alloc(Math.min(8192, st.size)); try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
        if (head.includes(0)) { scanCache.set(f, key); continue; }
        txt = readFileSync(f, 'utf8'); scanCache.set(f, key);
      } catch { continue; }
      // shell 腳本逐行當指令檢查;其他語言只看網路函式庫、外部指令、連結與路徑(變數名稱像 nc、ln 不算)
      const v = /\.(txt|md|json|srt|ass|vtt|csv|log)$/i.test(e.name) ? (NET_LIB.test(txt.replace(/https?:\/\/\S+/g, '')) ? '網路存取(檔案內容)' : null)
        : /\.(sh|bash|zsh)$/i.test(e.name) ? txt.split('\n').map((l) => checkCommand(l, roots)).find(Boolean) ?? null
        : checkCode(txt, roots);
      if (v) { scanCache.delete(f); return `${relative(ws, f)}:${v.split(':')[0]}`; }
    }
    return null; };
  return walk(ws, 0);
}
const OK_ITEMS = new Set(['agent_message', 'reasoning', 'todo_list', 'error']);
export function checkEvent(e, ws) {
  const it = e?.item; if (!it || !it.type) return null;
  const roots = wsRoots(ws), t = it.type;
  if (OK_ITEMS.has(t)) return null;
  if (t === 'command_execution') { const v = checkCommand(it.command, roots) ?? scanScripts(ws, roots); return v ? { type: t, detail: v } : null; }
  const pathOk = (x) => { if (!x) return true; let a = isAbsolute(x) ? resolve(x) : resolve(ws, x); try { a = realpathSync(a); } catch { try { a = join(realpathSync(dirname(a)), basename(a)); } catch { /* 不存在 */ } } return inside(a, roots); };
  if (t === 'file_change') { const bad = (it.changes ?? []).map(c => c.path).filter(x => !pathOk(x)); return bad.length ? { type: t, detail: `寫出工作目錄:${bad.join(', ')}` } : null; }
  if (/^(view_image|image_view)/.test(t)) return pathOk(it.path) ? null : { type: t, detail: `看工作目錄外的圖:${it.path}` };
  return { type: t, detail: `白名單外的工具:${t}${it.query ? ` ${it.query}` : ''}${it.server ? ` ${it.server}` : ''}` };
}

// ---------- 用量累計 ----------
const defaultLedger = () => join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'short-video-kit', 'codex-ledger.json');
function ledgerSummary(file) {
  let items = []; try { items = JSON.parse(readFileSync(file, 'utf8')).items ?? []; } catch { /* 沒有就是 0 */ }
  const by = {}; let tokens = 0;
  for (const e of items) { by[e.kind] = (by[e.kind] ?? 0) + 1; tokens += (e.usage?.input_tokens ?? 0) + (e.usage?.output_tokens ?? 0); }
  return { ledger: file.replace(homedir(), '~'), calls: items.length, by_kind: by, tokens };
}

// ---------- 提示詞 ----------
const RULES = (ext) => `規則(違反任何一條,整批作廢):
1. 只用相對路徑,只讀寫目前目錄;暫存檔放 ./tmp/。不要 cd 到別處,不要用絕對路徑、~、$HOME、$TMPDIR、/tmp、..。
2. 不能上網:不要用 curl、wget、pip / npm / brew 安裝、git clone,也不要在指令裡寫任何網址;caption 不要放網址。只用本機已有的 ffmpeg、ffprobe、python3(標準函式庫)。
3. 不要改或刪除 ./recording${ext}、./INSTRUCTIONS.md。
4. 文字檔(narration.txt、caption.md、edit-plan.json、輔助腳本)一律用你的檔案編輯工具寫,不要用 shell 的 heredoc / echo 寫;不要用 ln / eval / exec,不要把文字檔餵給 sh / python 執行(python3 - <<'EOF' 直接寫腳本可以)。`;
function analyzePrompt(st) {
  const r = st.recording;
  return `STAGE: analyze
你在一個專用工作目錄裡(目前目錄)。這是「Codex 實況」短影音的第一段:看懂錄影、寫旁白與剪輯計畫。
${RULES(r.ext)}
4. 錄影是 ./recording${r.ext}(長度 ${r.duration} 秒、${r.width}×${r.height}、${r.hasAudio ? '有' : '沒有'}音軌),是使用者自己的遊戲錄影。先分析完整過程:用 ffmpeg 抽格(例如 ffmpeg -ss 5 -i recording${r.ext} -frames:v 1 tmp/f005.png)並看圖,找精彩片段、分數變化、反差笑點、等待與重複的畫面、實際結算畫面。
5. 所有分數與遊戲事件必須是你在錄影畫面上親眼看到的;看不清楚就不要寫數字。不可捏造。
6. 這一段不要配音、不要剪輯、不要產生影片或音訊。
7. 只輸出兩個檔案(放在目前目錄):
   - narration.txt:整段旁白,一段連續的繁體中文(不分行、不加編號或角色名),照下面指令的口吻;念完的長度要符合指令的片長(中文約每秒 4.5 字,結尾結算畫面另外留 2–4 秒)。旁白提到的分數一律寫阿拉伯數字,而且每個分數都要出現在 edit-plan.json 的 scores 或 result_screen.score(「第 3 關」「10 秒」「3 點血」這類不是分數的數字不用)。
   - edit-plan.json(UTF-8 JSON):
     {"segments":[{"in":秒,"out":秒,"narration":"這段畫面配的旁白(narration.txt 的原文片段)","event":"畫面上發生什麼","score":"這段畫面上看得到的分數,沒有就 null"}],
      "scores":[{"t":秒,"value":"畫面上顯示的分數(照畫面原樣)","where":"分數在畫面哪裡"}],
      "result_screen":{"in":秒,"out":秒,"score":"結算畫面上的分數或 null"},
      "hook":"前三秒用哪個畫面、為什麼吸引人"}
     所有時間都是原始錄影的秒數(0 到 ${r.duration}),segments 依成片播放順序、去掉等待與重複畫面;segments 的 narration 依序串起來就是 narration.txt;最後一段之後接 result_screen。
8. 下面是使用者的影片指令原文。配音、背景音樂、音效與成片由後續步驟處理,這一段只做分析、旁白與剪輯計畫,但計畫要照指令的要求安排(前三秒、節奏、結尾)。

=== 使用者的影片指令(原文)===
${st.instructions.text}
`;
}
function editPrompt(st, narr, audio) {
  const r = st.recording, tg = st.target;
  const list = audio?.comfy ? [audio.bgm ? `- audio/${audio.bgm.file}:背景音樂(${audio.bgm.tags},${audio.bgm.duration} 秒)` : null, ...(audio.sfx ?? []).map(s => `- audio/${s.file}:音效「${s.name}」(${s.prompt},${s.duration} 秒)`)].filter(Boolean).join('\n') : '- 沒有背景音樂與音效(ComfyUI 不可用):不要自己合成或下載,成片只有旁白與錄影原聲(原聲要壓低)';
  return `STAGE: edit
你在同一個專用工作目錄裡(目前目錄)。這是「Codex 實況」短影音的第二段:依旁白節奏剪輯、混音,做出成片。
${RULES(r.ext)}
4. 不要改或刪除:edit-plan.json、narration.txt、narration.wav、narration.json、audio/ 裡的檔案。
5. 素材:
- recording${r.ext}:原始錄影(${r.duration} 秒、${r.width}×${r.height})
- edit-plan.json:你在第一段寫的剪輯計畫(照它剪;時間是原始錄影的秒數)
- narration.wav:整段旁白(${narr.duration} 秒,同一個聲音、連續生成),整段照原樣放,不要切開重排、不要變速、不要加停頓;narration.json 有每一句在 narration.wav 裡的起訖秒數(timing 是 estimated 時為依字數估計,必要時自己聽 / 看波形微調),讓畫面配合旁白節奏剪輯
${list}
6. 成片 ./final.mp4:1080×1920(9:16)、30 fps、H.264 yuv420p、AAC 48 kHz 立體聲、加 -movflags +faststart;長度要符合指令(目標 ${tg.min ? `${tg.min}–` : '≤ '}${tg.max} 秒,= 旁白長度 + 結尾結算畫面)。
   - 遊戲畫面直接滿版:錄影是橫式時照指令處理(例如裁切或放大,保留分數區與重要操作介面);不要加外框、模糊背景、字幕、標題或額外的分數統計卡(除非下面的指令要求)。
   - 混音:旁白最優先、全程清楚;背景音樂與音效明顯比旁白小(例如背景音樂比旁白低 18 dB 以上,說話時再壓低),不能蓋過旁白;錄影原聲若保留要壓低。
   - 結尾直接用 edit-plan.json 的 result_screen(實際結算畫面)。
7. ./caption.md:照指令寫貼文介紹與 Hashtag;內容只能用錄影裡真的發生的事與分數,不可捏造。旁白是 AI 合成的,貼文要有一行「本片配音為 AI 合成語音」。
8. 下面是使用者的影片指令原文。配音已由 narration.wav 提供:指令裡指定的配音引擎、聲線由前一步處理,不要自己生成或替換配音。

=== 使用者的影片指令(原文)===
${st.instructions.text}
`;
}

// ---------- 第一段產出驗證 ----------
const norm = (s) => String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '');
const toAscii = (s) => String(s ?? '').replace(/[０-９．]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFEE0));
const digits = (s) => toAscii(s).replace(/[,，\s]/g, '').match(/\d+(?:\.\d+)?/g) ?? [];
// 旁白裡的分數:後面接 分 / 點 / 萬 / 千 / k 的數字(「第 120 關」「前 3 秒」「2026 年」不算)
// 數字正規化:1.2萬 → 12000、3千 / 3k → 3000、1,200 → 1200
const numVal = (n, unit) => { const v = Number(n) * ({ 萬: 10000, 千: 1000, k: 1000, K: 1000 }[unit] ?? 1); return String(Math.round(v * 100) / 100); };
// 不是分數的用法(先拿掉):序數、時間、日期、量詞、血量、畫質 / 解析度
const NON_SCORE = /第\s*\d+(?:\.\d+)?\s*[關層級回章局波輪次名集天代季場條隻個]?|\d+(?:\.\d+)?\s*(?:分鐘|分半|小時|秒|天|年|月|日|號|週|周|歲|次|個|人|隻|條|顆|格|幀|[fF][pP][sS]|[pP](?![a-zA-Z])|%|％|倍|元|塊|關|層|級|回|局|波|輪|下|連|名|位|樓|代|命|滴|血|點(?:鐘|多|半|整|血|生命|體力|傷害|攻擊)|[kK]\s*(?:畫質|解析|螢幕|顯示)|[xX×]\d+)/g;
// 旁白裡要核對的分數:去掉非分數用法後剩下的阿拉伯數字(含 萬 / 千 / k 換算)
export const scoreNums = (s) => { const t = toAscii(s).replace(/(\d)[,，](?=\d{3})/g, '$1').replace(NON_SCORE, ' '); return [...t.matchAll(/(\d+(?:\.\d+)?)\s*(萬|千|[kK])?/g)].map((m) => numVal(m[1], m[2])); };
const valNums = (v) => { const t = toAscii(v).replace(/(\d)[,，](?=\d{3})/g, '$1'); return [...t.matchAll(/(\d+(?:\.\d+)?)\s*(萬|千|[kK])?/g)].map((m) => numVal(m[1], m[2])); };
export function validatePlan(ws, recDuration) {
  const errs = [];
  const nf = join(ws, 'narration.txt'), pf = join(ws, 'edit-plan.json');
  if (!existsSync(nf)) errs.push('缺 narration.txt');
  if (!existsSync(pf)) errs.push('缺 edit-plan.json');
  if (errs.length) return { ok: false, errors: errs };
  const narration = readFileSync(nf, 'utf8').trim();
  if (!narration) errs.push('narration.txt 是空的');
  let plan; try { plan = JSON.parse(readFileSync(pf, 'utf8')); } catch (e) { return { ok: false, errors: [`edit-plan.json 不是 JSON:${e.message}`] }; }
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  const inRange = (x) => num(x) && x >= 0 && x <= recDuration + 0.05;
  const segs = plan?.segments;
  if (!Array.isArray(segs) || !segs.length) errs.push('segments 要是非空陣列');
  else segs.forEach((s, i) => {
    const w = `segments[${i}]`;
    if (!inRange(s?.in) || !inRange(s?.out)) errs.push(`${w} 的 in / out 要是 0 到 ${recDuration} 秒(錄影長度)內的數字(收到 ${s?.in} / ${s?.out})`);
    else if (!(s.out > s.in)) errs.push(`${w} 的 out 要大於 in`);
    if (typeof s?.narration !== 'string' || !s.narration.trim()) errs.push(`${w} 缺 narration`);
    else if (!norm(narration).includes(norm(s.narration))) errs.push(`${w} 的 narration 不在 narration.txt 裡`);
    if (typeof s?.event !== 'string' || !s.event.trim()) errs.push(`${w} 缺 event`);
    if (!(s?.score === null || s?.score === undefined || typeof s.score === 'string' || num(s.score))) errs.push(`${w} 的 score 要是字串或 null`);
  });
  const scores = plan?.scores;
  if (!Array.isArray(scores)) errs.push('scores 要是陣列(沒有分數就 [])');
  else scores.forEach((s, i) => {
    if (!inRange(s?.t)) errs.push(`scores[${i}].t 要在 0 到 ${recDuration} 秒內(收到 ${s?.t})`);
    if (!(typeof s?.value === 'string' || num(s?.value)) || !String(s.value).trim()) errs.push(`scores[${i}].value 要有值`);
  });
  const rs = plan?.result_screen;
  if (!rs || !inRange(rs.in) || !inRange(rs.out) || !(rs.out > rs.in)) errs.push(`result_screen 要有 in < out,都在 0 到 ${recDuration} 秒內`);
  // 旁白裡的阿拉伯數字(序數、時間、量詞、血量、畫質等非分數用法除外)都要有可核對的分數時間點
  if (!errs.length) {
    const known = new Set([...(scores ?? []).flatMap(s => valNums(s.value)), ...valNums(rs.score)]);
    const missing = [...new Set(scoreNums(narration))].filter(d => !known.has(d));
    if (missing.length) errs.push(`旁白提到的分數 ${missing.join('、')} 沒有對應的 scores 時間點(不能核對,可能是捏造)`);
    // 中文數字的分數無法核對:「三百五十分」這類(三分球、一分一秒、百分百、十分好看、分鐘 / 分差 等不算)
    if (/[零〇一二三四五六七八九十百千萬兩]{2,}\s*分(?![鐘球半之差享析開數秒心別配])|[零〇一二三四五六七八九兩][十百千萬]\s*分(?![鐘球半之差享析開數秒心別配])/.test(narration.replace(/百分百|一分一秒|百分之|萬分|十分|部分|幾分|分分秒秒/g, ''))) errs.push('旁白的分數要用阿拉伯數字寫(中文數字無法核對)');
  }
  if (errs.length) return { ok: false, errors: errs };
  const used = segs.reduce((a, s) => a + (s.out - s.in), 0);
  return { ok: true, narration_chars: [...norm(narration)].length, segments: segs.length, cut_seconds: r3(used), result_screen: rs,
    scores: scores.map(s => ({ t: s.t, value: String(s.value), where: s.where ?? null })), hook: plan.hook ?? null };
}

// ---------- Codex 執行 ----------
async function stage(kind, f) {
  const p = paths(f.job), st = loadState(p);
  if (!f.run) die('缺 --run <派工 id>', 2);
  const timeout = Number(f.timeout ?? (kind === 'analyze' ? 1200 : 1800));
  if (!(timeout > 0 && timeout <= 3600)) die('--timeout 要是 1–3600 秒', 2);
  if (kind === 'edit') {
    if (!st.analyze?.ok) die('第一段(analyze)還沒成功', 2);
    if (!existsSync(join(p.ws, 'narration.wav')) || !st.narrate) die('還沒配音(narrate)', 2);
    if (!st.audio) die('還沒處理配樂音效(audio;ComfyUI 不可用也要跑,會記 comfy:false)', 2);
    if (st.edit?.ok) die('第二段已經成功過:要重做請刪掉 <job> 重新開始(避免重複花額度)', 2);
  } else if (st.analyze?.ok) die('第一段已經成功過:要重做請刪掉 <job> 重新開始(避免重複花額度)', 2);
  let mode; try { mode = codexLib.loginMode(); } catch (e) { die(e.message, 2); }
  if (mode !== 'chatgpt') die(codexLib.NOT_CHATGPT(mode), 2);

  // 這一段的輸出先刪掉,才不會把上一輪(逾時、失敗)留下的檔當成這次的成果
  for (const n of kind === 'analyze' ? ['narration.txt', 'edit-plan.json'] : ['final.mp4', 'caption.md']) rmSync(join(p.ws, n), { force: true });
  const ledger = resolve(f.ledger ?? defaultLedger()), uid = randomUUID(), t0 = Date.now();
  if (ledger === resolve(p.job) || ledger.startsWith(resolve(p.job) + sep)) die('--ledger 不能放在 <job> 裡(會被當成 Codex 寫出工作目錄)', 2);
  const before = listOutside(p);
  appendJsonItem(ledger, { uid, kind: `live-${kind}`, run: f.run, job: basename(p.job), at: new Date().toISOString(), status: 'pending', usage: null, seconds: null });
  const finish = (status, usage) => { base.seconds = Math.round((Date.now() - t0) / 1000); try { updateJsonItems(ledger, (items) => { const e = items.find(x => x.uid === uid); if (!e) return 0; Object.assign(e, { status, usage: usage ?? null, seconds: Math.round((Date.now() - t0) / 1000) }); return 1; }); } catch { /* 記帳失敗不影響結果 */ } base.ledger = ledgerSummary(ledger); };
  const base = { stage: kind, usage: null, seconds: null, ledger: null };

  const narr = kind === 'edit' ? JSON.parse(readFileSync(join(p.ws, 'narration.json'), 'utf8')) : null;
  const input = kind === 'analyze' ? analyzePrompt(st) : editPrompt(st, narr, st.audio);
  const expected = kind === 'edit' ? { ...st.analyze.hashes, ...(st.narrate?.hashes ?? {}), ...(st.audioHashes ?? {}), [`recording${st.recording.ext}`]: st.recording.sha256, 'INSTRUCTIONS.md': createHash('sha256').update(st.instructions.text + '\n').digest('hex') } : null;
  const guard = kind === 'edit' ? guardFiles(p.ws, expected) : null;
  if (guard) { const pre = guard(); if (pre.length) { st.stopped = `第二段開始前輸入檔已和先前階段不同:${pre.join(', ')}`; saveState(p, st); die(st.stopped, 1); } }
  let violation = null;
  const r = await codexLib.runCodexWorkspace({ input, cwd: p.ws, timeoutSec: timeout,
    onAbort: () => { finish('被中止'); st.stopped = `${kind} 被中止`; saveState(p, st); },
    onEvent: (e) => { if (violation) return 'stop'; const v = checkEvent(e, p.ws); if (v) { violation = v; return 'stop'; } return null; } });
  if (r.spawnError) { finish('跑不了 codex'); die(`跑不了 codex:${r.spawnError.message}`, 3); }
  // 檢查程式自己出錯時 codex.mjs 會停掉 Codex(r.stopped),這裡也要當違規,不能收下中途的產出
  if (r.stopped && !violation) violation = { type: 'checker', detail: '事件檢查出錯,已中止 Codex' };
  const ev = codexLib.parseEvents(r.out);
  const afterAll = listOutside(p);
  const diff = [...afterAll.filter(x => !before.includes(x)), ...before.filter(x => !afterAll.includes(x))].map(x => x.split('|')[0]);
  if (!violation && diff.length) violation = { type: 'filesystem', detail: `工作目錄外有變動:${[...new Set(diff)].slice(0, 10).join(', ')}` };
  // 錄影複本與指令要和 prepare 時一樣(兩段都檢查)
  if (!violation) { const bad = inputsChanged(p, st); if (bad.length) violation = { type: 'filesystem', detail: `改了輸入檔:${bad.join(', ')}` }; }
  const usage = ev.usage; base.usage = usage;
  if (violation) {
    finish('違規', usage);
    st.stopped = `Codex 違規(${violation.type}):${codexLib.redactSecrets(violation.detail).slice(0, 300)}`; saveState(p, st);
    die(st.stopped, 7, { ...base, violation: { type: violation.type, detail: codexLib.redactSecrets(violation.detail).slice(0, 300) } });
  }
  if (guard) { const changed = guard(); if (changed.length) { finish('改了輸入', usage); st.stopped = `第二段改了輸入檔:${changed.join(', ')}`; saveState(p, st); die(st.stopped, 1, base); } }
  if (r.timedOut) { finish('逾時', usage); die(`Codex ${kind} 超過 ${timeout} 秒,已殺掉程序群組`, 4, base); }
  const errors = ev.errors.map(e => codexLib.scrubPaths(e).slice(0, 300));
  const quota = errors.some(e => codexLib.QUOTA_RE.test(e));

  if (kind === 'analyze') {
    const v = validatePlan(p.ws, st.recording.duration);
    if (!existsSync(join(p.ws, 'narration.txt')) && !existsSync(join(p.ws, 'edit-plan.json'))) { finish(quota ? '額度上限' : '沒有產出', usage); die(`Codex 沒有產出 narration.txt / edit-plan.json(結束碼 ${r.code})${errors.length ? ':' + errors.join(';') : ''}`, 3, { ...base, quota, errors }); }
    if (!v.ok) { finish('產出不合格', usage); st.analyze = { ok: false, errors: v.errors }; saveState(p, st); die(`第一段產出不合格:${v.errors.join(';')}`, 1, { ...base, errors: v.errors }); }
    finish('ok', usage);
    st.analyze = { ok: true, at: new Date().toISOString(), hashes: { 'narration.txt': sha(join(p.ws, 'narration.txt')), 'edit-plan.json': sha(join(p.ws, 'edit-plan.json')) } };
    saveState(p, st);
    return { ok: true, ...base, plan: v, reply: codexLib.redactSecrets(r.reply).slice(0, 300) };
  }
  // edit:輸入不能被改、要有成片
  const fin = join(p.ws, 'final.mp4'), cap = join(p.ws, 'caption.md');
  if (!existsSync(fin) || !existsSync(cap)) { finish(quota ? '額度上限' : '沒有產出', usage); die(`Codex 沒有產出${existsSync(fin) ? '' : ' final.mp4'}${existsSync(cap) ? '' : ' caption.md'}(結束碼 ${r.code})${errors.length ? ':' + errors.join(';') : ''}`, 3, { ...base, quota, errors }); }
  finish('ok', usage);
  const out = finalize(p, st, fin, cap);
  st.edit = { ok: true, at: new Date().toISOString() }; saveState(p, st);
  return { ok: true, ...base, deliver: out, reply: codexLib.redactSecrets(r.reply).slice(0, 300) };
}
function inputsChanged(p, st) {
  const bad = [];
  const rec = join(p.ws, `recording${st.recording.ext}`);
  if (!existsSync(rec) || sha(rec) !== st.recording.sha256) bad.push(basename(rec));
  const ins = join(p.ws, 'INSTRUCTIONS.md');
  if (!existsSync(ins) || sha(ins) !== createHash('sha256').update(st.instructions.text + '\n').digest('hex')) bad.push('INSTRUCTIONS.md');
  return bad;
}
// 第二段不能動的檔:錄影複本、指令、第一段產出、配音、配樂音效
function guardFiles(ws, expected) {
  // 只列有記下雜湊的檔(recording.json 這類 Codex 自己產生的檔不算輸入)
  const list = ['INSTRUCTIONS.md', 'narration.txt', 'edit-plan.json', 'narration.wav', 'narration.json', ...Object.keys(expected).filter(n => /^recording\./.test(n)),
    ...(existsSync(join(ws, 'audio')) ? readdirSync(join(ws, 'audio')).map(n => `audio/${n}`) : [])];
  // 基準用各階段當時記下的雜湊(analyze / narrate / audio),不用 edit 開始時磁碟上的內容(上次逾時的 edit 可能已改過)
  const h = Object.fromEntries(list.map(n => [n, expected[n] ?? null]));
  // 結束時也重新列 audio/:Codex 新增的檔(expected 沒有的)也算改了輸入
  return () => [...list.filter(n => !h[n] || !existsSync(join(ws, n)) || sha(join(ws, n)) !== h[n]),
    ...(existsSync(join(ws, 'audio')) ? readdirSync(join(ws, 'audio')).map(n => `audio/${n}`).filter(n => !(n in expected)) : [])];
}
// Codex 的 final.mp4 → 交付:音訊兩階段響度正規化到 −14 LUFS(沿用 _mix.mjs)、faststart;影像符合規格就直接複製,否則只轉 30 fps / yuv420p / H.264(不縮放)
function finalize(p, st, fin, cap) {
  const pr = probe(fin);
  if (!pr.hasVideo) die('Codex 的 final.mp4 沒有影像', 1);
  if (!pr.hasAudio) die('Codex 的 final.mp4 沒有音軌', 1);
  if (pr.width !== 1080 || pr.height !== 1920) die(`Codex 的 final.mp4 是 ${pr.width}×${pr.height},不是 1080×1920(kit 不替它縮放或加框)`, 1, { probe: pr });
  mkdirSync(p.deliver, { recursive: true });
  const runFf = (cmd, argv, label) => run(cmd, argv, label);
  const ln = measureLoudness(fin, runFf).ln;
  const vOk = pr.vcodec === 'h264' && pr.pixFmt === 'yuv420p' && Math.abs(pr.fps - 30) < 0.01;
  const out = join(p.deliver, 'final.mp4');
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', fin, '-filter_complex', loudnormFilter(ln, '[0:a]', '[a]'), '-map', '0:v:0', '-map', '[a]',
    ...(vOk ? ['-c:v', 'copy'] : ['-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium']),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], '響度正規化');
  for (const n of ['caption.md', 'edit-plan.json', 'narration.txt']) copyFileSync(join(p.ws, n), join(p.deliver, n));
  // 旁白一律是 AI 合成(BlueMagpie 另含官方浮水印):caption 沒有「AI 合成語音」就由 kit 補一行
  const capOut = join(p.deliver, 'caption.md'), capText = readFileSync(capOut, 'utf8');
  // 交付前掃 caption / 旁白:本機路徑、私鑰、token 樣式 → 不交付
  for (const [name, txt] of [['caption.md', capText], ['narration.txt', existsSync(join(p.ws, 'narration.txt')) ? readFileSync(join(p.ws, 'narration.txt'), 'utf8') : '']]) {
    if (/\/Users\/|\/home\/|\b(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|\b192\.168\.\d{1,3}\.\d{1,3}\b|\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|EAA[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/.test(txt) || txt.includes(homedir())) { rmSync(p.deliver, { recursive: true, force: true }); die(`${name} 含本機路徑或秘密樣式,不交付`, 1); }
  }
  const labelAdded = !/AI\s*合成語音/.test(capText);
  if (labelAdded) writeFileSync(capOut, capText.replace(/\s*$/, '') + '\n\n(本片配音為 AI 合成語音)\n');
  return { final: out, caption: capOut, caption_label_added: labelAdded, video: vOk ? '直接複製' : `重新編碼(原 ${pr.vcodec} ${pr.pixFmt} ${pr.fps} fps)`, codex_probe: pr };
}

// ---------- 配音(依 voice.json 的 engine 分派)----------
// 加新引擎 = 在 NARRATORS 加一個函式:回傳 { parts:[{text,file,duration}] }(kit 以固定間隔接成一段)
// 或 { wav, sentences:[{i,text,start,end}], timing }(引擎自己一次生成整段);其他步驟不用改。
export function splitNarration(text, max = 80) {
  const clean = String(text).replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  const sentences = clean.match(/[^。！？!?；;]+[。！？!?；;」』”]*|[^。！？!?；;]+$/g) ?? [];
  const out = [];
  for (let s of sentences.map(x => x.trim()).filter(Boolean)) {
    while ([...s].length > max) {   // 太長:在 max 以內最後一個逗號切,沒有就硬切
      const chars = [...s], head = chars.slice(0, max).join('');
      const k = Math.max(head.lastIndexOf('，'), head.lastIndexOf(','), head.lastIndexOf('、'));
      const cut = k > 10 ? k + 1 : max;
      out.push(chars.slice(0, cut).join('').trim()); s = chars.slice(cut).join('').trim();
    }
    if (s) out.push(s);
  }
  return out;
}
const GAP = 0.12; // 句與句之間的固定間隔(秒):整段連續、不隨畫面停頓
const NARRATORS = {
  // Qwen3-TTS 聲音設計(motion-video-kit tts.mjs --voice-profile):逐句以同一個聲音設定與 seed 生成,再以固定 0.12 秒間隔接成一整段
  qwen3({ text, profile, tmp, allowBad }) {
    const chunks = splitNarration(text);
    if (!chunks.length) die('narration.txt 沒有可念的內容', 1);
    const scenes = []; for (let i = 0; i < chunks.length; i += 8) scenes.push({ headline: [['旁白', '']], lines: chunks.slice(i, i + 8) });
    if (scenes.length > 40) die(`旁白太長(${chunks.length} 句)`, 1);
    const sb = join(tmp, 'narration-storyboard.json'); writeFileSync(sb, JSON.stringify({ scenes }, null, 1));
    const ttsDir = join(tmp, 'tts');
    const r = spawnSync('node', [join(MVK, 'scripts', 'tts.mjs'), sb, ttsDir, '--voice-profile', profile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    // 結束碼 1 = 有句子重生 2 次仍不合格(tts.json 已寫):加 --allow-bad-tts 時照用,回報 badTts
    const badOk = r.status === 1 && allowBad && existsSync(join(ttsDir, 'tts.json'));
    if (r.status !== 0 && !badOk) die(`tts.mjs 結束碼 ${r.status}${r.status === 1 ? '(有句子不合格;可加 --allow-bad-tts 照做,結果算 ISSUES)' : ''}:${(r.stderr || '').trim().split('\n').slice(-3).join(' ')}`, r.status === 4 ? 4 : r.status === 5 ? 5 : r.status === 2 ? 2 : 1);
    const list = JSON.parse(readFileSync(join(ttsDir, 'tts.json'), 'utf8'));
    return { badTts: list.filter(x => !x.ok).map(x => ({ i: x.i, text: x.text, duration: x.duration, maxVolume: x.maxVolume })), parts: list.map(x => ({ text: x.text, file: join(ttsDir, x.file), duration: x.duration })), meta: JSON.parse(readFileSync(join(ttsDir, 'tts-voice.json'), 'utf8')) };
  },
  // BlueMagpie-TTS V2(獨立 HTTP 服務,motion-video-kit bluemagpie.mjs):整篇一次送出(不逐句、不拼接),固定 seed 維持聲線;
  // 句子起訖依字數比例估計(timing: estimated,只給 Codex 對節奏用)。輸出含官方浮水印 → 成品要標示「AI 合成語音」。
  bluemagpie({ text, profile, tmp }) {
    const vp = JSON.parse(readFileSync(profile, 'utf8'));
    const bad = [];
    if (!(Number.isInteger(vp.seed) && vp.seed >= 1 && vp.seed <= 4294967295)) bad.push('seed');
    if (!(typeof vp.rate === 'number' && vp.rate >= 0.5 && vp.rate <= 2)) bad.push('rate');
    if (![16000, 24000, 44100, 48000].includes(vp.sampleRate)) bad.push('sampleRate');
    if (bad.length) die(`bluemagpie 聲音設定檔的 ${bad.join('、')} 不合格`, 2);
    const whole = String(text).replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    if (!whole) die('narration.txt 沒有可念的內容', 1);
    const tf = join(tmp, 'narration-input.txt'); writeFileSync(tf, whole);
    const raw = join(tmp, 'bluemagpie.wav');
    const r = spawnSync('node', [join(MVK, 'scripts', 'bluemagpie.mjs'), 'tts', '--text-file', tf, '--out', raw, '--seed', String(vp.seed), '--rate', String(vp.rate), '--sample-rate', String(vp.sampleRate), '--timeout', '300'], { encoding: 'utf8', timeout: 360000, killSignal: 'SIGKILL' });
    if (r.status !== 0) die(`BlueMagpie 失敗(結束碼 ${r.status}):${(r.stderr || '').trim().split('\n').pop()}`, [2, 4, 5].includes(r.status) ? r.status : 1);
    const wav = join(tmp, 'bluemagpie-48k.wav');
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-ar', '48000', '-ac', '1', wav], '旁白轉檔');
    const dur = probe(wav).duration;
    const mv = Number((/max_volume:\s*(-?[\d.]+) dB/.exec(spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr) ?? [])[1] ?? -91);
    if (!(dur > 0.5 && mv > -30)) die(`BlueMagpie 旁白不合格(${dur} 秒、max ${mv} dB)`, 1);
    const chunks = splitNarration(whole), w = chunks.map(c => [...norm(c)].length || 1), tot = w.reduce((a, b) => a + b, 0);
    let acc = 0; const sentences = chunks.map((c, i) => { const s0 = dur * acc / tot; acc += w[i]; return { i: i + 1, text: c, start: r3(s0), end: r3(dur * acc / tot) }; });
    return { wav, sentences, timing: 'estimated', meta: { engine: 'bluemagpie', seed: vp.seed, rate: vp.rate, sampleRate: vp.sampleRate, maxVolume: mv, aiVoiceLabel: '成品要標示「AI 合成語音」(BlueMagpie 輸出含官方浮水印)' } };
  },
};
function narrate(f) {
  const p = paths(f.job), st = loadState(p);
  if (!st.analyze?.ok) die('第一段(analyze)還沒成功', 2);
  if (!f['voice-profile']) die('缺 --voice-profile <voice.json>(社群的聲音設定檔)', 2);
  const vpPath = resolve(f['voice-profile']);
  let vp; try { vp = JSON.parse(readFileSync(vpPath, 'utf8')); } catch (e) { die(`讀不到聲音設定檔 ${vpPath}:${e.message}`, 2); }
  const fn = NARRATORS[vp.engine];
  if (!fn) die(`聲音設定檔的 engine「${vp.engine}」還不支援(可用:${Object.keys(NARRATORS).join('、')});要在 codex-live.mjs 的 NARRATORS 加分派與對應 workflow`, 2);
  if (sha(join(p.ws, 'narration.txt')) !== st.analyze.hashes['narration.txt']) die('narration.txt 在第一段之後被改過', 1);
  const text = readFileSync(join(p.ws, 'narration.txt'), 'utf8');
  const tmp = join(p.work, 'tts'); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const res = fn({ text, profile: vpPath, tmp, allowBad: !!f['allow-bad-tts'] }), meta = res.meta;
  const wav = join(p.ws, 'narration.wav');
  let sentences, timing;
  if (res.wav) { copyFileSync(res.wav, wav); sentences = res.sentences; timing = res.timing ?? 'measured'; }
  else {
    // 接成一整段:48 kHz 單聲道,句間固定 GAP 秒
    const parts = res.parts, args = ['-hide_banner', '-loglevel', 'error', '-y']; const fc = [];
    parts.forEach((x, i) => { args.push('-i', x.file); fc.push(`[${i}:a]aresample=48000,aformat=channel_layouts=mono${i < parts.length - 1 ? `,apad=pad_dur=${GAP}` : ''}[p${i}]`); });
    fc.push(`${parts.map((_, i) => `[p${i}]`).join('')}concat=n=${parts.length}:v=0:a=1[out]`);
    run('ffmpeg', [...args, '-filter_complex', fc.join(';'), '-map', '[out]', '-ar', '48000', '-ac', '1', wav], '旁白接檔');
    let t = 0; sentences = parts.map((x, i) => { const s = { i: i + 1, text: x.text, start: r3(t), end: r3(t + x.duration) }; t += x.duration + (i < parts.length - 1 ? GAP : 0); return s; });
    timing = 'measured';
  }
  const duration = probe(wav).duration;
  const nj = { engine: vp.engine, profile: { path: vpPath, sha256: sha(vpPath) }, duration, timing, ...(res.wav ? {} : { gap: GAP }), sentences };
  writeFileSync(join(p.ws, 'narration.json'), JSON.stringify({ duration, timing, sentences }, null, 1));
  // 重新配音後舊的配樂 / 音效長度不再對應:清掉,edit 會要求先重跑 audio
  if (st.audio) { delete st.audio; delete st.audioHashes; rmSync(join(p.ws, 'audio'), { recursive: true, force: true }); }
  st.narrate = { ...nj, voice: meta, at: new Date().toISOString(), hashes: { 'narration.wav': sha(wav), 'narration.json': sha(join(p.ws, 'narration.json')) } }; saveState(p, st);
  const range = allowedRange(st.target);
  const warn = duration > range.hi ? `旁白 ${duration} 秒已超過目標上限 ${st.target.max} 秒` : null;
  const badTts = res.badTts?.length ? res.badTts : null;
  if (badTts) { st.narrate.badTts = badTts; saveState(p, st); }
  return { ok: true, narration: wav, ...nj, ...(badTts ? { badTts } : {}), modelMismatch: meta?.modelMismatch ?? null, ...(meta?.aiVoiceLabel ? { aiVoiceLabel: meta.aiVoiceLabel } : {}), ...(warn ? { warning: warn } : {}) };
}

// ---------- 配樂與音效(ComfyUI)----------
function audio(f) {
  const p = paths(f.job), st = loadState(p);
  if (!st.narrate) die('還沒配音(narrate):配樂長度依旁白長度', 2);
  // 舊的配樂紀錄跟檔案一起清掉:這次中途失敗時 edit 會要求重跑 audio,不會拿到不存在的檔
  const dir = join(p.ws, 'audio'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  if (st.audio || st.audioHashes) { delete st.audio; delete st.audioHashes; saveState(p, st); }
  const save = (a) => { writeFileSync(join(dir, 'audio.json'), JSON.stringify(a, null, 1)); st.audio = a; st.audioHashes = Object.fromEntries(readdirSync(dir).map(n => [`audio/${n}`, sha(join(dir, n))])); saveState(p, st); return { ok: true, ...a }; };
  if (f['no-comfy']) return save({ comfy: false, reason: '派工指定不用 ComfyUI', bgm: null, sfx: [] });
  if (!f.spec) die('缺 --spec <audio-spec.json>(或 --no-comfy)', 2);
  let spec; try { spec = JSON.parse(readFileSync(f.spec, 'utf8')); } catch (e) { die(`讀不到 spec:${e.message}`, 2); }
  const sfxSpec = spec.sfx ?? [];
  if (!spec.bgm || typeof spec.bgm.tags !== 'string') die('spec.bgm 要有 tags(英文曲風)、bpm、timesignature、keyscale', 2);
  if (!Array.isArray(sfxSpec) || sfxSpec.length < 2 || sfxSpec.length > 4) die('spec.sfx 要有 2–4 個', 2);
  for (const s of sfxSpec) if (!/^[a-z0-9][a-z0-9-]*$/.test(s?.name ?? '') || typeof s.prompt !== 'string' || !(s.seconds > 0 && s.seconds <= 8)) die('每個 sfx 要有 name(小寫英數 -)、prompt(英文)、seconds(0–8)', 2);
  const comfy = join(GAK, 'scripts', 'comfy.mjs'), audioJs = join(GAK, 'scripts', 'audio.mjs');
  const ck = spawnSync('node', [comfy, 'check'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000 });
  if (ck.status !== 0) return save({ comfy: false, reason: `comfy.mjs check 結束碼 ${ck.status}:${(ck.stderr || '').trim().split('\n').pop()}`, bgm: null, sfx: [] });
  const c = JSON.parse(ck.stdout), d = c.defaults ?? {}, wa = c.workflows_available ?? {};
  const raw = join(p.work, 'audio-raw'); mkdirSync(raw, { recursive: true });
  const issues = [];
  const gen = (wf, name, sets, timeout) => {
    const r = spawnSync('node', [comfy, 'run', join(GAK, 'workflows', `${wf}.json`), '--out', raw, '--name', name, ...sets.flatMap(x => ['--set', x]), '--timeout', String(timeout), '--queue-timeout', '90'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) { issues.push(`${name}:comfy.mjs 結束碼 ${r.status} ${(r.stderr || '').trim().split('\n').pop()}`); return null; }
    try { return JSON.parse(r.stdout.trim().split('\n').pop()).files.find(x => x.kind === 'audio')?.file ?? null; } catch { issues.push(`${name}:comfy.mjs 輸出看不懂`); return null; }
  };
  const proc = (file, type, dur, name) => {
    const r = spawnSync('node', [audioJs, 'process', file, '--type', type, '--duration', String(dur), '--out', dir, '--name', name], { encoding: 'utf8' });
    if (r.status !== 0) { issues.push(`${name}:audio.mjs ${(r.stderr || '').trim().split('\n').pop()}`); return null; }
    const j = JSON.parse(r.stdout); rmSync(join(dir, `${name}.ogg`), { force: true });
    return { file: `${name}.m4a`, duration: j.durationSec, lufs: j.lufs };
  };
  const seed = () => 1 + Math.floor(Math.random() * 2147483646);
  let bgm = null;
  if (!wa['ace-step-bgm']) issues.push('ace-step-bgm 不可用');
  else {
    const want = Math.ceil(st.narrate.duration + 5), s = seed();
    const f1 = gen('ace-step-bgm', 'bgm', [`ckpt=${d.bgm_ckpt}`, `tags=${spec.bgm.tags}`, 'lyrics=[instrumental]', `seconds=${want}`, `bpm=${spec.bgm.bpm ?? 110}`, `timesignature=${spec.bgm.timesignature ?? 4}`, `keyscale=${spec.bgm.keyscale ?? 'C major'}`, `seed=${s}`, 'steps=8', 'cfg=1', 'shift=3', 'sampler=euler', 'scheduler=simple'], 300);
    if (f1) { const dur = Math.min(want, Math.floor(probe(f1).duration)); const o = dur >= 1 ? proc(f1, 'bgm', dur, 'bgm') : null; if (o) bgm = { ...o, tags: spec.bgm.tags, seed: s, model: d.bgm_ckpt }; }
  }
  const sfx = [];
  if (!wa['stable-audio-sfx']) issues.push('stable-audio-sfx 不可用');
  else for (const x of sfxSpec) {
    const s = seed();
    const f1 = gen('stable-audio-sfx', `sfx-${x.name}`, [`ckpt=${d.sfx_ckpt}`, `clip=${d.sfx_clip}`, `prompt=${x.prompt}`, 'negative=music, speech, voice, singing', `seconds=${Math.ceil(x.seconds + 1)}`, `seed=${s}`, 'steps=50', 'cfg=6', 'sampler=dpmpp_3m_sde_gpu', 'scheduler=exponential'], 240);
    if (f1) { const o = proc(f1, 'sfx', Math.min(x.seconds, probe(f1).duration), `sfx-${x.name}`); if (o) sfx.push({ ...o, name: x.name, prompt: x.prompt, seed: s, model: d.sfx_ckpt }); }
  }
  rmSync(raw, { recursive: true, force: true });
  return save({ comfy: true, bgm, sfx, issues });
}

// ---------- 驗證 ----------
function verify(f) {
  const p = paths(f.job), st = loadState(p);
  const fin = join(p.deliver, 'final.mp4');
  if (!existsSync(fin)) die(`找不到 ${fin}:先跑 edit`, 2);
  const failures = [];
  const pr = probe(fin), ld = pr.hasAudio ? loudness(fin) : { lufs: null, truePeak: null };
  const range = allowedRange(st.target);
  if (pr.width !== 1080 || pr.height !== 1920) failures.push(`解析度 ${pr.width}x${pr.height}(應為 1080x1920)`);
  if (Math.abs(pr.fps - 30) > 0.01) failures.push(`fps ${pr.fps}`);
  if (pr.vcodec !== 'h264') failures.push(`vcodec ${pr.vcodec}`);
  if (pr.pixFmt !== 'yuv420p') failures.push(`pix_fmt ${pr.pixFmt}`);
  if (!pr.hasAudio) failures.push('沒有音軌');
  else { if (pr.acodec !== 'aac') failures.push(`acodec ${pr.acodec}`); if (pr.sampleRate !== 48000) failures.push(`sampleRate ${pr.sampleRate}`); }
  const fs_ = faststart(fin); if (!fs_) failures.push('沒有 faststart');
  if (!(pr.duration >= range.lo && pr.duration <= range.hi)) failures.push(`長度 ${pr.duration} 秒不在指令範圍 ${range.lo}–${range.hi} 秒(${st.target.source})`);
  if (ld.lufs === null || ld.lufs < -15 || ld.lufs > -13) failures.push(`響度 ${ld.lufs} LUFS`);
  if (ld.truePeak === null || ld.truePeak > -1.0) failures.push(`true peak ${ld.truePeak}`);
  if (st.narrate && pr.duration < st.narrate.duration - 0.3) failures.push(`成片 ${pr.duration} 秒比旁白 ${st.narrate.duration} 秒短(旁白被截掉)`);
  // 原始錄影沒被改
  const recNow = existsSync(st.recording.path) ? sha(st.recording.path) : null;
  if (recNow !== st.recording.sha256) failures.push('原始錄影的 sha256 和 prepare 時不同(或不見了)');
  // 擷圖:成片 6 張(含最後一格)+ 錄影上 edit-plan 宣稱的分數時間點與結算畫面(從原始錄影抽,不信 Codex 的檔)
  const chk = join(p.deliver, 'checks'); rmSync(chk, { recursive: true, force: true }); mkdirSync(chk, { recursive: true });
  const finalFrames = [];
  for (let i = 0; i < 6; i++) { const t = i === 5 ? Math.max(0, pr.duration - 0.2) : r3(0.1 + (pr.duration - 0.3) * i / 5); const o = join(chk, `final-${i + 1}.png`); if (!frame(fin, t, o, pr.duration)) failures.push(`成片 ${r3(t)} 秒擷不到圖`); finalFrames.push({ t: r3(t), file: o }); }
  const plan = JSON.parse(readFileSync(join(p.deliver, 'edit-plan.json'), 'utf8'));
  const src = st.recording.path, srcDur = st.recording.duration;
  const claims = [];
  const grab = (t, o, what) => { if (!frame(src, t, o, srcDur)) failures.push(`${what}:錄影 ${t} 秒擷不到圖,無法核對`); };
  (plan.scores ?? []).forEach((s, i) => { const o = join(chk, `score-${String(i + 1).padStart(2, '0')}.png`); grab(s.t, o, `scores[${i}]`); claims.push({ kind: 'score', t: s.t, value: String(s.value), where: s.where ?? null, file: o }); });
  (plan.segments ?? []).forEach((s, i) => { if (s.score === null || s.score === undefined || !String(s.score).trim()) return; const t = r3((s.in + s.out) / 2); const o = join(chk, `segment-${String(i + 1).padStart(2, '0')}-score.png`); grab(t, o, `segments[${i}]`); claims.push({ kind: 'segment', t, value: String(s.score), event: s.event, file: o }); });
  const rs = plan.result_screen; const rsFile = join(chk, 'result-screen.png'); grab(r3((rs.in + rs.out) / 2), rsFile, 'result_screen');
  claims.push({ kind: 'result_screen', t: r3((rs.in + rs.out) / 2), value: rs.score == null ? null : String(rs.score), file: rsFile, compare_with: finalFrames[5].file });
  const out = { width: pr.width, height: pr.height, fps: pr.fps, vcodec: pr.vcodec, pixFmt: pr.pixFmt, acodec: pr.acodec, sampleRate: pr.sampleRate, faststart: fs_,
    duration: pr.duration, target: st.target, range, lufs: ld.lufs, truePeak: ld.truePeak, narration: st.narrate?.duration ?? null,
    finalFrames, claims, todo: '逐張 Read:final-*.png 滿版、沒有字幕 / 標題 / 外框 / 分數卡;每個 claims 的圖上真的看得到 value(看不到 = 捏造,判 ISSUES);result-screen.png 與 final-6.png 是同一個結算畫面',
    ok: failures.length === 0, ...(failures.length ? { failures } : {}) };
  st.verify = { ok: out.ok, at: new Date().toISOString(), failures }; saveState(p, st);
  return out;
}

// ---------- prepare / validate ----------
function prepare(f) {
  const p = paths(f.job);
  if (!f.recording || !isAbsolute(f.recording)) die('--recording 要是錄影的絕對路徑', 2);
  if (!existsSync(f.recording) || !statSync(f.recording).isFile()) die(`找不到錄影 ${f.recording}`, 2);
  const ext = extname(f.recording).toLowerCase();
  if (!VIDEO_EXT.includes(ext)) die(`錄影副檔名要是 ${VIDEO_EXT.join(' ')}`, 2);
  if (!f.instructions) die('缺 --instructions <指令檔>(社群 persona.md 的「Codex 影片指令」原文)', 2);
  let text; try { text = readFileSync(f.instructions, 'utf8').trim(); } catch (e) { die(`讀不到指令檔:${e.message}`, 2); }
  if (!text) die('指令檔是空的', 2);
  if (existsSync(p.ws)) die(`${p.ws} 已存在:Codex 工作目錄要是新建的空目錄`, 2);
  const pr = probe(f.recording);
  if (!pr.hasVideo || !(pr.duration > 0)) die('錄影沒有影像', 2);
  mkdirSync(join(p.ws, 'tmp'), { recursive: true });
  copyFileSync(f.recording, join(p.ws, `recording${ext}`));
  writeFileSync(join(p.ws, 'INSTRUCTIONS.md'), text + '\n');
  const recSha = sha(f.recording);
  if (sha(join(p.ws, `recording${ext}`)) !== recSha) die('錄影複本雜湊不符(磁碟滿?)', 1);
  const target = targetFromInstructions(text);
  const st = { version: 1, created: new Date().toISOString(), recording: { path: resolve(f.recording), sha256: recSha, ext, ...pr }, instructions: { file: resolve(f.instructions), sha256: createHash('sha256').update(text).digest('hex'), text }, target };
  saveState(p, st);
  return { ok: true, workspace: p.ws, recording: { sha256: recSha, duration: pr.duration, size: `${pr.width}x${pr.height}`, orientation: pr.width > pr.height ? 'landscape' : 'portrait', hasAudio: pr.hasAudio }, target, range: allowedRange(target) };
}
function validate(f) {
  const p = paths(f.job), st = JSON.parse(readFileSync(p.state, 'utf8'));
  const v = validatePlan(p.ws, st.recording.duration);
  if (!v.ok) die(`不合格:${v.errors.join(';')}`, 1, v);
  return v;
}

// ---------- main ----------
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    const f = parseFlags(rest);
    let r;
    if (cmd === 'prepare') r = prepare(f);
    else if (cmd === 'analyze') r = await stage('analyze', f);
    else if (cmd === 'validate') r = validate(f);
    else if (cmd === 'narrate') r = narrate(f);
    else if (cmd === 'audio') r = audio(f);
    else if (cmd === 'edit') r = await stage('edit', f);
    else if (cmd === 'verify') { r = verify(f); console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1); }
    else if (cmd === 'ledger') r = ledgerSummary(resolve(f.ledger ?? defaultLedger()));
    else die('用法:codex-live.mjs prepare | analyze | validate | narrate | audio | edit | verify | ledger(見檔頭)', 2);
    console.log(JSON.stringify(r));
  } catch (e) {
    if (e instanceof Fail) { console.log(JSON.stringify({ ok: false, error: e.message, code: e.code, ...(e.extra ?? {}) })); console.error(`錯誤:${e.message}`); process.exit(e.code); }
    console.error(e?.stack || e); process.exit(1);
  }
}
