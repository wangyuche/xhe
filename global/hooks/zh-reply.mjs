#!/usr/bin/env node
// 全域 hook:給使用者看的文字要用繁體中文(global/CLAUDE.md「語言」)。
// 由 scripts/link-all.sh 連到 ~/.claude/hooks/zh-reply.mjs,並寫進 ~/.claude/settings.json 的 hooks。
//
// 用法(Claude Code 從 stdin 傳 hook 的 JSON):
//   node zh-reply.mjs post      PostToolUse:檢查這次工具呼叫前面那段文字(步驟之間的短句);英文 → 提醒下一句改中文,不要求重寫
//   node zh-reply.mjs stop      Stop:檢查最後一則回覆;英文 → 擋下一次(stop_hook_active 時不再擋,避免迴圈),
//                               請模型判斷:使用者要的是英文成品(翻譯、英文信)就保留英文、補一句中文說明;否則用繁體中文重寫
//   node zh-reply.mjs compact   SessionStart(compact):對話剛被摘要,提醒語言規則(摘要是英文時最容易跟著變英文)
//   node zh-reply.mjs test <文字>   印出判斷結果(除錯用)
// 只看主對話(isSidechain / agent_id 的 subagent 不檢查,那些不直接給使用者看);`claude -p` 與 SDK(entrypoint 是 sdk-*)不擋;
// 不用規則猜「使用者是不是要英文」(猜錯會把要的英文成品改掉),交給被擋下的模型依對話判斷。沒有紀錄可讀時 Stop 不擋。任何讀取錯誤都放行(結束碼 0、不輸出),不擋使用者的工作。
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, openSync, readSync, closeSync, realpathSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { homedir } from 'node:os';

// ── 判斷 ──
// 扣掉程式碼區塊、行內程式碼、網址、路徑、檔名、識別字、引號裡的文字、引用的錯誤訊息與 log 行之後,英文單字數超過中文字數的兩倍(且至少 4 個英文字、12 個字母)就算英文。
// 用「字數 vs 字數」而不是字母數:一個英文字五六個字母,中文夾幾個術語(Stop hook、README、PostToolUse)不會被當成英文。
// 中文回覆裡引用的錯誤訊息:Error: / warning: / ERR! 開頭(要有冒號或驚嘆號),到中文或換行為止。
// 只在含中文(至少 4 個中文字)的文字裡剝除:純英文回覆以 Error: 開頭時,後面的英文照樣計數
const ERR_QUOTE = /\b(\w*(Error|Exception)|error|warning|fatal|panic|FAIL(ED)?|ERR)(:|!)[^\n\u3002\uff0c\uff1b\uff01\uff1f\uff1a\u3001\u3400-\u9fff]*/g;
export function stripTechnical(text) {
  if ((text.match(/[\u3400-\u9fff]/g) ?? []).length >= 4) text = text.replace(ERR_QUOTE, ' ');
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s*(at |npm (ERR|WARN)|\[[\w -]+\]|\d{4}-\d\d-\d\d|>\s|E\d{4}|Traceback).*$/gm, ' ')   // log、堆疊、引用行
    .replace(/「[^」\n]*」|『[^』\n]*』|“[^”\n]*”|"[^"\n]*"/g, ' ')   // 引號裡引用的原文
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
  const words = (t.match(/[A-Za-z]+(['’][A-Za-z]+)?/g) ?? []).length;
  return { english: words >= 4 && latin >= 12 && words > cjk * 2, cjk, latin, words };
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
  if (!['post', 'stop', 'compact'].includes(mode)) { console.error('用法:node zh-reply.mjs post|stop|compact|test <文字>'); process.exit(2); }

  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

  if (mode === 'compact') {
    emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `對話剛被摘要。摘要是英文,但${RULE}接下來第一句就用繁體中文。` } });
  }
  if (mode === 'stop' && input.stop_hook_active) process.exit(0);
  if (input.agent_id) process.exit(0);   // subagent 的工具呼叫:文字不直接給使用者看

  const path = input.transcript_path;
  let text = '', id = null, entry = '';
  try {
    if (!path || !existsSync(path)) {
      if (mode === 'stop' && typeof input.last_assistant_message === 'string') text = input.last_assistant_message;
    } else {
      const entries = mode === 'post'
        ? withTail(path, (es) => !!textBeforeTool(es, input.tool_use_id).id, [512 * 1024, 4 * 1024 * 1024])
        : withTail(path, (es) => !!finalReply(es), [512 * 1024, 4 * 1024 * 1024]);
      for (let i = entries.length - 1; i >= 0; i--) if (typeof entries[i].entrypoint === 'string') { entry = entries[i].entrypoint; break; }
      if (mode === 'post') ({ id, text } = textBeforeTool(entries, input.tool_use_id));
      else text = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : finalReply(entries);
    }
  } catch { process.exit(0); }
  // `claude -p` 與 SDK(entrypoint 是 sdk-*)的輸出常是給程式讀的,不擋;其他入口(終端機、桌面 app、編輯器)都檢查
  if (/^sdk/i.test(entry)) process.exit(0);   // 入口看最後一筆有 entrypoint 的紀錄(助手訊息也有),不必找到使用者輸入
  // 沒有紀錄可讀(只有 last_assistant_message)時分不出入口,Stop 不擋
  if (mode === 'stop' && (!path || !existsSync(path))) process.exit(0);
  if (!text || !judge(text).english) process.exit(0);

  if (mode === 'post') {
    if (seen(input.session_id, id)) process.exit(0);
    emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `剛才給使用者看的這段文字是英文:「${head(text)}…」。${RULE}下一句起改用繁體中文;不用道歉,也不用重寫這段。` } });
  }
  emit({ decision: 'block', reason: `最後這則回覆主要是英文(開頭:「${head(text)}…」)。${RULE}請依對話判斷:使用者這次要的是英文成品(翻譯、英文信、英文文案)→ 英文內容保留不動,只在前面補一句繁體中文說明;否則用繁體中文把這則回覆完整重寫一次。不要道歉、不要解釋原因。` });
}
