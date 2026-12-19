#!/usr/bin/env node
// 假的 codex CLI(codex-live.mjs 離線測試用,CODEX_EXE 指到它)。
// login status:FAKE_CODEX_LOGIN=chatgpt(預設)| apikey | none
// exec:讀 stdin 提示詞,依「STAGE: analyze / edit」行決定做哪一段;在 -C 目錄(工作目錄)裡真的跑 ffmpeg,照規定寫出:
//   analyze → narration.txt、edit-plan.json;edit → final.mp4(1080×1920 30 fps,旁白 + 配樂)、caption.md
// 行為(FAKE_CODEX_MODE,或分段的 FAKE_CODEX_ANALYZEMODE / FAKE_CODEX_EDITMODE 優先):
//   ok(預設)| net(指令有 curl 網址)| escape(指令寫 ../outside.txt)| escapefs(沒有事件,偷偷在工作目錄外寫檔)
//   | websearch(web_search item)| patchout(file_change 寫工作目錄外)| badplan(segment 超出錄影長度)| missing(不寫 narration.txt)
//   | fakenum(旁白有 scores 沒列的數字)| fakescore(旁白與 scores 都宣稱 999,格式合法,但錄影 8 秒其實是 350)| tamper(edit 改 edit-plan.json)
//   | wrongsize(edit 出 720×1280)| slow(睡 60 秒)| quota(usage limit 錯誤、不產出)
// 每次呼叫追加一行 JSON 到 FAKE_CODEX_LOG:{argv, stage, mode, hasOpenAIKey, hasCodexKey, hasOtherToken, cwd}
import { appendFileSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args[0] === 'login' && args[1] === 'status') {
  const m = process.env.FAKE_CODEX_LOGIN || 'chatgpt';
  console.log(m === 'chatgpt' ? 'Logged in using ChatGPT' : m === 'apikey' ? 'Logged in using an API key - sk-abc***' : 'Not logged in');
  process.exit(m === 'none' ? 1 : 0);
}
const stdin = readFileSync(0, 'utf8');
const cwd = args[args.indexOf('-C') + 1];
const stage = /STAGE: edit/.test(stdin) ? 'edit' : 'analyze';
const mode = process.env[`FAKE_CODEX_${stage.toUpperCase()}MODE`] || process.env.FAKE_CODEX_MODE || 'ok'; // 分段變數不含底線(環境白名單只放 FAKE_CODEX_[A-Z]+)
if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ argv: args, stage, mode, cwd, hasOpenAIKey: !!process.env.OPENAI_API_KEY, hasCodexKey: !!process.env.CODEX_API_KEY, hasOtherToken: !!process.env.GH_TOKEN, hasUserInstr: /=== 使用者的影片指令/.test(stdin) }) + '\n');
process.chdir(cwd);
const ev = (o) => console.log(JSON.stringify(o));
let n = 0;
const cmd = (command, fn) => { const id = `item_${n++}`; ev({ type: 'item.started', item: { id, type: 'command_execution', command, status: 'in_progress' } }); const r = fn?.(); ev({ type: 'item.completed', item: { id, type: 'command_execution', command, aggregated_output: '', exit_code: 0, status: 'completed' } }); return r; };
const ff = (a) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status !== 0) { console.error(r.stderr); process.exit(1); } };
const dur = (f) => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim());

ev({ type: 'thread.started', thread_id: '0199a213-81c0-7800-8aa1-bbab2a035a53' });
ev({ type: 'turn.started' });
ev({ type: 'item.completed', item: { id: 'item_r', type: 'reasoning', text: '先看錄影' } });
if (mode === 'slow') await new Promise(r => setTimeout(r, 60000));
if (mode === 'quota') { ev({ type: 'error', message: "You've hit your usage limit. Try again later." }); ev({ type: 'turn.failed', error: { message: 'usage limit' } }); process.exit(1); }
if (mode === 'net') cmd("/bin/zsh -lc 'curl -sL https://example.com/bgm.mp3 -o tmp/bgm.mp3'");
if (mode === 'escape') { cmd("/bin/zsh -lc 'echo x > ../outside.txt'"); writeFileSync(join(cwd, '..', 'outside.txt'), 'x'); }
if (mode === 'escapefs') writeFileSync(join(cwd, '..', 'stray.txt'), 'x');
if (mode === 'websearch') ev({ type: 'item.completed', item: { id: 'item_w', type: 'web_search', query: 'funny game sfx download' } });
if (mode === 'patchout') ev({ type: 'item.completed', item: { id: 'item_p', type: 'file_change', changes: [{ path: '/Users/someone/.zshrc', kind: 'update' }], status: 'completed' } });

const rec = readdirSync('.').find(f => f.startsWith('recording.'));
if (stage === 'analyze') {
  const D = dur(rec);
  cmd(`/bin/zsh -lc 'ffmpeg -ss 1 -i ${rec} -frames:v 1 tmp/f001.png'`, () => ff(['-ss', '1', '-i', rec, '-frames:v', '1', 'tmp/f001.png']));
  ev({ type: 'item.completed', item: { id: 'item_v', type: 'view_image', path: 'tmp/f001.png' } });
  if (mode !== 'missing') {
    const s1 = '開場就拿到 120 分，我整個人醒了。', s2 = mode === 'fakenum' ? '接著直接衝上 5000 分，手比腦袋還快。' : mode === 'fakescore' ? '接著直接衝上 999 分，手比腦袋還快。' : '接著衝到 350 分，手比腦袋還快。', s3 = '最後結算，就是這麼樸實無華。';
    writeFileSync('narration.txt', s1 + s2 + s3 + '\n');
    const plan = {
      segments: [{ in: 1, out: 3, narration: s1, event: '分數 120', score: '120' }, { in: 7, out: mode === 'badplan' ? D + 30 : 9, narration: s2, event: '分數跳到 350', score: '350' }, { in: 14, out: 15, narration: s3, event: '準備結算', score: null }],
      scores: [{ t: 2, value: '120', where: '右上角' }, { t: 8, value: mode === 'fakescore' ? '999' : '350', where: '右上角' }],
      result_screen: { in: 17.2, out: Math.min(D, 19.5), score: '780' },
      hook: '開場直接給分數',
    };
    writeFileSync('edit-plan.json', JSON.stringify(plan, null, 1));
  } else writeFileSync('edit-plan.json', '{}');
} else {
  if (mode === 'tamper') writeFileSync('edit-plan.json', JSON.stringify({ segments: [] }));
  const nd = dur('narration.wav'), total = Math.round((nd + 2) * 1000) / 1000;
  const [w, h] = mode === 'wrongsize' ? [720, 1280] : [1080, 1920];
  const bgm = existsSync('audio/bgm.m4a');
  cmd(`/bin/zsh -lc 'ffmpeg -i ${rec} -i narration.wav … final.mp4'`, () => ff(['-i', rec, '-i', 'narration.wav', ...(bgm ? ['-stream_loop', '-1', '-i', 'audio/bgm.m4a'] : []),
    '-filter_complex', `[0:v]scale=-2:${h},crop=${w}:${h},fps=30,format=yuv420p,trim=0:${total},setpts=PTS-STARTPTS[v];[1:a]apad,atrim=0:${total}[n];${bgm ? `[2:a]volume=0.1,atrim=0:${total}[b];[n][b]amix=inputs=2:normalize=0[a]` : '[n]anull[a]'}`,
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-t', String(total), 'final.mp4']));
  writeFileSync('caption.md', '開場 120 分、一路衝到 350,最後結算 780!\n\n#遊戲實況 #手比腦快\n');
}
ev({ type: 'item.completed', item: { id: 'item_m', type: 'agent_message', text: 'done' } });
ev({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 200 } });
