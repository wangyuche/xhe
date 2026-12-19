// social-kit:草稿共用(雜湊、讀取、列舉)。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { sha256, inside, listDirs, readJSON } from './_lib.mjs';

export const POST_KEYS = ['account', 'platform', 'kind', 'text', 'media', 'link', 'source', 'ai_generated', 'video_pending'];

export function loadPost(dir) {
  const p = join(dir, 'post.json');
  if (!existsSync(p)) throw new Error(`缺 post.json:${dir}`);
  return JSON.parse(readFileSync(p, 'utf8'));
}

/** 媒體路徑:post.json 裡寫相對草稿目錄的路徑(例如 media/1.jpg);回傳絕對路徑,不在草稿目錄的 media/ 底下就丟錯。 */
/** 下一個媒體檔名 media/<n>.jpg:取 media/ 既有檔與 post.media 的最大編號 + 1(不覆寫既有檔) */
export function nextMediaRel(dir, post) {
  const nums = [...(post.media || []).map((m) => m.path), ...(existsSync(join(dir, 'media')) ? readdirSync(join(dir, 'media')).map((f) => `media/${f}`) : [])]
    .map((p) => Number((/^media\/(\d+)\./.exec(p) || [])[1])).filter((n) => n > 0);
  return `media/${(nums.length ? Math.max(...nums) : 0) + 1}.jpg`;
}
export function mediaAbs(dir, m) {
  if (!m || typeof m.path !== 'string') throw new Error('media 項目缺 path');
  if (isAbsolute(m.path)) throw new Error(`media 路徑要相對草稿目錄(例如 media/1.jpg):${m.path}`);
  const abs = join(dir, m.path);
  if (!inside(abs, join(dir, 'media'))) throw new Error(`media 檔要在草稿的 media/ 底下:${m.path}`);
  return abs;
}

/** draft-hash:post.json 原始位元組 + media 列出的每個檔案內容(依路徑排序)。不含 published.json / lint.json / video-brief.json。 */
export function draftHash(dir) {
  const raw = readFileSync(join(dir, 'post.json'));
  const post = JSON.parse(raw.toString('utf8'));
  const parts = [`post.json\0${sha256(raw)}`];
  const media = [...(post.media || [])].sort((a, b) => String(a.path).localeCompare(String(b.path)));
  for (const m of media) {
    const abs = mediaAbs(dir, m);
    if (!existsSync(abs)) throw new Error(`媒體檔不存在:${m.path}`);
    parts.push(`${m.path}\0${sha256(readFileSync(abs))}`);
  }
  return sha256(parts.join('\n'));
}

/** 列出某天某帳號的草稿編號(數字排序) */
export function draftNumbers(accountDir, date) {
  // 只算有 post.json 的(next 建了目錄卻沒寫成的不算,不會卡住整天;下次 next 會重用這個編號)
  return listDirs(join(accountDir, 'drafts', date)).filter((d) => /^\d+$/.test(d) && existsSync(join(accountDir, 'drafts', date, d, 'post.json'))).map(Number).sort((a, b) => a - b);
}

export function sourcesFile(accountDir, date) { return join(accountDir, 'drafts', date, 'sources.json'); }
export function loadSources(accountDir, date) { return readJSON(sourcesFile(accountDir, date), { items: [], unavailable: [] }); }

export function relTo(base, p) { return relative(base, p); }
