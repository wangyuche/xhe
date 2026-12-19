// social-kit:草稿檢查(lint.mjs、sources.mjs commit、review.mjs、publish.mjs 共用)。
// 回傳 {status: 'pass'|'pending'|'fail', errors[], warnings[]};不寫檔。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePersona, bannedWords, readJSON, scanText, imageSize, videoInfo, mediaType } from './_lib.mjs';
import { loadPost, mediaAbs, POST_KEYS, sourcesFile } from './_draft.mjs';
import { PLATFORM_MODULES } from '../platforms/index.mjs';

const MAX_COMMON = 30;

/** 最長共同子字串長度(以字元計;空白與標點正規化後) */
export function longestCommon(a, b) {
  const norm = (s) => Array.from(String(s).replace(/\s+/g, ''));
  const x = norm(a), y = norm(b);
  if (!x.length || !y.length) return 0;
  let prev = new Array(y.length + 1).fill(0), best = 0;
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) if (x[i - 1] === y[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) best = cur[j]; }
    prev = cur;
  }
  return best;
}

export const countChars = (s) => Array.from(String(s)).length;
export const hashtags = (s) => (String(s).match(/(^|\s)#[^\s#]+/g) || []).length;
export const links = (s) => (String(s).match(/https?:\/\/\S+/g) || []).length;

export function lintDraft(dir, ctx) {
  const { accountDir, date } = ctx;
  const errors = [], warnings = [];
  let post;
  try { post = loadPost(dir); } catch (e) { return { status: 'fail', errors: [e.message], warnings }; }
  if (!post || typeof post !== 'object' || Array.isArray(post)) return { status: 'fail', errors: ['post.json 要是物件'], warnings };
  for (const k of Object.keys(post)) if (!POST_KEYS.includes(k)) errors.push(`post.json 有未知欄位 ${k}`);
  // 型別不對就判這則失敗(不丟例外,不中斷發布 / 總覽頁)
  if (typeof post.text !== 'string') errors.push('text 要是字串');
  if (post.media != null && (!Array.isArray(post.media) || post.media.some((m) => !m || typeof m !== 'object' || typeof m.path !== 'string' || typeof m.type !== 'string'))) errors.push('media 要是 [{path, type}] 陣列');
  if (post.source != null && (typeof post.source !== 'object' || ['platform', 'author', 'permalink'].some((k) => post.source[k] != null && typeof post.source[k] !== 'string'))) errors.push('source 的 platform / author / permalink 要是字串');
  if (post.link != null && typeof post.link !== 'string') errors.push('link 要是字串');
  if (errors.length) return { status: 'fail', errors, warnings };
  // 不用 readJSON(壞檔會 process.exit):一個檔壞掉只讓這則草稿 fail,不中斷總覽頁或發布
  const safeJSON = (p, fb, label) => { if (!existsSync(p)) { if (fb === undefined) errors.push(`找不到 ${label}`); return fb ?? {}; } try { return JSON.parse(readFileSync(p, 'utf8')); } catch { errors.push(`${label} 不是合法 JSON`); return fb ?? {}; } };
  const account = safeJSON(join(accountDir, 'account.json'), undefined, 'account.json');
  if (errors.length) return { status: 'fail', errors, warnings };
  let persona; try { persona = parsePersona(readFileSync(join(accountDir, 'persona.md'), 'utf8')); } catch { return { status: 'fail', errors: ['讀不到 persona.md'], warnings }; }
  const mod = PLATFORM_MODULES[post.platform];
  if (!mod) return { status: 'fail', errors: [`不支援的平台 ${post.platform}`], warnings };
  if (!account.platforms?.[post.platform]) errors.push(`帳號沒有 ${post.platform} 平台`);
  if (post.account !== account.id) errors.push(`post.account(${post.account})要是 ${account.id}`);
  if (!['original', 'reshare'].includes(post.kind)) errors.push('kind 要是 original 或 reshare');
  const text = String(post.text ?? '');
  if (!text.trim()) errors.push('text 是空的');
  const L = mod.limits;
  if (countChars(text) > L.text) errors.push(`字數 ${countChars(text)} 超過 ${mod.label} 上限 ${L.text}`);
  const ht = hashtags(text);
  if (ht > Math.min(account.hashtags_max ?? 30, L.hashtags)) errors.push(`hashtag ${ht} 個,超過上限 ${Math.min(account.hashtags_max ?? 30, L.hashtags)}`);
  if (post.platform === 'threads' && links(text) > L.links) errors.push(`Threads 連結超過 ${L.links} 個`);
  // link 欄位只有 FB 文字貼文會送出(連結預覽):其他平台會被丟掉;FB 也要寫在內文,使用者核准時才看得到
  if (post.link != null && post.link !== '') {
    if (post.platform !== 'fb' || (post.media || []).length) errors.push('link 欄位只用在 FB 無媒體的貼文;其他情況把連結寫在內文');
    else if (!/^https:\/\/\S+$/.test(String(post.link)) || !text.includes(String(post.link))) errors.push('FB 的 link 要是 https 網址,且要出現在內文');
  }
  for (const w of bannedWords(persona)) if (text.includes(w)) errors.push(`含禁用詞「${w}」`);
  if (typeof post.ai_generated !== 'boolean') errors.push('ai_generated 必填(true / false)');
  // 實況影片(codex-gameplay)畫面是真實錄影,只有配音是 AI:標「AI 合成語音」即可,不要求 persona 的(圖片)AI 標示語
  const brief = safeJSON(join(dir, 'video-brief.json'), null, 'video-brief.json');
  const voiceOnlyAi = brief?.mode === 'codex-gameplay' && !(post.media || []).some((m) => m?.type === 'image');
  if (post.ai_generated && !L.aiLabelApi && !voiceOnlyAi) {
    const label = (persona['AI 標示語'] || '').split('\n').map((s) => s.trim()).find(Boolean);
    if (!label) errors.push('persona 的 ## AI 標示語 是空的');
    else if (!text.includes(label)) errors.push(`用了 AI 生成媒體,文末要有 AI 標示語「${label}」`);
  }
  // 轉分享
  if (post.kind === 'reshare') {
    const s = post.source;
    if (!s?.permalink || !s?.author || !s?.platform) errors.push('轉分享要有 source.platform / author / permalink');
    else {
      if (!text.includes(s.author.replace(/^@/, ''))) errors.push(`轉分享要在內文標註來源作者 ${s.author}`);
      // IG / Threads 發文不帶 link 欄位、FB 有圖或影片時也不帶:原文連結一律寫在內文
      if (!text.includes(s.permalink)) errors.push('轉分享要在內文附原文連結(permalink)');
      const src = (safeJSON(sourcesFile(accountDir, date), { items: [] }, 'sources.json').items || []).find((i) => i.permalink === s.permalink);
      if (!src) errors.push('在 sources.json 找不到這則來源的原文(依 permalink)');
      else {
        const lc = longestCommon(text, src.text);
        if (lc > MAX_COMMON) errors.push(`和來源原文的最長共同字串 ${lc} 字,超過 ${MAX_COMMON}(要用人設口吻改寫,不搬原文)`);
      }
    }
  } else if (post.source) errors.push('原創貼文不該有 source');
  // 秘密 / 本機路徑
  for (const h of scanText(JSON.stringify(post))) errors.push(`post.json 含${h.kind}`);
  // 媒體
  const media = Array.isArray(post.media) ? post.media : (errors.push('media 要是陣列'), []);
  if (media.length > 1) errors.push('目前每則只支援 1 個媒體(輪播之後再加)');
  let pending = false;
  if (post.video_pending) {
    if (post.video_pending !== true) errors.push('video_pending 只能是 true 或不寫');
    if (!existsSync(join(dir, 'video-brief.json'))) errors.push('video_pending 但沒有 video-brief.json');
    pending = true;
  }
  if (!pending && L.requiresMedia && !media.length) errors.push(`${mod.label} 每則都要有圖或影片`);
  for (const m of media) {
    let abs;
    try { abs = mediaAbs(dir, m); } catch (e) { errors.push(e.message); continue; }
    if (!existsSync(abs)) { errors.push(`媒體檔不存在:${m.path}`); continue; }
    const t = mediaType(abs);
    if (!t || t !== m.type) { errors.push(`${m.path} 類型要寫 ${t || '(不支援的副檔名)'}`); continue; }
    if (t === 'image') {
      const sz = imageSize(abs);
      if (!sz) { errors.push(`${m.path} 讀不到圖片尺寸`); continue; }
      if (!L.imageFormats.includes(sz.format)) errors.push(`${mod.label} 圖片只收 ${L.imageFormats.join('/')}(${m.path} 是 ${sz.format};用 draft.mjs add-media 轉檔)`);
      const r = sz.width / sz.height;
      if (post.platform === 'ig' && (r < 0.8 - 1e-3 || r > 1.91 + 1e-3)) errors.push(`IG 圖片比例要在 4:5 到 1.91:1(${sz.width}×${sz.height})`);
      if (sz.width < 320) errors.push(`${m.path} 寬度太小(${sz.width})`);
    } else {
      const v = videoInfo(abs);
      if (!v) { errors.push(`${m.path} 讀不到影片資訊`); continue; }
      if (v.width * 16 !== v.height * 9) errors.push(`影片要 9:16(${v.width}×${v.height})`);
      if (!(v.duration > 0 && v.duration <= Math.min(90, L.maxVideoSec))) errors.push(`影片長度 ${v.duration} 秒,要 ≤ ${Math.min(90, L.maxVideoSec)}`);
      if (v.codec !== 'h264') warnings.push(`影片編碼是 ${v.codec},建議 h264`);
    }
  }
  // 影片旁白是 AI 合成(Qwen3-TTS / BlueMagpie):有影片或等影片的草稿一律 ai_generated,內文要有「AI 合成語音」
  if (pending || media.some((m) => m?.type === 'video')) {
    if (post.ai_generated !== true) errors.push('有影片(AI 配音)的草稿 ai_generated 要是 true');
    if (!/AI\s*合成語音/.test(text)) errors.push('有影片的草稿內文要標示「AI 合成語音」'); // 和 codex-live 的判斷一致(空白可有可無)
  }
  const status = errors.length ? 'fail' : pending ? 'pending' : 'pass';
  return { status, errors, warnings };
}
