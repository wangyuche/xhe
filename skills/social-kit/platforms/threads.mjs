// Threads。讀別人:profile_posts(threads_profile_discovery,Advanced Access 才讀得到一般帳號)。
// 發:/<user>/threads 建容器 → 輪詢 → /<user>/threads_publish;圖片 / 影片要公開網址。
import { graph } from '../scripts/_lib.mjs';
import { waitContainer } from './ig.mjs';

export default {
  name: 'threads',
  label: 'Threads',
  limits: { text: 500, hashtags: 1, links: 5, requiresMedia: false, imageFormats: ['jpeg', 'png'], maxVideoSec: 300, aiLabelApi: false },
  readScopes: ['threads_basic', 'threads_profile_discovery'],
  publishScopes: ['threads_basic', 'threads_content_publish'],
  needsPublicUrl: true,

  async fetchSources({ cfg, token }, src) {
    const j = await graph(cfg, 'threads', 'GET', '/profile_posts', { username: src.username, fields: 'id,text,permalink,timestamp,username', limit: 20 }, token);
    return (j.data || []).map((p) => ({ id: p.id, author: p.username || src.username, text: p.text || '', permalink: p.permalink, timestamp: p.timestamp }));
  },

  async publish(ctx, post, media) {
    const { cfg, token, account } = ctx;
    const me = account.platforms.threads.user_id;
    const m = media[0];
    const params = { text: post.text };
    if (!m) params.media_type = 'TEXT';
    else if (m.type === 'video') Object.assign(params, { media_type: 'VIDEO', video_url: m.url });
    else Object.assign(params, { media_type: 'IMAGE', image_url: m.url });
    if (m && !m.url) throw new Error('Threads 的媒體需要公開網址');
    const c = await graph(cfg, 'threads', 'POST', `/${me}/threads`, params, token);
    if (m) await waitContainer(cfg, 'threads', c.id, token, 'status');
    ctx.phase = 'final';
    const p = await graph(cfg, 'threads', 'POST', `/${me}/threads_publish`, { creation_id: c.id }, token);
    let permalink = null;
    try { permalink = (await graph(cfg, 'threads', 'GET', `/${p.id}`, { fields: 'permalink' }, token)).permalink; } catch { /* 同上 */ }
    return { id: p.id, permalink };
  },

  async quota({ cfg, token, account }) {
    const j = await graph(cfg, 'threads', 'GET', `/${account.platforms.threads.user_id}/threads_publishing_limit`, { fields: 'quota_usage,config' }, token);
    const d = j.data?.[0] || {};
    return { used: d.quota_usage ?? 0, limit: d.config?.quota_total ?? 250 };
  },
};
