// social-kit:總覽頁資料解析(review.mjs、approve.mjs、publish.mjs 共用)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function pageDataOf(html) {
  // 取最後一個(review.mjs 把真正的資料放在頁尾;前面內容就算被注入同名區塊也不採用)
  const all = [...html.matchAll(/<script type="application\/json" id="sk-data">([\s\S]*?)<\/script>/g)];
  const m = all.at(-1);
  if (!m) throw new Error('頁面沒有 sk-data');
  if (all.length > 1) throw new Error('頁面有多個 sk-data(可能被注入),不採用');
  return JSON.parse(m[1].replace(/\\u003c/g, '<'));
}

/** 讀某天某版本(generatedAt)的歷史總覽頁資料;沒有回 null。 */
export function historyPage(ws, date, generatedAt) {
  if (!/^[0-9TZ-]+$/.test(String(generatedAt))) return null;
  const p = join(ws, 'review', `${date}-${generatedAt}.html`);
  return existsSync(p) ? pageDataOf(readFileSync(p, 'utf8')) : null;
}
