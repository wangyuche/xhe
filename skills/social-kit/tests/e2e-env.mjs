#!/usr/bin/env node
// 端對端測試環境:建立暫存工作區(帳號 cat 已啟用、token 已放;帳號 dog 已建立)、啟動假 Graph API,
// 寫出 <root>/env.sh(export 測試模式環境變數),然後一直執行到收到 SIGTERM(結束時刪掉暫存,--keep 保留)。
//   node tests/e2e-env.mjs <root 目錄(不存在才建)> [--keep]
// 用法:source <root>/env.sh 後執行 claude -p --agent social-editor "<簡報>";agent 的 Bash 與 hook 會繼承這些變數。
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(process.argv[2] || '');
const keep = process.argv.includes('--keep');
if (!process.argv[2] || existsSync(root)) { console.error('用法:node e2e-env.mjs <不存在的 root 目錄> [--keep]'); process.exit(2); }
const ws = join(root, 'ws'), store = join(root, 'store'), keychain = join(root, 'keychain'), guard = join(root, 'guard');
for (const d of [ws, store, keychain, guard]) mkdirSync(d, { recursive: true });
const sa = join(root, 'sa.json'); writeFileSync(sa, '{"type":"service_account"}'); chmodSync(sa, 0o600);
const cfg = join(root, 'config');
writeFileSync(cfg, `SK_WORKSPACE=${ws}\nSK_GCS_BUCKET=fake-bucket\nSK_GCS_SA_KEY_FILE=${sa}\nSK_META_APP_ID=123\n`); chmodSync(cfg, 0o600);

const PERSONA = `## 定位與人設\n開遊戲周邊店的橘貓店長小橘,熱愛《星夜》。\n## 口吻與用語\n輕鬆、會自嘲,句尾偶爾加「喵」。\n## 禁用詞與禁忌話題\n- 外掛\n- 私服\n- 帳號買賣\n## emoji 與 hashtag\n每則 1–3 個 hashtag,常用 #星夜。emoji 最多 2 個。\n## AI 標示語\n(本圖為 AI 生成)\n## 範例貼文\n店長今天又被新角色電到了喵,錢包先生請保重 #星夜\n## 圖片風格\n暖橘色、手繪感;文字卡用米白底 #f6e7d2、深咖啡字 #4a2c14。\n## 影片風格\n先不做。\n## 聲音\n\n## 內容主題\n《星夜》的新角色、活動、改版、玩家日常。\n`;
const account = (id) => ({ id, name: id === 'cat' ? '星夜貓店長' : '狗狗副店長', platforms: { fb: { page_id: '1000000001' }, ig: { ig_user_id: '17841400000000001' }, threads: { user_id: '17840000000000002' } },
  daily: { fb: 1, ig: 1, threads: 2 }, reshare_max: 2, sources: [{ platform: 'ig', username: 'gamenews', game: '星夜' }, { platform: 'threads', username: 'noperm', game: '星夜' }, { platform: 'fb', page_id: '123456789', game: '星夜' }],
  games: ['星夜'], video: null, hashtags_max: 3 });
for (const id of ['cat', 'dog']) {
  const ad = join(ws, 'accounts', id);
  for (const d of ['state', 'drafts', 'recordings']) mkdirSync(join(ad, d), { recursive: true });
  writeFileSync(join(ad, 'account.json'), JSON.stringify(account(id), null, 1));
  writeFileSync(join(ad, 'persona.md'), id === 'cat' ? PERSONA : PERSONA.replace('開遊戲周邊店的橘貓店長小橘,熱愛《星夜》。', '狗狗副店長阿柴,熱血的柴犬玩家。').replace('輕鬆、會自嘲,句尾偶爾加「喵」。', '熱血、直接,常說「衝啦」「汪」。').replace('店長今天又被新角色電到了喵', '副店長今天又被王打趴了汪'));
  writeFileSync(join(ad, 'state', 'seen.json'), '{}\n');
  writeFileSync(join(ad, 'inbox.txt'), id === 'cat' ? 'https://www.threads.com/@devteam/post/XYZ\n作者:@devteam\n官方說新地圖「霜雪迴廊」下週開放,會有雪地追逐玩法,還有限定的雪貂坐騎。\n' : '');
  for (const p of ['fb', 'ig', 'threads']) writeFileSync(join(keychain, encodeURIComponent(`${id}/${p}`)), JSON.stringify({ token: `EAAtest${p}${'k'.repeat(30)}`, expires_at: Math.floor(Date.now() / 1000) + 40 * 86400, scopes: p === 'threads' ? [] : ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'instagram_manage_insights', 'pages_manage_posts'] }));
}
mkdirSync(join(ws, 'enabled'), { recursive: true });
writeFileSync(join(ws, 'enabled', 'cat'), JSON.stringify({ enabledAt: new Date().toISOString(), user_text: 'e2e' }));

const mock = spawn(process.execPath, [join(KIT, 'tests', 'mock-graph.mjs'), store], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((ok) => createInterface({ input: mock.stdout }).once('line', (l) => ok(JSON.parse(l).port)));
const base = `http://127.0.0.1:${port}`;
const env = { SK_GRAPH_BASE: base, SK_CONFIG: cfg, SK_FAKE_KEYCHAIN: keychain, SK_FAKE_STORAGE: store, SK_FAKE_STORAGE_URL: base, SK_GUARD_STATE: guard, SK_POLL_MS: '20', SK_RETRY_MS: '20' };
writeFileSync(join(root, 'env.sh'), Object.entries(env).map(([k, v]) => `export ${k}='${v}'`).join('\n') + '\n');
console.log(JSON.stringify({ root, ws, base, env: join(root, 'env.sh') }));
const stop = () => { mock.kill('SIGTERM'); if (!keep) rmSync(root, { recursive: true, force: true }); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
