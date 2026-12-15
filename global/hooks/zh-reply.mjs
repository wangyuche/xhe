#!/usr/bin/env node
// 全域 hook:給使用者看的文字要用繁體中文(global/CLAUDE.md「語言」)。
// 由 scripts/link-all.sh 連到 ~/.claude/hooks/zh-reply.mjs,並寫進 ~/.claude/settings.json 的 hooks。
//
// 用法(Claude Code 從 stdin 傳 hook 的 JSON):
//   node zh-reply.mjs post      PostToolUse:檢查這次工具呼叫前面那段文字(步驟之間的短句);英文 → 提醒下一句改中文,不要求重寫
//   node zh-reply.mjs stop      Stop:檢查最後一則回覆;英文 → 擋下,要求用繁體中文重寫(stop_hook_active 時不再擋,避免迴圈)
//   node zh-reply.mjs compact   SessionStart(compact):對話剛被摘要,提醒語言規則(摘要是英文時最容易跟著變英文)
//   node zh-reply.mjs test <文字>   印出判斷結果(除錯用)
//   node zh-reply.mjs want <使用者輸入>   印出 english(提到英文,Stop 不擋)或 check(除錯用)
// 只看主對話(isSidechain / agent_id 的 subagent 不檢查,那些不直接給使用者看);`claude -p` 與 SDK(entrypoint 是 sdk-*)不擋;
// 最近的使用者訊息提到英文 / 翻譯、或找不到使用者訊息時,Stop 不擋(post 的提醒照常)。任何讀取錯誤都放行(結束碼 0、不輸出),不擋使用者的工作。
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, openSync, readSync, closeSync, realpathSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { homedir } from 'node:os';

// ── 判斷 ──
// 扣掉程式碼區塊、行內程式碼、網址、路徑、檔名、識別字之後,拉丁字母比中文字多兩倍以上(且至少 12 個字母)就算英文。
// 中文句子夾幾個專有名詞(API、PR、ComfyUI)不會被當成英文。
export function stripTechnical(text) {
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/\bhttps?:\/\/\S+/g, ' ')
    .replace(/(^|[\s(（:：])[~.]?\/?[\w.@-]+(\/[\w.@-]+)+\/?/g, ' ')   // 路徑
    .replace(/\b[\w-]+\.(mjs|js|ts|tsx|json|md|sh|py|png|jpg|webp|ogg|m4a|yaml|yml|html|css|txt|avif)\b/gi, ' ')
    .replace(/\b\w*[_#]\w*\b/g, ' ')                                       // snake_case、色碼
    .replace(/\b[a-z]+[A-Z]\w*\b/g, ' ')                                   // camelCase
    .replace(/--?[\w-]+/g, ' ');                                           // 指令參數
}
export function judge(text) {
  const t = stripTechnical(text ?? '');
  const cjk = (t.match(/[㐀-鿿豈-﫿]/g) ?? []).length;
  const latin = (t.match(/[A-Za-z]/g) ?? []).length;
  return { english: latin >= 12 && latin > cjk * 2, cjk, latin };
}
const head = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 60);

// ── 讀對話紀錄 ──
// 只讀檔尾(長對話的紀錄可能好幾百 MB);一則訊息被切斷時丟掉那一行
function tailLines(path, bytes) {
  const size = statSync(path).size, start = Math.max(0, size - Math.min(bytes, size));
  const fd = openSync(path, 'r'), buf = Buffer.alloc(size - start);
  try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
  const lines = buf.toString('utf8').split('\n');
  if (start > 0) lines.shift();
  const out = [];
  for (const l of lines) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* 不完整的行 */ } }
  return { entries: out, whole: start === 0 };
}
// 先讀 512 KB,要找的東西不在裡面才逐步擴大。post 每次工具呼叫都跑,最多 4 MB(工具呼叫一定在檔尾);
// stop 每輪只跑一次,找不到使用者輸入就逐步讀到 64 MB(長時間自動工作後,使用者輸入可能在很前面)
function withTail(path, found, sizes) {
  let last;
  for (const n of sizes) { last = tailLines(path, n); if (last.whole || found(last.entries)) break; }
  return last.entries;
}
const texts = (e) => (Array.isArray(e?.message?.content) ? e.message.content : []).filter(c => c?.type === 'text' && c.text?.trim()).map(c => c.text);
const isPrompt = (e) => e.type === 'user' && !e.isSidechain && !e.isMeta && !e.isCompactSummary && (typeof e.message?.content === 'string' || (Array.isArray(e.message?.content) && e.message.content.some(c => c?.type === 'text')));
const promptText = (e) => typeof e.message.content === 'string' ? e.message.content : texts(e).join('\n');
const isToolResult = (e) => e.type === 'user' && Array.isArray(e.message?.content) && e.message.content.some(c => c?.type === 'tool_result');

// post:這次工具呼叫所在那則助手訊息的文字(同一個 message.id 會被拆成多行紀錄)
export function textBeforeTool(entries, toolUseId) {
  let mid = null;
  for (let i = entries.length - 1; i >= 0 && !mid; i--) {
    const e = entries[i];
    if (e.type === 'assistant' && !e.isSidechain && (e.message?.content ?? []).some?.(c => c?.type === 'tool_use' && c.id === toolUseId)) mid = e.message.id;
  }
  if (!mid) return { id: null, text: '' };
  return { id: mid, text: entries.filter(e => e.type === 'assistant' && !e.isSidechain && e.message?.id === mid).flatMap(texts).join('\n') };
}
// stop:最後一個使用者輸入或工具結果之後的助手文字 = 這一輪最後的回覆
export function finalReply(entries) {
  const out = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.isSidechain) continue;
    if (isPrompt(e) || isToolResult(e)) break;
    if (e.type === 'assistant') out.unshift(...texts(e));
  }
  return out.join('\n');
}
// 這一輪的使用者輸入(主對話最後一個)
export function lastPrompt(entries) {
  for (let i = entries.length - 1; i >= 0; i--) if (isPrompt(entries[i])) return entries[i];
  return null;
}
// 最近的使用者訊息提到英文(英文、英語、English、翻譯、translate)→ Stop 不擋(可能是要英文成品)。
// 不猜「要還是不要」:猜錯會把使用者要的英文成品改寫成中文。只有兩種情況照樣檢查:
//   - 緊貼著英文的否定或抱怨(不要再用英文、別回英文、為什麼又用英文、又用英文)
//   - 只出現在路徑、檔名、識別字、行內程式碼裡(translations.json、i18n/translate.ts)
const EN_WORD = /英文|英語|english|翻譯|translat/i;
const EN_COMPLAINT = /(不要|不用|別|不准|禁止|不想)再?(用|回|寫|講|說|給我)?(英文|英語|english)|(為什麼|為何|怎麼)[^。,,!!??\n]{0,8}(英文|英語|english)|又(用|回|是|在)?(英文|英語|english)/i;
export const mentionsEnglish = (t) => { const s = stripTechnical(t ?? ''); return EN_WORD.test(s) && !EN_COMPLAINT.test(s); };
// 使用者訊息裡真正的文字:系統通知(task-notification、local-command 輸出、system-reminder)不算;
// 斜線指令只看參數(<command-args>);貼上的內容(<pasted_content>)連同使用者自己打的字一起算
const SYSTEM_WRAP = /^<(task-notification|local-command-stdout|local-command-stderr|system-reminder|bash-stdout|bash-stderr)\b/;
export function requestText(raw) {
  const t = (raw ?? '').trim();
  if (SYSTEM_WRAP.test(t)) return '';
  if (/^<command-(name|message)>/.test(t)) { const m = t.match(/<command-args>([\s\S]*?)<\/command-args>/); return (m?.[1] ?? '').trim(); }
  return t;
}
// 往回找真正的需求:跳過系統通知與「繼續」「好」這類短句(最多看 3 則,找到一則超過 8 個字的就停)
export function recentRequests(entries, n = 3) {
  const out = [];
  for (let i = entries.length - 1; i >= 0 && out.length < n; i--) {
    const e = entries[i]; if (!isPrompt(e)) continue;
    const t = requestText(promptText(e)); if (!t) continue;
    out.push(t); if (t.length > 8) break;
  }
  return out;
}
// 讀到「夠判斷」就停:找到一則像樣的需求,或已經有 3 則(都是短句也停,不再往前讀)
const enoughRequests = (es) => { const r = recentRequests(es); return r.length >= 3 || r.some(t => t.length > 8); };

// ── 提醒過的不重複提醒(記在使用者自己的目錄,0700;先寫暫存檔再 rename,不跟著連結寫)──
function seen(session, id) {
  if (!session || !id) return false;
  const dir = join(homedir(), '.cache', 'zh-reply-guard');
  const f = join(dir, String(session).replace(/[^\w-]/g, '_'));
  let list = [];
  try { list = readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { /* 第一次 */ }
  if (list.includes(id)) return true;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, [...list.slice(-50), id].join('\n') + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(tmp, f);
  } catch { /* 寫不了就照樣提醒 */ }
  return false;
}

const RULE = '使用者要求所有給他看的文字一律用繁體中文:回覆、步驟之間的短句、進度、表格內容都是;只有程式碼、指令、路徑、識別字保留原文。';
const emit = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };

// 被 import(測試)時不執行下面的主程式
let direct = false;
try { direct = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { /* 不是直接執行 */ }
if (direct) main();

function main() {
  const mode = process.argv[2];
  if (mode === 'test') { console.log(JSON.stringify(judge(process.argv.slice(3).join(' ')))); process.exit(0); }
  if (mode === 'want') { console.log(mentionsEnglish(process.argv.slice(3).join(' ')) ? 'english' : 'check'); process.exit(0); }
  if (!['post', 'stop', 'compact'].includes(mode)) { console.error('用法:node zh-reply.mjs post|stop|compact|test <文字>'); process.exit(2); }

  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

  if (mode === 'compact') {
    emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `對話剛被摘要。摘要是英文,但${RULE}接下來第一句就用繁體中文。` } });
  }
  if (mode === 'stop' && input.stop_hook_active) process.exit(0);
  if (input.agent_id) process.exit(0);   // subagent 的工具呼叫:文字不直接給使用者看

  const path = input.transcript_path;
  let text = '', id = null, prompt = null, asks = [], entry = '';
  try {
    if (!path || !existsSync(path)) {
      if (mode === 'stop' && typeof input.last_assistant_message === 'string') text = input.last_assistant_message;
    } else {
      const entries = mode === 'post'
        ? withTail(path, (es) => !!textBeforeTool(es, input.tool_use_id).id, [512 * 1024, 4 * 1024 * 1024])
        : withTail(path, enoughRequests, [512 * 1024, 4 * 1024 * 1024, 32 * 1024 * 1024, 64 * 1024 * 1024]);   // 讀到夠判斷為止,最多 64 MB(10 秒逾時內)
      prompt = lastPrompt(entries); asks = recentRequests(entries);
      for (let i = entries.length - 1; i >= 0; i--) if (typeof entries[i].entrypoint === 'string') { entry = entries[i].entrypoint; break; }
      if (mode === 'post') ({ id, text } = textBeforeTool(entries, input.tool_use_id));
      else text = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : finalReply(entries);
    }
  } catch { process.exit(0); }
  // `claude -p` 與 SDK(entrypoint 是 sdk-*)的輸出常是給程式讀的,不擋;其他入口(終端機、桌面 app、編輯器)都檢查
  if (/^sdk/i.test(entry)) process.exit(0);   // 入口看最後一筆有 entrypoint 的紀錄(助手訊息也有),不必找到使用者輸入
  // Stop 會要求整則重寫,只在確定是一般互動回覆時才擋:沒有紀錄可讀(只有 last_assistant_message)、或最近的需求提到英文 → 放行。
  // 有紀錄但整個檔都找不到使用者輸入(不太可能)時照樣檢查
  if (mode === 'stop' && ((!path || !existsSync(path)) || asks.some(mentionsEnglish))) process.exit(0);
  if (!text || !judge(text).english) process.exit(0);

  if (mode === 'post') {
    if (seen(input.session_id, id)) process.exit(0);
    emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `剛才給使用者看的這段文字是英文:「${head(text)}…」。${RULE}下一句起改用繁體中文;不用道歉,也不用重寫這段。` } });
  }
  emit({ decision: 'block', reason: `最後這則回覆主要是英文(開頭:「${head(text)}…」)。${RULE}請用繁體中文把這則回覆的內容完整重寫一次,不要道歉、不要解釋原因。` });
}
