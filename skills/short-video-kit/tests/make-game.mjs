#!/usr/bin/env node
// 產生假的遊戲錄影(測試用):橫式畫面、固定位置的黃方塊、右上角七段顯示器的分數(drawbox 拼數字,不需要 drawtext / 字型)、
// 最後幾秒換成「結算畫面」(不同底色 + 置中大分數)。另有 440 Hz 的遊戲音效音軌。
// 用法:node make-game.mjs <out.mp4> [--size 1280x720] [--scores "0-6:120,6-13:350,13-17:780"] [--result "17-20:780"]
import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
const out = args[0]; if (!out) { console.error('用法:make-game.mjs <out.mp4> [--size WxH] [--scores …] [--result …]'); process.exit(2); }
const opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; };
const [W, H] = opt('--size', '1280x720').split('x').map(Number);
const parse = (s) => s.split(',').map(x => { const [r, v] = x.split(':'); const [a, b] = r.split('-').map(Number); return { a, b, v }; });
const scores = parse(opt('--scores', '0-6:120,6-13:350,13-17:780'));
const result = parse(opt('--result', '17-20:780'))[0];
const total = result.b;
// 七段:a 上、b 右上、c 右下、d 下、e 左下、f 左上、g 中
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function digitBoxes(d, x, y, s, color, en) {
  const t = Math.max(2, Math.round(s / 5)), w = s, h = s * 2;
  const r = { a: [x, y, w, t], b: [x + w - t, y, t, h / 2], c: [x + w - t, y + h / 2, t, h / 2], d: [x, y + h - t, w, t], e: [x, y + h / 2, t, h / 2], f: [x, y, t, h / 2], g: [x, y + h / 2 - t / 2, w, t] };
  return [...SEG[d]].map(k => { const [bx, by, bw, bh] = r[k].map(Math.round); return `drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=${color}:t=fill:enable='${en}'`; });
}
function number(v, x, y, s, color, en) { return [...String(v)].flatMap((d, i) => digitBoxes(Number(d), x + i * Math.round(s * 1.4), y, s, color, en)); }
const f = [];
// 遊戲畫面:深藍底 + 黃方塊(固定位置;drawbox 的 x 不逐格計算)+ 下方「操作介面」條
f.push(`drawbox=x=0:y=${H - 80}:w=${W}:h=80:color=0x334455:t=fill:enable='lt(t,${result.a})'`);
f.push(`drawbox=x=${Math.round(W * 0.7)}:y=${Math.round(H / 2 - 60)}:w=120:h=120:color=yellow:t=fill:enable='lt(t,${result.a})'`);
// 右上角分數(白底黑字面板)
const s = Math.round(H / 18), px = W - Math.round(s * 1.4) * 4 - 30, py = 24;
f.push(`drawbox=x=${px - 14}:y=${py - 12}:w=${W - px + 2}:h=${s * 2 + 24}:color=white:t=fill:enable='lt(t,${result.a})'`);
for (const sc of scores) f.push(...number(sc.v, px, py, s, 'black', `between(t,${sc.a},${sc.b - 0.001})`));
// 結算畫面:暗紅底 + 置中大分數
const S = Math.round(H / 6), rx = Math.round(W / 2 - (String(result.v).length * S * 1.4) / 2);
f.push(`drawbox=x=0:y=0:w=${W}:h=${H}:color=0x661122:t=fill:enable='gte(t,${result.a})'`);
f.push(...number(result.v, rx, Math.round(H / 2 - S), S, 'white', `gte(t,${result.a})`));
const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x102040:s=${W}x${H}:r=30:d=${total}`,
  '-f', 'lavfi', '-i', `aevalsrc='0.2*sin(2*PI*440*t)*lt(mod(t,1),0.15)':s=48000:d=${total}`,
  '-vf', f.join(','), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out], { encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
console.log(JSON.stringify({ out, size: `${W}x${H}`, duration: total, scores, result }));
