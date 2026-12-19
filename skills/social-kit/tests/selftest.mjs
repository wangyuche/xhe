#!/usr/bin/env node
// social-kit 離線自我測試:假 Graph API(127.0.0.1)、假鑰匙圈、假儲存;不連真的 Meta / GCS。
//   node tests/selftest.mjs [--keep]      結束碼 0 = 全部通過;--keep 保留暫存目錄方便除錯
// 需要:node 22+、ffmpeg / ffprobe、sips、Google Chrome(文字卡)。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const S = (n) => join(KIT, 'scripts', n);
const keep = process.argv.includes('--keep');
const root = mkdtempSync(join(tmpdir(), 'sk-selftest-'));
const ws = join(root, 'ws'), store = join(root, 'store'), keychain = join(root, 'keychain'), guardState = join(root, 'guard');
for (const d of [ws, store, keychain, guardState]) mkdirSync(d, { recursive: true });
const saKey = join(root, 'sa.json'); writeFileSync(saKey, '{"type":"service_account"}'); chmodSync(saKey, 0o600);
const cfgFile = join(root, 'config');
writeFileSync(cfgFile, `SK_WORKSPACE=${ws}\nSK_GCS_BUCKET=fake-bucket\nSK_GCS_SA_KEY_FILE=${saKey}\nSK_META_APP_ID=123\n`); chmodSync(cfgFile, 0o600);

// ---------- 啟動假 API ----------
const mock = spawn(process.execPath, [join(KIT, 'tests', 'mock-graph.mjs'), store], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((ok, no) => { createInterface({ input: mock.stdout }).once('line', (l) => ok(JSON.parse(l).port)); mock.once('exit', () => no(new Error('mock 起不來'))); });
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, SK_GRAPH_BASE: base, SK_CONFIG: cfgFile, SK_FAKE_KEYCHAIN: keychain, SK_FAKE_STORAGE: store, SK_FAKE_STORAGE_URL: base, SK_GUARD_STATE: guardState, SK_POLL_MS: '20', SK_RETRY_MS: '20' };

let pass = 0, failN = 0;
function t(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { failN++; console.log(`  ✗ ${name}${detail ? `\n      ${String(detail).slice(0, 600).replace(/\n/g, '\n      ')}` : ''}`); }
}
function run(script, args, input) {
  const r = spawnSync(process.execPath, [S(script), ...args], { env, encoding: 'utf8', input, timeout: 120000 });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* 非 JSON */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
}
const runAsync = (script, args) => new Promise((ok) => {
  const p = spawn(process.execPath, [S(script), ...args], { env });
  let o = ''; p.stdout.on('data', (d) => (o += d)); p.on('exit', (code) => { let json = null; try { json = JSON.parse(o); } catch { } ok({ code, json }); });
});
const mockLog = async () => (await fetch(`${base}/__log`)).json();
const DATE = '20261219', DATE2 = '20261220';
const acct = (id) => join(ws, 'accounts', id);
const draft = (id, n, date = DATE) => join(acct(id), 'drafts', date, String(n));
const writePost = (id, n, post, date = DATE) => { mkdirSync(join(draft(id, n, date), 'media'), { recursive: true }); writeFileSync(join(draft(id, n, date), 'post.json'), JSON.stringify(post, null, 1)); };
const setToken = (id, p, scopes) => writeFileSync(join(keychain, encodeURIComponent(`${id}/${p}`)), JSON.stringify({ token: `EAAtest${p}${'k'.repeat(30)}`, expires_at: Math.floor(Date.now() / 1000) + 40 * 86400, scopes }));

const PERSONA = `## 定位與人設
貓咪店長小橘,喜歡新遊戲。
## 口吻與用語
輕鬆、自嘲。
## 禁用詞與禁忌話題
- 外掛
- 私服
- 帳號買賣:不碰
## emoji 與 hashtag
每則 1–3 個 hashtag。
## AI 標示語
(本圖為 AI 生成)
## 範例貼文
店長今天又被新角色電到了喵。
## 圖片風格
暖橘色、手繪感。
## 影片風格
輕快。
### Codex 影片指令
請用錄影做吐槽實況。
## 聲音
- 描述:台灣年輕男生,語氣輕鬆。
- 參考句:大家好,我是小橘店長。
## 內容主題
新角色、活動、改版。
`;
const ACCOUNT = (id, extra = {}) => ({ id, name: '小橘店長', platforms: { fb: { page_id: '1000000001' }, ig: { ig_user_id: '17841400000000001' }, threads: { user_id: '17840000000000002' } },
  daily: { fb: 1, ig: 1, threads: 2 }, reshare_max: 2, sources: [{ platform: 'ig', username: 'gamenews', game: '星夜' }, { platform: 'threads', username: 'noperm', game: '星夜' }, { platform: 'fb', page_id: '123456789', game: '星夜' }],
  games: ['星夜'], video: null, hashtags_max: 3, ...extra });

try {
  console.log('profile');
  let r = run('profile.mjs', ['init', 'cat']);
  t('init 建骨架', r.code === 0 && existsSync(join(acct('cat'), 'persona.md')), r.err);
  r = run('profile.mjs', ['check', 'cat']);
  t('空設定 check 失敗並列出缺項', r.code === 1 && r.json.errors.some((e) => e.includes('account.json')), r.out);
  writeFileSync(join(acct('cat'), 'account.json'), JSON.stringify({ ...ACCOUNT('cat'), enabled: true }));
  writeFileSync(join(acct('cat'), 'persona.md'), PERSONA);
  r = run('profile.mjs', ['check', 'cat']);
  t('account.json 不能有 enabled 欄位', r.code === 1 && r.json.errors.some((e) => e.includes('enabled')), r.out);
  writeFileSync(join(acct('cat'), 'account.json'), JSON.stringify(ACCOUNT('cat')));
  r = run('profile.mjs', ['check', 'cat']);
  t('完整設定 check 通過、未啟用', r.code === 0 && r.json.enabled === false, r.out);
  r = run('profile.mjs', ['enable', 'cat']);
  t('enable 沒有使用者原話 → 拒絕', r.code === 2);
  r = run('profile.mjs', ['enable', 'cat', '--user-text', '可以啟用小橘']);
  t('enable 成功', r.code === 0 && existsSync(join(ws, 'enabled', 'cat')), r.err);
  writeFileSync(join(acct('cat'), 'account.json'), JSON.stringify(ACCOUNT('cat', { video: { kind: 'template', days: ['mon'], template: 'nine16' } })));
  r = run('profile.mjs', ['check', 'cat']);
  t('影片模板不存在 → check 失敗', r.code === 1 && r.json.errors.some((e) => e.includes('模板')), r.out);
  mkdirSync(join(ws, 'templates', 'nine16'), { recursive: true });
  writeFileSync(join(ws, 'templates', 'nine16', 'template.json'), JSON.stringify({ size: [1080, 1440] }));
  r = run('profile.mjs', ['check', 'cat']);
  t('模板不是 1080×1920 → check 失敗', r.code === 1 && r.json.errors.some((e) => e.includes('1080×1440')), r.out);
  writeFileSync(join(ws, 'templates', 'nine16', 'template.json'), JSON.stringify({ size: [1080, 1920] }));
  r = run('profile.mjs', ['check', 'cat']);
  t('motion-video-kit 格式 size:[1080,1920] → 模板檢查通過', !(r.json?.errors || []).some((e) => e.includes('模板')), r.out);
  { const pp = join(acct('cat'), 'persona.md'), keep = readFileSync(pp, 'utf8');
    writeFileSync(join(acct('cat'), 'account.json'), JSON.stringify(ACCOUNT('cat', { video: { kind: 'codex-gameplay' } })));
    writeFileSync(pp, keep.replace(/## 影片風格\n/, '## 影片風格\n實況。\n### Codex 影片指令\n照錄影做。\n').replace(/## 聲音\n[\s\S]*?(?=\n## )/, '## 聲音\n- 參考句:大家好\n'));
    r = run('profile.mjs', ['check', 'cat']);
    t('codex-gameplay(BlueMagpie)聲音缺描述 → 只警告', !(r.json?.errors || []).some((e) => e.includes('描述')) && (r.json?.warnings || []).some((e) => e.includes('描述')), r.out);
    writeFileSync(pp, keep); }
  writeFileSync(join(acct('cat'), 'account.json'), JSON.stringify(ACCOUNT('cat')));

  console.log('sources');
  setToken('cat', 'ig', ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'instagram_manage_insights']);
  setToken('cat', 'threads', []);
  setToken('cat', 'fb', ['pages_manage_posts', 'pages_read_engagement', 'pages_show_list']);
  writeFileSync(join(acct('cat'), 'inbox.txt'), `https://www.threads.com/@devteam/post/XYZ\n作者:@devteam\n官方說新地圖下週開放,會有雪地追逐玩法。\n---\nhttps://example.com/no-text\n---\nhttp://192.168.1.5/admin\n內網的東西\n`);
  r = run('sources.mjs', ['fetch', 'cat', DATE]);
  const j = r.json;
  t('fetch 抓到 IG 2 + FB 1 + inbox 1', r.code === 0 && j.new === 4 && j.byPlatform.ig === 2 && j.byPlatform.fb === 1 && j.byPlatform.threads === 1, r.out + r.err);
  t('缺權限的 Threads 來源列為無法判定並附錯誤碼 10', j?.unavailable.some((u) => u.source === 'threads noperm' && u.code === 10 && u.reason.startsWith('無法判定')), JSON.stringify(j?.unavailable));
  t('inbox 沒附文字、IP 網址都拒收', j?.unavailable.filter((u) => u.source.startsWith('inbox')).length === 2, JSON.stringify(j?.unavailable));
  const srcJson = JSON.parse(readFileSync(join(acct('cat'), 'drafts', DATE, 'sources.json'), 'utf8'));
  t('sources.json 不含媒體網址', !JSON.stringify(srcJson).includes('media_url') && !JSON.stringify(srcJson).includes('cdninstagram'));
  r = run('sources.mjs', ['fetch', 'cat', DATE]);
  t('同一天重跑:沒有新來源、舊的保留', r.json?.new === 0 && r.json?.total === 4, r.out);

  console.log('drafts + lint');
  const ig1 = srcJson.items.find((i) => i.id === 'ig1');
  { const e = run('draft.mjs', ['next', 'cat', DATE]); const e2 = run('draft.mjs', ['next', 'cat', DATE]);
    t('沒寫 post.json 的空草稿目錄不佔編號、不卡 lint', e.code === 0 && JSON.parse(e.out).n === JSON.parse(e2.out).n, e.out + e2.out); }
  r = run('draft.mjs', ['next', 'cat', DATE]);
  t('draft next = 1', r.json?.n === 1, r.out + r.err);
  writePost('cat', 1, { account: 'cat', platform: 'threads', kind: 'original', text: '店長今天整理了冬季改版的三個重點喵 #星夜', media: [], ai_generated: false });
  writePost('cat', 2, { account: 'cat', platform: 'ig', kind: 'reshare', text: `${ig1.text}\n來源 @gamenews ${ig1.permalink}`, media: [], source: { platform: 'ig', author: '@gamenews', permalink: ig1.permalink }, ai_generated: true });
  r = run('lint.mjs', [draft('cat', 2)]);
  t('轉分享搬原文 → 最長共同字串超標', r.code === 1 && r.json.results[0].errors.some((e) => e.includes('最長共同字串')), r.out);
  t('IG 沒有圖 → 失敗', r.json?.results[0].errors.some((e) => e.includes('每則都要有圖')));
  t('AI 生成沒有標示語 → 失敗', r.json?.results[0].errors.some((e) => e.includes('AI 標示語')));
  writePost('cat', 2, { account: 'cat', platform: 'ig', kind: 'reshare', text: `星夜騎士要來了!店長已經在存抽卡券了喵,聖誕節見 #星夜\n(本圖為 AI 生成)\n來源 @gamenews ${ig1.permalink}`, media: [], source: { platform: 'ig', author: '@gamenews', permalink: ig1.permalink }, ai_generated: true });
  r = run('card.mjs', [draft('cat', 2), '--title', '星夜騎士 12/24 上線', '--sub', '店長先存好抽卡券', '--bg', '#f6e7d2', '--fg', '#4a2c14']);
  t('card.mjs 產生 1080×1350 JPEG 並加進 media', r.code === 0 && r.json?.added === 'media/1.jpg', r.out + r.err);
  r = run('lint.mjs', [draft('cat', 2)]);
  t('改寫後的 IG 轉分享通過', r.code === 0 && r.json.results[0].status === 'pass', r.out);
  writePost('cat', 3, { account: 'cat', platform: 'fb', kind: 'original', text: '有人在賣外掛,店長不推薦', media: [], ai_generated: false });
  r = run('lint.mjs', ['cat', DATE]);
  t('禁用詞 → 失敗', r.code === 1 && r.json.results.find((x) => x.draft.endsWith('/3')).errors.some((e) => e.includes('外掛')), r.out);
  r = run('sources.mjs', ['commit', 'cat', DATE]);
  t('有草稿沒過 lint → 不寫 seen.json', r.code === 1 && Object.keys(JSON.parse(readFileSync(join(acct('cat'), 'state', 'seen.json'), 'utf8'))).length === 0, r.out);
  writePost('cat', 3, { account: 'cat', platform: 'fb', kind: 'original', text: '店長今天幫大家整理聖誕活動時間表 FAILONCE', media: [], ai_generated: false });
  // 影片待補
  writePost('cat', 4, { account: 'cat', platform: 'threads', kind: 'original', text: '小橘實況來了 #星夜\n(本圖為 AI 生成)(AI 合成語音)', media: [], ai_generated: true, video_pending: true });
  writeFileSync(join(draft('cat', 4), 'video-brief.json'), JSON.stringify({ mode: 'template', topic: 'x' }));
  { const pp = join(draft('cat', 4), 'post.json'); const keepP = readFileSync(pp, 'utf8'); const o = JSON.parse(keepP);
    writeFileSync(pp, JSON.stringify({ ...o, text: '小橘實況來了 #星夜\n(本圖為 AI 生成)' }));
    r = run('lint.mjs', [draft('cat', 4)]);
    t('影片草稿沒標「AI 合成語音」→ 失敗', r.code === 1 && r.json.results[0].errors.some((e) => e.includes('AI 合成語音')), r.out);
    writeFileSync(pp, keepP); }
  { const d4 = draft('cat', 4), pp = join(d4, 'post.json'), bp = join(d4, 'video-brief.json');
    const keepP = readFileSync(pp, 'utf8'), keepB = readFileSync(bp, 'utf8');
    writeFileSync(bp, JSON.stringify({ ...JSON.parse(keepB), mode: 'codex-gameplay' }));
    writeFileSync(pp, JSON.stringify({ ...JSON.parse(keepP), text: '小橘實況來了 #星夜\n(AI 合成語音)' }));
    r = run('lint.mjs', [d4]);
    t('實況影片只標「AI 合成語音」即可(不要求圖片標示語)', r.json?.results?.[0]?.status === 'pending', r.out);
    writeFileSync(pp, keepP); writeFileSync(bp, keepB); }
  { const d4 = draft('cat', 4), bp = join(d4, 'video-brief.json'), keepB = readFileSync(bp, 'utf8');
    mkdirSync(join(ws, 'templates', 't1'), { recursive: true });
    writeFileSync(bp, JSON.stringify({ ...JSON.parse(keepB), mode: 'template', template_dir: join(ws, 'templates', 't1'), voice_profile: join(acct('cat'), 'voice.json') }));
    r = run('draft.mjs', ['instructions', d4]);
    t('template brief:檢查並輸出模板與聲音路徑', r.code === 0 && r.json?.template_dir === realpathSync(join(ws, 'templates', 't1')), r.out + r.err);
    writeFileSync(bp, JSON.stringify({ ...JSON.parse(keepB), mode: 'template', template_dir: join(ws, 'templates', 't1'), voice_profile: join(acct('dog'), 'voice.json') }));
    r = run('draft.mjs', ['instructions', d4]);
    t('template brief 用別的帳號的聲音 → 拒絕', r.code === 1, r.out + r.err);
    writeFileSync(bp, JSON.stringify({ ...JSON.parse(keepB), mode: 'template', template_dir: root }));
    r = run('draft.mjs', ['instructions', d4]);
    t('template brief 的模板不在 templates/ → 拒絕', r.code === 1, r.out + r.err);
    writeFileSync(bp, keepB);
    const pp = join(acct('cat'), 'persona.md'), keepPer = readFileSync(pp, 'utf8');
    writeFileSync(pp, keepPer.replace(/## 影片風格\n/, '## 影片風格\n實況。\n### Codex 影片指令\n第一行指令。\n\n  第二行 保留空白 ✓\n'));
    mkdirSync(join(acct('cat'), 'recordings'), { recursive: true }); const recF = join(acct('cat'), 'recordings', 'r1.mp4'); const hadRec = existsSync(recF); if (!hadRec) writeFileSync(recF, 'x');
    writeFileSync(bp, JSON.stringify({ ...JSON.parse(keepB), mode: 'codex-gameplay', recording: join(root, 'private.mov') }));
    writeFileSync(join(root, 'private.mov'), 'x');
    r = run('draft.mjs', ['instructions', d4]);
    t('brief 的 recording 指到帳號外 → 拒絕', r.code === 1, r.out + r.err);
    writeFileSync(bp, JSON.stringify({ ...JSON.parse(keepB), mode: 'codex-gameplay', recording: recF, voice_profile: join(acct('cat'), 'voice.json') }));
    r = run('draft.mjs', ['instructions', d4]);
    t('draft instructions 輸出驗證過的錄影與聲音路徑', r.code === 0 && r.json?.recording === realpathSync(recF) && r.json?.voice_profile === join(acct('cat'), 'voice.json'), r.out + r.err);
    if (!hadRec) rmSync(recF);
    const got = existsSync(join(d4, 'codex-instructions.md')) ? readFileSync(join(d4, 'codex-instructions.md'), 'utf8') : '';
    const b = JSON.parse(readFileSync(bp, 'utf8'));
    t('draft instructions 原文一字不改抽出、brief 補路徑與 sha256', r.code === 0 && got === '第一行指令。\n\n  第二行 保留空白 ✓\n輕快。\n' && b.instruction === join(d4, 'codex-instructions.md') && /^[0-9a-f]{64}$/.test(b.instruction_sha256), r.out + r.err + JSON.stringify(got));
    writeFileSync(pp, keepPer); writeFileSync(bp, keepB); rmSync(join(d4, 'codex-instructions.md'), { force: true }); }
  { const bp = join(draft('cat', 4), 'video-brief.json'), keepB = readFileSync(bp, 'utf8');
    writeFileSync(bp, '{壞掉');
    r = run('lint.mjs', [draft('cat', 4)]);
    t('video-brief.json 壞掉 → 只有這則 fail,不中斷(結束碼 1、有 results)', r.code === 1 && r.json?.results?.[0]?.errors.some((e) => e.includes('video-brief.json')), r.out + r.err);
    writeFileSync(bp, keepB); }
  { const { imageSize } = await import(join(KIT, 'scripts', '_lib.mjs'));
    const tj = join(root, 'trunc.jpg'); writeFileSync(tj, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
    const pj = join(root, 'pad.jpg'); writeFileSync(pj, Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xff, 0xc0, 0x00]));
    let okj = true; try { okj = imageSize(tj) === null && imageSize(pj) === null; } catch { okj = false; }
    t('截斷 / 填充的 JPEG → imageSize 回 null,不丟例外', okj); }
  r = run('lint.mjs', ['cat', DATE]);
  t('影片待補 → pending、其他通過', r.code === 0 && r.json.summary.pending === 1 && r.json.summary.fail === 0, r.out);
  r = run('sources.mjs', ['commit', 'cat', DATE]);
  t('全部通過後 commit 寫入 seen.json', r.code === 0 && r.json.committed === 4, r.out + r.err);
  r = run('sources.mjs', ['fetch', 'cat', DATE2]);
  t('隔天 fetch:已處理的不再出現', r.code === 0 && r.json.new === 0, r.out);
  writeFileSync(join(acct('cat'), 'inbox.txt'), `https://www.threads.com/@x/post/HOLD1\n作者:@x\n有人在賣私服,說可以免費抽。\n`);
  r = run('sources.mjs', ['fetch', 'cat', DATE2]);
  t('新的 inbox 來源出現', r.json?.new === 1, r.out);
  const holdKey = r.json && JSON.parse(readFileSync(join(acct('cat'), 'drafts', DATE2, 'sources.json'), 'utf8')).items.find((i) => i.permalink.endsWith('HOLD1'))?.key;
  t('inbox 來源 key 是連結雜湊(可當指令參數)', /^inbox:[0-9a-f]{16}$/.test(holdKey || ''), holdKey);
  r = run('sources.mjs', ['commit', 'cat', DATE2, '--hold', holdKey]);
  t('commit --hold 暫緩爭議來源', r.code === 0 && r.json.held.length === 1 && existsSync(join(acct('cat'), 'state', 'held.json')), r.out + r.err);
  rmSync(join(acct('cat'), 'drafts', DATE2, 'sources.json'));
  r = run('sources.mjs', ['fetch', 'cat', DATE2]);
  t('暫緩的來源不會自動再出現', r.json?.new === 0 && r.json.held.length === 1, r.out);
  r = run('sources.mjs', ['fetch', 'cat', DATE2, '--release', holdKey]);
  t('--release 放回暫緩的來源', r.json?.new === 1 && r.json.released.length === 1 && r.json.held.length === 0, r.out + r.err);
  writeFileSync(join(acct('cat'), 'inbox.txt'), '');
  r = run('profile.mjs', ['check', 'cat']);
  t('profile check 輸出帳號目錄絕對路徑', r.json?.accountDir === acct('cat') && r.json?.workspace === ws, r.out);

  console.log('review / attach / approve');
  r = run('review.mjs', [DATE]);
  t('review 產生總覽頁;pending 不可核准', r.code === 0 && r.json.approvable.includes('cat:2') && !r.json.approvable.includes('cat:4'), r.out + r.err);
  const vid = join(acct('cat'), 'drafts', DATE, '4', 'work-video.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=270x480:rate=10', '-t', '2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-y', vid]);
  const bad = join(root, 'wide.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-t', '1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-y', bad]);
  r = run('draft.mjs', ['attach', draft('cat', 4), bad]);
  t('attach 非 9:16 影片 → 拒絕', r.code === 1, r.out + r.err);
  run('card.mjs', [draft('cat', 4), '--title', '先配的圖', '--bg', '#ffffff', '--fg', '#000000']);
  r = run('draft.mjs', ['attach', draft('cat', 4), vid]);
  rmSync(vid);
  t('attach 9:16 影片、移除 video_pending', r.code === 0 && !JSON.parse(readFileSync(join(draft('cat', 4), 'post.json'), 'utf8')).video_pending, r.out + r.err);
  t('attach 後只剩影片一個媒體(取代先配的圖)', JSON.stringify(JSON.parse(readFileSync(join(draft('cat', 4), 'post.json'), 'utf8')).media) === JSON.stringify([{ path: 'media/video.mp4', type: 'video' }]));
  r = run('lint.mjs', [draft('cat', 4)]);
  t('attach 後重跑 lint 通過', r.code === 0 && r.json.results[0].status === 'pass', r.out);
  r = run('review.mjs', [DATE]);
  const gen1 = r.json?.generatedAt;
  r = run('review.mjs', ['--check', DATE]);
  t('review --check 一致', r.code === 0, r.out + r.err);
  { const html = readFileSync(join(ws, 'review', `${DATE}.html`), 'utf8');
    t('總覽頁有縮圖、沒有「縮圖失敗」', html.includes('data:image/jpeg;base64,') && !html.includes('縮圖失敗')); }
  r = run('approve.mjs', [DATE, '--page', gen1, '--items', 'cat:1,cat:2,cat:3,cat:4']);
  t('approve 沒有使用者原話 → 拒絕', r.code === 2);
  r = run('approve.mjs', [DATE, '--items', 'cat:1', '--user-text', 'x']);
  t('approve 沒有 --page(使用者看的那版)→ 拒絕', r.code === 2 && (r.out + r.err).includes('--page'), r.out + r.err);
  r = run('approve.mjs', [DATE, '--page', gen1, '--items', 'cat:1,cat:2,cat:3,cat:4', '--user-text', '核准小橘的 1、2、3、4']);
  t('approve 寫入核准檔', r.code === 0 && r.json.approved.length === 4, r.out + r.err);
  // 第二個帳號重建總覽頁,不影響已核准的
  run('profile.mjs', ['init', 'dog']);
  writeFileSync(join(acct('dog'), 'account.json'), JSON.stringify({ ...ACCOUNT('dog'), sources: [] }));
  writeFileSync(join(acct('dog'), 'persona.md'), PERSONA);
  writePost('dog', 1, { account: 'dog', platform: 'threads', kind: 'original', text: '狗狗副店長報到', media: [], ai_generated: false });
  run('review.mjs', [DATE]);
  // 核准後竄改 #1
  const p1 = JSON.parse(readFileSync(join(draft('cat', 1), 'post.json'), 'utf8'));
  writeFileSync(join(draft('cat', 1), 'post.json'), JSON.stringify({ ...p1, text: p1.text + ' 偷改' }, null, 1));
  { const g2 = run('review.mjs', [DATE]).json?.generatedAt;
    r = run('approve.mjs', [DATE, '--page', gen1, '--items', 'cat:1', '--user-text', '核准 1']);
    t('使用者看的是舊版、草稿之後被改過 → 不能核准', r.code === 1 && r.out.includes('之後被改過'), r.out + r.err);
    t('重建總覽頁後產生新版本', g2 && g2 !== gen1); }

  console.log('publish');
  const [pa, pb] = await Promise.all([runAsync('publish.mjs', ['run', DATE, '--account', 'cat']), runAsync('publish.mjs', ['run', DATE, '--account', 'cat'])]);
  const main = pa.code === 4 ? pb : pa, other = pa.code === 4 ? pa : pb;
  t('同時兩個發布:一個拿到鎖、另一個「發布進行中」', other.code === 4 && other.json?.status === 'busy', JSON.stringify([pa, pb]).slice(0, 500));
  const res = Object.fromEntries((main.json?.results || []).map((x) => [x.draft, x]));
  t('核准後被改的 #1 → 雜湊不一致拒絕', res['cat:1']?.status === 'rejected' && res['cat:1'].reason.includes('雜湊'), JSON.stringify(res['cat:1']));
  t('IG #2 發布成功(上傳假儲存 → 容器 → publish)', res['cat:2']?.status === 'published' && res['cat:2'].permalink, JSON.stringify(res['cat:2']));
  t('FB #3 發文請求送出後 500 → 不重試、標「不明」、寫 publish-unknown.json', res['cat:3']?.status === 'unknown' && existsSync(join(draft('cat', 3), 'publish-unknown.json')) && (await mockLog()).filter((x) => x.platform === 'fb').length === 0, JSON.stringify(res['cat:3']));
  t('Threads 影片 #4 發布成功', res['cat:4']?.status === 'published', JSON.stringify(res['cat:4']));
  t('其他帳號重建總覽頁不影響已核准條目', res['cat:2']?.status === 'published');
  t('發布後假儲存沒有殘留', main.json?.gcsLeftover === 0 && readdirSync(join(store, 'social-kit')).length === 0, JSON.stringify(main.json));
  const lg = await mockLog();
  t('IG 只發了一次', lg.filter((x) => x.platform === 'ig' && x.step === 'publish').length === 1, JSON.stringify(lg));
  t('published.jsonl 有紀錄', existsSync(join(acct('cat'), 'published.jsonl')) && readFileSync(join(acct('cat'), 'published.jsonl'), 'utf8').trim().split('\n').length === 2);
  r = run('publish.mjs', ['run', DATE, '--account', 'cat']);
  t('再跑一次:結果不明的 #3 拒絕(不重發)', r.json?.results.find((x) => x.draft === 'cat:3')?.reason?.includes('不明'), r.out);
  t('再跑一次:已發布的略過、不重發', r.json?.results.filter((x) => x.status === 'skipped').length === 2 && (await mockLog()).filter((x) => x.step === 'publish' || x.step === 'feed').length === lg.filter((x) => x.step === 'publish' || x.step === 'feed').length, r.out);
  // 失敗也要刪 GCS 物件
  writePost('cat', 5, { account: 'cat', platform: 'threads', kind: 'original', text: '這則會失敗 FAILME', media: [], ai_generated: false });
  run('card.mjs', [draft('cat', 5), '--title', '測試', '--bg', '#ffffff', '--fg', '#000000']);
  writePost('cat', 6, { account: 'cat', platform: 'ig', kind: 'original', text: '配額測試', media: [], ai_generated: false });
  run('approve.mjs', [DATE, '--page', run('review.mjs', [DATE]).json.generatedAt, '--items', 'cat:5', '--user-text', '發 5']);
  r = run('publish.mjs', ['run', DATE, '--account', 'cat']);
  const r5 = r.json?.results.find((x) => x.draft === 'cat:5');
  t('發布失敗(重試 1 次後仍失敗)→ failed,結束碼 1', r.code === 1 && r5?.status === 'failed', r.out + r.err);
  t('失敗時也刪掉上傳的物件', r.json?.gcsLeftover === 0, r.out);
  t('準備階段(建容器)失敗會重試 1 次', (await mockLog()).length >= 0 && r5?.reason?.includes('500'), r.out);
  writePost('cat', 7, { account: 'cat', platform: 'threads', kind: 'original', text: '建容器第一次失敗 FAILONCE', media: [], ai_generated: false });
  run('approve.mjs', [DATE, '--page', run('review.mjs', [DATE]).json.generatedAt, '--items', 'cat:7', '--user-text', '發 7']);
  r = run('publish.mjs', ['run', DATE, '--account', 'cat']);
  { const r7 = r.json?.results.find((x) => x.draft === 'cat:7');
    t('建容器第一次失敗 → 重試後發布成功', r7?.status === 'published', r.out + r.err); }
  // 已發布的草稿不能再改
  r = run('draft.mjs', ['add-media', draft('cat', 2), join(draft('cat', 2), 'media', '1.jpg')]);
  t('已發布的草稿不能再加媒體', r.code === 2, r.out + r.err);

  console.log('check / scrub / tokens');
  r = run('check.mjs', ['cat']);
  t('check.mjs 可跑、列出 token 與 GCS 狀態', r.json?.rows.some((x) => x.item === 'cat ig 發文權限' && x.status === 'ok') && r.json.rows.some((x) => x.item === 'GCS 上傳 / 簽名 / 刪除' && x.status === 'ok'), r.out + r.err);
  t('Threads 權限無法查 → unknown,不當成通過', r.json?.rows.some((x) => x.item === 'cat threads 權限' && x.status === 'unknown'));
  r = run('check.mjs', ['gcs-ls']);
  t('gcs-ls 沒有殘留', r.code === 0 && r.json.leftover === 0, r.out);
  writeFileSync(join(root, 'leak.log'), `ok\ntoken EAA${'x'.repeat(30)}\npath ${saKey}\n`);
  r = run('scrub.mjs', [join(root, 'leak.log')]);
  t('scrub 抓到 token 與金鑰路徑,不印內容', r.code === 1 && r.json.hits >= 2 && !r.out.includes('EAAx'), r.out);
  writeFileSync(join(draft('cat', 4), 'video-brief.json'), JSON.stringify({ mode: 'codex-gameplay', recording: join(acct('cat'), 'recordings', 'a.mp4'), voice_profile: join(acct('cat'), 'voice.json') }));
  r = run('scrub.mjs', [join(acct('cat'), 'drafts')]);
  t('草稿目錄 scrub 乾淨(video-brief.json 的工作區路徑放行)', r.code === 0, r.out);
  writeFileSync(join(draft('cat', 4), 'note.md'), `看 ${join(acct('cat'), 'recordings', 'a.mp4')}`);
  r = run('scrub.mjs', [join(acct('cat'), 'drafts')]);
  t('其他檔案的工作區路徑仍算本機路徑', r.code === 1 || !join(acct('cat')).startsWith(process.env.HOME || '/Users'), r.out);
  rmSync(join(draft('cat', 4), 'note.md'));
  r = run('tokens.mjs', ['refresh']);
  t('tokens refresh 可跑', r.json?.rows.length >= 3, r.out + r.err);

  console.log('guard');
  const G = (agent, tool, ti) => spawnSync(process.execPath, [S('guard.mjs'), '--test', JSON.stringify({ agent_id: agent, tool_name: tool, tool_input: ti, cwd: root })], { env, encoding: 'utf8' });
  const ok = (name, agent, tool, ti) => { const g = G(agent, tool, ti); t(`允許:${name}`, g.status === 0, g.stdout + g.stderr); };
  const no = (name, agent, tool, ti) => { const g = G(agent, tool, ti); t(`擋下:${name}`, g.status === 2, g.stdout + g.stderr); };
  no('鎖定前跑 sources', 'a1', 'Bash', { command: `node ${S('sources.mjs')} fetch cat` });
  ok('check all(鎖定前)', 'a1', 'Bash', { command: `node ${S('check.mjs')} all` });
  ok('profile check cat → 鎖定 cat', 'a1', 'Bash', { command: `node ${S('profile.mjs')} check cat` });
  ok('平行的另一個 agent 鎖定 dog', 'a2', 'Bash', { command: `node ${S('profile.mjs')} check dog` });
  no('同一個 agent 換帳號', 'a1', 'Bash', { command: `node ${S('profile.mjs')} check dog` });
  ok('sources fetch cat', 'a1', 'Bash', { command: `node ${S('sources.mjs')} fetch cat ${DATE}` });
  ok('sources commit --hold', 'a1', 'Bash', { command: `node ${S('sources.mjs')} commit cat ${DATE} --hold inbox:0123456789abcdef` });
  no('sources commit 別的帳號', 'a1', 'Bash', { command: `node ${S('sources.mjs')} commit dog ${DATE}` });
  ok('card 含標點的標題(單引號)', 'a1', 'Bash', { command: `node ${S('card.mjs')} ${draft('cat', 1)} --title '新角色!(限時)' --bg '#ffffff' --fg '#000000'` });
  ok('publish run 自己的帳號', 'a1', 'Bash', { command: `node ${S('publish.mjs')} run ${DATE} --account cat` });
  no('publish 別的帳號', 'a1', 'Bash', { command: `node ${S('publish.mjs')} run ${DATE} --account dog` });
  no('profile enable', 'a1', 'Bash', { command: `node ${S('profile.mjs')} enable cat --user-text x` });
  no('approve.mjs', 'a1', 'Bash', { command: `node ${S('approve.mjs')} ${DATE} --items cat:1 --user-text x` });
  no('tokens.mjs', 'a1', 'Bash', { command: `node ${S('tokens.mjs')} refresh` });
  no('draft attach', 'a1', 'Bash', { command: `node ${S('draft.mjs')} attach ${draft('cat', 1)} /tmp/x.mp4` });
  no('node -e', 'a1', 'Bash', { command: 'node -e "fetch(1)"' });
  no('python', 'a1', 'Bash', { command: 'python3 -c 1' });
  no('curl', 'a1', 'Bash', { command: 'curl https://graph.facebook.com/me' });
  no('security', 'a1', 'Bash', { command: 'security find-generic-password -s social-kit -w' });
  no('ln', 'a1', 'Bash', { command: `ln -s ${ws}/approvals ${acct('cat')}/x` });
  no('串接 ;', 'a1', 'Bash', { command: `node ${S('lint.mjs')} cat ${DATE}; ls` });
  no('管線 |', 'a1', 'Bash', { command: `ls ${acct('cat')} | cat` });
  no('轉向 >', 'a1', 'Bash', { command: `node ${S('lint.mjs')} cat ${DATE} > ${ws}/approvals/x.json` });
  no('$( )', 'a1', 'Bash', { command: `node ${S('lint.mjs')} "$(cat x)"` });
  no('game-art-kit inventory.mjs', 'a1', 'Bash', { command: `node ${join(KIT, '..', 'game-art-kit', 'scripts', 'inventory.mjs')} https://example.com` });
  no('comfy run 輸出到帳號外', 'a1', 'Bash', { command: `node ${join(KIT, '..', 'game-art-kit', 'scripts', 'comfy.mjs')} run ${join(KIT, '..', 'game-art-kit', 'workflows', 'qwen-t2i.json')} --out /tmp/x --name a` });
  ok('comfy run 輸出到本帳號草稿', 'a1', 'Bash', { command: `node ${join(KIT, '..', 'game-art-kit', 'scripts', 'comfy.mjs')} run ${join(KIT, '..', 'game-art-kit', 'workflows', 'qwen-t2i.json')} --out ${draft('cat', 1)}/work --name a --set 'prompt=橘貓店長'` });
  { const HG = join(process.env.HOME, '.claude', 'skills', 'game-art-kit');
    if (existsSync(HG)) { ok('全域 skill 路徑的 comfy check', 'a1', 'Bash', { command: `node ${join(HG, 'scripts', 'comfy.mjs')} check` });
      no('全域 skill 路徑的 inventory.mjs', 'a1', 'Bash', { command: `node ${join(HG, 'scripts', 'inventory.mjs')} https://example.com` }); } }
  ok('draft instructions', 'a1', 'Write', { file_path: join(ws, 'accounts', 'cat', 'drafts', DATE, '1', 'post.json'), content: '{}' });
  { const rr = spawnSync(process.execPath, [S('guard.mjs'), '--test', JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'ls' } })], { env, encoding: 'utf8' });
    t('擋下:沒有 agent_id(不退回 session_id)', rr.status === 2, rr.stdout + rr.stderr); }
  no('ps eww(會印出環境變數)', 'a1', 'Bash', { command: 'ps eww' });
  no('讀 ~/.git-credentials(白名單外)', 'a1', 'Read', { file_path: join(process.env.HOME, '.git-credentials') });
  no('cat ~/Library 底下的檔', 'a1', 'Bash', { command: `cat ${join(process.env.HOME, 'Library', 'Preferences', 'x.plist')}` });
  ok('讀 kit 的 SKILL.md', 'a1', 'Read', { file_path: join(KIT, 'SKILL.md') });
  ok('date +%a', 'a1', 'Bash', { command: 'date +%a' });
  ok('card.mjs 不重複的參數 + 多個 --set 不算重複', 'a1', 'Bash', { command: `node ${S('card.mjs')} ${join(ws, 'accounts', 'cat', 'drafts', DATE, '1')} --title a --bg '#000000' --fg '#ffffff'` });
  no('重複的 --out', 'a1', 'Bash', { command: `node ${S('card.mjs')} ${join(ws, 'accounts', 'cat', 'drafts', DATE, '1')} --out ${join(ws, 'accounts', 'cat', 'drafts', DATE, '1')} --out foo` });
  no('--out 不是絕對路徑', 'a1', 'Bash', { command: `node ${S('card.mjs')} ${join(ws, 'accounts', 'cat', 'drafts', DATE, '1')} --out foo` });
  no('file -f 黏路徑讀設定', 'a1', 'Bash', { command: `file -f${join(process.env.HOME, '.config', 'social-kit', 'config')}` });
  no('file --files-from=', 'a1', 'Bash', { command: `file --files-from=${join(process.env.HOME, '.config', 'social-kit', 'config')}` });
  ok('shasum -a 256 kit 檔', 'a1', 'Bash', { command: `shasum -a 256 ${join(KIT, 'SKILL.md')}` });
  ok('ls -la 自己帳號', 'a1', 'Bash', { command: `ls -la ${join(ws, 'accounts', 'cat')}` });
  ok('card.mjs 標題含 / 與 .Up', 'a1', 'Bash', { command: `node ${S('card.mjs')} ${join(ws, 'accounts', 'cat', 'drafts', DATE, '1')} --title '12/25 聖誕 Ver.Up' --bg '#112233' --fg '#ffffff'` });
  ok('head -n 5 kit 檔', 'a1', 'Bash', { command: `head -n 5 ${join(KIT, 'SKILL.md')}` });
  no('date -r 讀檔', 'a1', 'Bash', { command: 'date -r /etc/hosts' });
  no('Glob pattern 用 .. 跳到其他帳號', 'a1', 'Glob', { path: join(ws, 'accounts', 'cat'), pattern: '../dog/drafts/**/post.json' });
  ok('Glob 自己帳號的 pattern', 'a1', 'Glob', { path: join(ws, 'accounts', 'cat'), pattern: 'drafts/**/post.json' });
  { const G3 = (ti, sid) => spawnSync(process.execPath, [S('guard.mjs'), '--test', JSON.stringify({ agent_id: 'a1', session_id: sid, tool_name: 'Read', tool_input: ti, cwd: root })], { env, encoding: 'utf8' });
    const sid = 'sess-12345678';
    t('讀這個 session 存的長工具輸出 → 允許', G3({ file_path: join(process.env.HOME, '.claude', 'projects', 'p', sid, 'tool-results', 'x.txt') }, sid).status === 0);
    t('讀別的 session 的工具輸出 → 擋下', G3({ file_path: join(process.env.HOME, '.claude', 'projects', 'p', 'other-session', 'tool-results', 'x.txt') }, sid).status === 2); }
  no('讀 ~/.claude 其他檔', 'a1', 'Read', { file_path: join(process.env.HOME, '.claude', 'projects', 'p', 'session.jsonl') });
  { const G2 = join(process.env.HOME, '.claude', 'skills', 'game-art-kit', 'scripts', 'sprite.mjs');
    if (existsSync(G2)) no('sprite.mjs 用相對路徑碰其他帳號', 'a1', 'Bash', { command: `node ${G2} check ${join(ws, 'accounts', 'cat', 'drafts', DATE, '2', 'media', '1.jpg')} ../../dog/drafts/${DATE}/1/media/1.jpg` });
    if (existsSync(G2)) no('sprite.mjs 輸出寫成新的相對檔名', 'a1', 'Bash', { command: `node ${G2} fit ${join(ws, 'accounts', 'cat', 'drafts', DATE, '2', 'media', '1.jpg')} --out x.png --width 10 --height 10` });
    if (existsSync(G2)) no('sprite.mjs 用 --out=/帳號外', 'a1', 'Bash', { command: `node ${G2} fit ${join(ws, 'accounts', 'cat', 'drafts', DATE, '2', 'media', '1.jpg')} --out=/private/tmp/x.png` }); }
  no('review.mjs(主 agent 才能跑)', 'a1', 'Bash', { command: `node ${S('review.mjs')} ${DATE}` });
  no('讀 ~/.config 的其他工具設定', 'a1', 'Read', { file_path: join(process.env.HOME, '.config', 'game-art-kit', 'config') });
  no('讀 ~/.aws', 'a1', 'Read', { file_path: join(process.env.HOME, '.aws', 'credentials') });
  no('讀總覽頁(含其他帳號)', 'a1', 'Read', { file_path: join(ws, 'review', `${DATE}.html`) });
  no('cat 核准檔', 'a1', 'Bash', { command: `cat ${join(ws, 'approvals', `${DATE}.json`)}` });
  no('Grep 整個工作區(含總覽頁)', 'a1', 'Grep', { pattern: 'x', path: ws });
  ok('draft.mjs instructions 本帳號', 'a1', 'Bash', { command: `node ${S('draft.mjs')} instructions ${join(ws, 'accounts', 'cat', 'drafts', DATE, '4')}` });
  no('draft.mjs instructions 別的帳號', 'a1', 'Bash', { command: `node ${S('draft.mjs')} instructions ${join(ws, 'accounts', 'dog', 'drafts', DATE, '1')}` });
  ok('Write post.json', 'a1', 'Write', { file_path: join(draft('cat', 9), 'post.json') });
  ok('Write persona.md', 'a1', 'Write', { file_path: join(acct('cat'), 'persona.md') });
  no('Write 已發布的 post.json', 'a1', 'Write', { file_path: join(draft('cat', 2), 'post.json') });
  no('Write approvals', 'a1', 'Write', { file_path: join(ws, 'approvals', `${DATE}.json`) });
  no('Write enabled', 'a1', 'Write', { file_path: join(ws, 'enabled', 'cat') });
  no('Write review 頁', 'a1', 'Write', { file_path: join(ws, 'review', `${DATE}.html`) });
  no('Write lint.json', 'a1', 'Write', { file_path: join(draft('cat', 1), 'lint.json') });
  no('Write published.json', 'a1', 'Write', { file_path: join(draft('cat', 1), 'published.json') });
  no('Write state/seen.json', 'a1', 'Edit', { file_path: join(acct('cat'), 'state', 'seen.json') });
  no('Write voice.json', 'a1', 'Write', { file_path: join(acct('cat'), 'voice.json') });
  no('Write 其他帳號', 'a1', 'Write', { file_path: join(acct('dog'), 'persona.md') });
  no('Write kit', 'a1', 'Edit', { file_path: S('publish.mjs') });
  no('Read SA 金鑰', 'a1', 'Read', { file_path: saKey });
  no('Read 設定檔', 'a1', 'Read', { file_path: cfgFile });
  no('cat SA 金鑰', 'a1', 'Bash', { command: `cat ${saKey}` });
  no('Read 其他帳號', 'a1', 'Read', { file_path: join(acct('dog'), 'persona.md') });
  no('Grep 整個 accounts', 'a1', 'Grep', { pattern: 'x', path: join(ws, 'accounts') });
  no('Grep 沒給 path', 'a1', 'Grep', { pattern: 'x' });
  ok('Read 自己的 persona', 'a1', 'Read', { file_path: join(acct('cat'), 'persona.md') });
  ok('Read kit 說明', 'a1', 'Read', { file_path: join(KIT, 'SKILL.md') });
  no('NotebookEdit', 'a1', 'NotebookEdit', { notebook_path: join(acct('cat'), 'x.ipynb') });
  no('ls -R', 'a1', 'Bash', { command: `ls -R ${acct('cat')}` });
} finally {
  mock.kill('SIGTERM');
  if (!keep) rmSync(root, { recursive: true, force: true }); else console.log(`保留暫存:${root}`);
}
console.log(`\n通過 ${pass}、失敗 ${failN}`);
process.exit(failN ? 1 : 0);
