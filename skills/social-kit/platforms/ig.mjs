// Instagram 專業帳號(Instagram API with Facebook Login)。
// 讀:Business Discovery(只能讀商業 / 創作者帳號)。發:容器 → 輪詢 FINISHED → media_publish;媒體必須是公開網址,圖片只收 JPEG。
import { graph, sleep } from '../scripts/_lib.mjs';

const POLL_MS = Number(process.env.SK_POLL_MS || 5000);
const POLL_MAX = Number(process.env.SK_POLL_MAX || 60);

export async function waitContainer(cfg, platform, id, token, field) {
  for (let i = 0; i < POLL_MAX; i++) {
    const j = await graph(cfg, platform, 'GET', `/${id}`, { fields: field }, token);
    const st = j[field];
    if (st === 'FINISHED' || st === 'PUBLISHED') return;
    if (st === 'ERROR' || st === 'EXPIRED') throw new Error(`容器狀態 ${st}${j.error_message ? `:${j.error_message}` : ''}`);
    await sleep(POLL_MS);
  }
  throw new Error('容器處理逾時');
}

export default {
  name: 'ig',
  label: 'Instagram',
  limits: { text: 2200, hashtags: 30, links: 0, requiresMedia: true, imageFormats: ['jpeg'], maxVideoSec: 90, aiLabelApi: false },
  readScopes: ['instagram_basic', 'instagram_manage_insights', 'pages_read_engagement'],
  publishScopes: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'],
  needsPublicUrl: true,

  async fetchSources({ cfg, token, account }, src) {
    const me = account.platforms.ig.ig_user_id;
    const fields = `business_discovery.username(${src.username}){media.limit(20){id,caption,permalink,timestamp,username}}`;
    const j = await graph(cfg, 'ig', 'GET', `/${me}`, { fields }, token);
    return (j.business_discovery?.media?.data || []).map((m) => ({ id: m.id, author: m.username || src.username, text: m.caption || '', permalink: m.permalink, timestamp: m.timestamp }));
  },

  async publish(ctx, post, media) {
    const { cfg, token, account } = ctx;
    const me = account.platforms.ig.ig_user_id;
    const m = media[0];
    if (!m?.url) throw new Error('IG 需要媒體的公開網址');
    const params = m.type === 'video' ? { media_type: 'REELS', video_url: m.url, caption: post.text } : { image_url: m.url, caption: post.text };
    const c = await graph(cfg, 'ig', 'POST', `/${me}/media`, params, token);
    await waitContainer(cfg, 'ig', c.id, token, 'status_code');
    ctx.phase = 'final';
    const p = await graph(cfg, 'ig', 'POST', `/${me}/media_publish`, { creation_id: c.id }, token);
    let permalink = null;
    try { permalink = (await graph(cfg, 'ig', 'GET', `/${p.id}`, { fields: 'permalink' }, token)).permalink; } catch { /* 查不到不影響發布結果 */ }
    return { id: p.id, permalink };
  },

  async quota({ cfg, token, account }) {
    const j = await graph(cfg, 'ig', 'GET', `/${account.platforms.ig.ig_user_id}/content_publishing_limit`, { fields: 'quota_usage,config' }, token);
    const d = j.data?.[0] || {};
    return { used: d.quota_usage ?? 0, limit: d.config?.quota_total ?? 100 };
  },
};
