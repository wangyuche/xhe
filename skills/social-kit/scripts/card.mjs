#!/usr/bin/env node
// 文字卡:用本機 Chrome headless 把標題卡渲染成 1080×1350 JPEG,加進草稿 media。
//   node card.mjs <草稿目錄> --title "<標題>" --bg "#hex" --fg "#hex" [--sub "<副標>"] [--accent "#hex"] [--font "<字體>"]
// 沒有預設配色:顏色依該社群 persona 的「圖片風格」決定,必填。
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadConfig, workspace, parseDraftDir, out, fail } from './_lib.mjs';
import { loadPost } from './_draft.mjs';

const args = process.argv.slice(2);
const dirArg = args.shift();
const opt = {};
for (let i = 0; i < args.length; i += 2) { if (!args[i]?.startsWith('--')) fail(`參數錯誤:${args[i]}`, 2); opt[args[i].slice(2)] = args[i + 1]; }
const ws = workspace(loadConfig());
const d = parseDraftDir(dirArg || fail('用法:node card.mjs <草稿目錄> --title … --bg … --fg …', 2), ws);
if (existsSync(join(d.dir, 'published.json'))) fail('這則已發布,不能再改', 2);
const HEX = /^#[0-9a-fA-F]{6}$/;
for (const k of ['bg', 'fg']) if (!HEX.test(opt[k] || '')) fail(`--${k} 必填,格式 #rrggbb(依 persona 的圖片風格選色)`, 2);
if (opt.accent && !HEX.test(opt.accent)) fail('--accent 格式 #rrggbb', 2);
if (!opt.title?.trim()) fail('--title 必填', 2);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const font = (opt.font || 'PingFang TC').replace(/[^\w\s-]/g, '');
const html = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1350px;background:${opt.bg};color:${opt.fg};font-family:"${font}",sans-serif}
.w{box-sizing:border-box;height:100%;padding:120px 96px;display:flex;flex-direction:column;justify-content:center;gap:48px}
h1{font-size:92px;line-height:1.2;margin:0;font-weight:800;word-break:break-word}
p{font-size:48px;line-height:1.45;margin:0;opacity:.88}
i{display:block;width:160px;height:14px;background:${opt.accent || opt.fg}}
</style><div class="w"><i></i><h1>${esc(opt.title)}</h1>${opt.sub ? `<p>${esc(opt.sub)}</p>` : ''}</div>`;
const tmp = mkdtempSync(join(tmpdir(), 'sk-card-'));
try {
  const hp = join(tmp, 'card.html'), png = join(tmp, 'card.png');
  writeFileSync(hp, html);
  const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const r = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--user-data-dir=${join(tmp, 'prof')}`,
    '--window-size=1080,1350', `--screenshot=${png}`, pathToFileURL(hp).href], { encoding: 'utf8', timeout: 60000 });
  if (!existsSync(png)) fail(`Chrome 截圖失敗:${(r.stderr || '').slice(0, 200)}`, 1);
  const post = loadPost(d.dir);
  mkdirSync(join(d.dir, 'media'), { recursive: true });
  const rel = `media/${(post.media || []).length + 1}.jpg`;
  const c = spawnSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', png, '--out', join(d.dir, rel)], { encoding: 'utf8' });
  if (c.status !== 0) fail('轉 JPEG 失敗', 1);
  post.media = [...(post.media || []), { path: rel, type: 'image' }];
  writeFileSync(join(d.dir, 'post.json'), JSON.stringify(post, null, 1) + '\n');
  out({ added: rel, width: 1080, height: 1350 });
} finally { rmSync(tmp, { recursive: true, force: true }); }
