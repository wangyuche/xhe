#!/usr/bin/env node
// 草稿操作。
//   node draft.mjs next <id> [YYYYMMDD]                下一個草稿編號(接續,不覆寫)→ {n, dir}
//   node draft.mjs hash <草稿目錄>                     draft-hash(post.json + media 檔內容)
//   node draft.mjs add-media <草稿目錄> <圖檔>          圖片轉 JPEG 存到 media/<k>.jpg,加進 post.json.media
//   node draft.mjs instructions <草稿目錄>             codex-gameplay:把 persona 的「### Codex 影片指令」原文(一字不改)寫成 codex-instructions.md,
//                                                     更新 video-brief.json 的 instruction(絕對路徑)與 instruction_sha256
//   node draft.mjs attach <草稿目錄> <mp4>             影片(9:16、≤ 90 秒)複製到 media/video.mp4,加進 media、移除 video_pending(主 agent 用)
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadConfig, workspace, accountDir, parseDraftDir, checkId, checkDate, today, out, fail, imageSize, videoInfo, mediaType, inside } from './_lib.mjs';
import { draftHash, draftNumbers, loadPost, nextMediaRel } from './_draft.mjs';

const [cmd, a1, a2] = process.argv.slice(2);
const ws = workspace(loadConfig());

function savePost(dir, post) { writeFileSync(join(dir, 'post.json'), JSON.stringify(post, null, 1) + '\n'); }
function guardPublished(dir) { if (existsSync(join(dir, 'published.json'))) fail('這則已發布,不能再改', 2); }

if (cmd === 'next') {
  const id = checkId(a1), date = checkDate(a2 || today());
  const ad = accountDir(ws, id);
  if (!existsSync(ad)) fail(`帳號不存在:${id}`, 2);
  const nums = draftNumbers(ad, date);
  const n = (nums.at(-1) || 0) + 1;
  const dir = join(ad, 'drafts', date, String(n));
  mkdirSync(join(dir, 'media'), { recursive: true });
  out({ n, dir });
} else if (cmd === 'hash') {
  const d = parseDraftDir(a1 || fail('缺草稿目錄', 2), ws);
  try { out({ draft: `${d.id}/${d.date}/${d.n}`, sha256: draftHash(d.dir) }); } catch (e) { fail(e.message, 1); }
} else if (cmd === 'add-media') {
  const d = parseDraftDir(a1 || fail('缺草稿目錄', 2), ws);
  guardPublished(d.dir);
  const src = resolve(a2 || fail('缺圖檔', 2));
  if (!existsSync(src)) fail(`找不到 ${src}`, 2);
  if (!inside(src, d.accountDir)) fail('圖檔要在本帳號目錄底下(例如 ComfyUI 輸出到 <草稿>/work/)', 2);
  if (mediaType(src) !== 'image') fail('add-media 只收 png / jpg(影片用 attach)', 2);
  const post = loadPost(d.dir);
  mkdirSync(join(d.dir, 'media'), { recursive: true });
  const rel = nextMediaRel(d.dir, post);
  const dest = join(d.dir, rel);
  const r = spawnSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', src, '--out', dest], { encoding: 'utf8' });
  if (r.status !== 0 || !existsSync(dest)) fail(`轉 JPEG 失敗:${r.stderr.slice(0, 200)}`, 1);
  const sz = imageSize(dest);
  post.media = [...(post.media || []), { path: rel, type: 'image' }];
  savePost(d.dir, post);
  out({ added: rel, width: sz?.width, height: sz?.height });
} else if (cmd === 'instructions') {
  const d = parseDraftDir(a1 || fail('缺草稿目錄', 2), ws);
  const bp = join(d.dir, 'video-brief.json');
  if (!existsSync(bp)) fail('沒有 video-brief.json', 2);
  const brief = JSON.parse(readFileSync(bp, 'utf8'));
  // 模板模式:沒有 Codex 指令,只檢查模板目錄在 <ws>/templates/、聲音設定檔是本帳號 voice.json,輸出驗證後的路徑
  if (brief.mode === 'template') {
    const ad0 = accountDir(ws, d.id), voice0 = join(ad0, 'voice.json');
    if (brief.voice_profile && resolve(String(brief.voice_profile)) !== voice0) fail('brief 的 voice_profile 要是本帳號的 voice.json', 1);
    let td; try { td = realpathSync(String(brief.template_dir || '')); } catch { fail('brief 的 template_dir 不存在', 1); }
    const troot = realpathSync(join(ws, 'templates'));
    if (!isAbsolute(String(brief.template_dir)) || dirname(td) !== troot) fail('brief 的 template_dir 要是 <ws>/templates/<名稱>', 1);
    out({ mode: 'template', template_dir: td, voice_profile: voice0 });
    process.exit(0);
  }
  if (brief.mode !== 'codex-gameplay') fail('brief 的 mode 要是 template 或 codex-gameplay', 2);
  const persona = readFileSync(join(accountDir(ws, d.id), 'persona.md'), 'utf8');
  // 取 ### Codex 影片指令 到下一個 ## / ### 標題(或檔尾)之間的原文
  const m = persona.match(/^###[ \t]+Codex 影片指令[ \t]*\r?\n([\s\S]*?)(?=^#{2,3}[ \t]|(?![\s\S]))/m);
  const body = (m?.[1] || '').replace(/^\s*\n/, '').replace(/\s+$/, '');
  if (!body) fail('persona.md 的 ### Codex 影片指令 是空的', 1);
  // 錄影與聲音設定檔只能是本帳號的(brief 可被 social-editor 改寫:主 agent 用這裡輸出的路徑派工,不用 brief 的)
  const ad = accountDir(ws, d.id);
  const recDir = realpathSync(join(ad, 'recordings'));
  let rec; try { rec = realpathSync(String(brief.recording || '')); } catch { fail('brief 的 recording 不存在', 1); }
  if (!isAbsolute(String(brief.recording)) || dirname(rec) !== recDir) fail('brief 的 recording 要是本帳號 recordings/ 底下的檔', 1);
  const voice = join(ad, 'voice.json');
  if (brief.voice_profile && resolve(String(brief.voice_profile)) !== voice) fail('brief 的 voice_profile 要是本帳號的 voice.json', 1);
  const file = join(d.dir, 'codex-instructions.md');
  writeFileSync(file, body + '\n');
  brief.instruction = file;
  brief.instruction_sha256 = createHash('sha256').update(body + '\n').digest('hex');
  writeFileSync(bp, JSON.stringify(brief, null, 1) + '\n');
  out({ instruction: file, instruction_sha256: brief.instruction_sha256, chars: body.length, recording: rec, voice_profile: voice });
} else if (cmd === 'attach') {
  const d = parseDraftDir(a1 || fail('缺草稿目錄', 2), ws);
  guardPublished(d.dir);
  const src = resolve(a2 || fail('缺 mp4', 2));
  if (!existsSync(src) || mediaType(src) !== 'video') fail(`不是影片檔:${src}`, 2);
  const v = videoInfo(src);
  if (!v) fail('讀不到影片資訊(ffprobe)', 1);
  if (v.width * 16 !== v.height * 9) fail(`影片要 9:16(${v.width}×${v.height})`, 1);
  if (!(v.duration > 0 && v.duration <= 90)) fail(`影片長度 ${v.duration} 秒,要 ≤ 90`, 1);
  const post = loadPost(d.dir);
  mkdirSync(join(d.dir, 'media'), { recursive: true });
  const rel = 'media/video.mp4';
  copyFileSync(src, join(d.dir, rel));
  // 每則只能有 1 個媒體:影片取代之前配的圖(圖檔留在 media/ 但不再發布)
  const replaced = (post.media || []).filter((m) => m.path !== rel).map((m) => m.path);
  post.media = [{ path: rel, type: 'video' }];
  delete post.video_pending;
  savePost(d.dir, post);
  rmSync(join(d.dir, 'lint.json'), { force: true });
  out({ attached: rel, replaced, width: v.width, height: v.height, duration: v.duration, next: '重跑 lint.mjs 與 review.mjs' });
} else fail('用法:node draft.mjs next|hash|add-media|instructions|attach …', 2);
