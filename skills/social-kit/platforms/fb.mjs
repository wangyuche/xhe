// Facebook 粉專。讀別人粉專要 Page Public Content Access(App Review),發文用粉專 token。
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { graph } from '../scripts/_lib.mjs';

export default {
  name: 'fb',
  label: 'Facebook 粉專',
  limits: { text: 63206, hashtags: 30, links: 10, requiresMedia: false, imageFormats: ['jpeg', 'png'], maxVideoSec: 90, aiLabelApi: false },
  readScopes: ['pages_read_engagement', 'pages_read_user_content'],
  readFeature: 'Page Public Content Access',
  publishScopes: ['pages_manage_posts', 'pages_read_engagement', 'pages_show_list'],
  needsPublicUrl: false,

  async fetchSources({ cfg, token }, src) {
    const j = await graph(cfg, 'fb', 'GET', `/${src.page_id}/posts`, { fields: 'id,message,permalink_url,created_time,from{name}', limit: 20 }, token);
    return (j.data || []).map((p) => ({ id: p.id, author: p.from?.name || src.page_id, text: p.message || '', permalink: p.permalink_url, timestamp: p.created_time }));
  },

  async publish(ctx, post, media) {
    const { cfg, token, account } = ctx;
    const pageId = account.platforms.fb.page_id;
    let j;
    ctx.phase = 'final'; // 以下任一 POST 送出後失敗都可能已發出
    if (!media.length) {
      j = await graph(cfg, 'fb', 'POST', `/${pageId}/feed`, { message: post.text, link: post.link }, token);
    } else {
      const m = media[0];
      const form = new FormData();
      form.append('source', new Blob([readFileSync(m.path)]), basename(m.path));
      if (m.type === 'video') j = await graph(cfg, 'fb-video', 'POST', `/${pageId}/videos`, { description: post.text }, token, form, { timeoutMs: Number(process.env.SK_UPLOAD_TIMEOUT_MS || 30 * 60000) });
      else j = await graph(cfg, 'fb', 'POST', `/${pageId}/photos`, { caption: post.text }, token, form, { timeoutMs: Number(process.env.SK_UPLOAD_TIMEOUT_MS || 10 * 60000) });
    }
    const id = j.post_id || j.id;
    let permalink = null;
    try { permalink = (await graph(cfg, 'fb', 'GET', `/${id}`, { fields: 'permalink_url' }, token)).permalink_url; } catch { /* 影片剛上傳時可能還查不到 */ }
    return { id, permalink };
  },

  async quota() { return null; },
};
