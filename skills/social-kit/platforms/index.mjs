// 平台介接模組登記處。加新平台:新增 <name>.mjs(匯出同樣的介面),在這裡登記,並在 tests 加假 API 路由與案例。
// 介面:
//   name, label
//   limits: { text, hashtags, links, requiresMedia, imageFormats[], maxVideoSec, aiLabelApi }
//   readScopes[], publishScopes[]
//   fetchSources(ctx, src) -> [{ id, author, text, permalink, timestamp }](丟掉媒體網址)
//   publish(ctx, post, media) -> { id, permalink }(media:[{path, type, url?}],需要公開網址的平台由 publish.mjs 先上傳)
//   quota(ctx) -> { used, limit } 或 null
//   needsPublicUrl: bool
import fb from './fb.mjs';
import ig from './ig.mjs';
import threads from './threads.mjs';

export const PLATFORM_MODULES = { fb, ig, threads };
export function platform(name) {
  const m = PLATFORM_MODULES[name];
  if (!m) throw new Error(`不支援的平台:${name}`);
  return m;
}
