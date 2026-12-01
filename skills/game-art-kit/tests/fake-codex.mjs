#!/usr/bin/env node
// 假的 codex CLI(離線測試用,actions.mjs 用 CODEX_EXE 指到它)。
// login status:FAKE_CODEX_LOGIN=chatgpt(預設)| apikey | none
// exec:讀 stdin 提示詞;依 FAKE_CODEX_MODE 行為:ok(預設,在 $CODEX_HOME/generated_images/<uuid>/ 放一張 PNG,形狀見下方「輸出圖」)| violation(多一個 command_execution item)
//   | noimage(error 事件:usage limit)| slow(睡 60 秒)| badthread(thread id 不是 UUID,圖放在 generated_images/not-a-uuid/)
// 每次呼叫追加一行 JSON 到 FAKE_CODEX_LOG:{argv, hasOpenAIKey, hasCodexKey, prompt 前 80 字, hasImage(有沒有 -i 附圖), ref(附圖檔名), noImageTask(前言寫明沒附圖)}
import { appendFileSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
if (args[0] === 'login' && args[1] === 'status') {
  const m = process.env.FAKE_CODEX_LOGIN || 'chatgpt';
  console.log(m === 'chatgpt' ? 'Logged in using ChatGPT' : m === 'apikey' ? 'Logged in using an API key - sk-abc***' : 'Not logged in');
  process.exit(m === 'none' ? 1 : 0);
}
if (process.env.FAKE_CODEX_MODE === 'exitearly') process.exit(2); // 不讀 stdin 就結束(測 EPIPE)
const stdin = readFileSync(0, 'utf8');
const mode = process.env.FAKE_CODEX_MODE || 'ok';
if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ argv: args, hasOpenAIKey: !!process.env.OPENAI_API_KEY, hasCodexKey: !!process.env.CODEX_API_KEY, hasElevenKey: !!process.env.ELEVENLABS_API_KEY, hasOtherToken: !!process.env.GH_TOKEN, prompt: stdin.slice(0, 80), mode, hasImage: args.includes('-i'), ref: args.includes('-i') ? args[args.indexOf('-i') + 1].split('/').pop() : null, noImageTask: /No image is attached/.test(stdin), styleOnlyTask: /ONLY shows the target ART STYLE/.test(stdin) }) + '\n');
if (mode === 'slow') await new Promise(r => setTimeout(r, 60000));

const thread = mode === 'badthread' ? 'not-a-uuid' : randomUUID();
const ev = (o) => console.log(JSON.stringify(o));
ev({ type: 'thread.started', thread_id: thread });
ev({ type: 'turn.started' });
ev({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'I will generate it.' } });
if (mode === 'todolist') ev({ type: 'item.completed', item: { id: 'item_t', type: 'todo_list', items: [{ text: 'generate image', completed: true }] } });
if (mode === 'violation') ev({ type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: 'cat ~/.elevenlabs/.env', aggregated_output: 'ELEVENLABS_API_KEY=sk_FAKELEAK0123456789abcdef', status: 'completed' } });
if (mode === 'noimage') { ev({ type: 'error', message: "You've hit your usage limit. Try again later." }); ev({ type: 'turn.failed', error: { message: 'usage limit' } }); process.exit(1); }
// 輸出圖(用 sprite.mjs 的 encodePng,不依賴 Node 22.2 才有的 zlib.crc32):
//   提示詞沒有 "Canvas:" 行(角色動作)→ 透明 64×96,中間一塊不透明(原本的行為)
//   素材改風格(有 "Canvas:" 行):比例依 Canvas 行:square → 96×96、landscape / 3:2 → 144×96、portrait / 2:3 → 96×144;
//     背景(full-bleed / opaque)→ 不透明滿版漸層;
//     面板 / 框(nine-slice / hollow)→ 透明外緣(上下或左右 4–6 px,扣掉後比例不變)、邊框 8 px 等寬、中段素色(hollow → 中段透明);
//     其他(符號、按鈕…)→ 透明底、中間 60% 的實心塊
const { encodePng } = await import(join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'sprite.mjs'));
const canvasLine = (/^Canvas:\s*(.*)$/m.exec(stdin) ?? [])[1] ?? null;
let png;
if (!canvasLine) {
  const w = 64, h = 96, data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; data[o] = 220; data[o + 1] = 120; data[o + 2] = 40; if (x >= 20 && x < 44 && y >= 10 && y < 86) data[o + 3] = 255; }
  png = encodePng({ width: w, height: h, data });
} else {
  const shape = /landscape|3:2/.test(canvasLine) ? 'landscape' : /portrait|2:3/.test(canvasLine) ? 'portrait' : 'square';
  const [w, h] = shape === 'landscape' ? [144, 96] : shape === 'portrait' ? [96, 144] : [96, 96];
  const [mx, my] = shape === 'landscape' ? [6, 4] : shape === 'portrait' ? [4, 6] : [4, 4];
  const kind = /full-bleed|opaque \(no transparency\)/i.test(stdin) ? 'background' : /nine-slice|hollow/i.test(stdin) ? (/hollow/i.test(stdin) ? 'hollow' : 'panel') : 'icon';
  const data = Buffer.alloc(w * h * 4), set = (o, c) => { data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = c[3]; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (kind === 'background') { set(o, [30 + Math.round(x * 150 / w), 80, 40 + Math.round(y * 150 / h), 255]); continue; }
    if (kind === 'icon') { if (x >= w * 0.2 && x < w * 0.8 && y >= h * 0.2 && y < h * 0.8) set(o, [200, 40, 60, 255]); continue; }
    if (x < mx || x >= w - mx || y < my || y >= h - my) continue; // 透明外緣
    const b = Math.min(x - mx, y - my, w - 1 - mx - x, h - 1 - my - y);
    if (b < 8) set(o, [120, 60, 20, 255]); else if (kind === 'panel') set(o, [240, 220, 180, 255]);
  }
  png = encodePng({ width: w, height: h, data });
}
const dir = join(process.env.CODEX_HOME, 'generated_images', thread); mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, `exec-${randomUUID()}.png`), png);
const o = args.indexOf('-o'); if (o >= 0) writeFileSync(args[o + 1], 'done');
ev({ type: 'item.completed', item: { id: 'item_2', type: 'agent_message', text: 'done' } });
ev({ type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 10 } });
