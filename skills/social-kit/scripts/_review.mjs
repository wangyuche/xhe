// social-kit:總覽頁資料解析(review.mjs、approve.mjs、publish.mjs 共用)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function pageDataOf(html) {
  const m = html.match(/<script type="application\/json" id="sk-data">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('頁面沒有 sk-data');
  return JSON.parse(m[1].replace(/\\u003c/g, '<'));
}

/** 讀某天某版本(generatedAt)的歷史總覽頁資料;沒有回 null。 */
export function historyPage(ws, date, generatedAt) {
  if (!/^[0-9TZ-]+$/.test(String(generatedAt))) return null;
  const p = join(ws, 'review', `${date}-${generatedAt}.html`);
  return existsSync(p) ? pageDataOf(readFileSync(p, 'utf8')) : null;
}
