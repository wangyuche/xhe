import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SHOTS_DIR, expectNoErrors, gotoReady, openContext, type Size } from '../fixtures/base';

/**
 * 畫質(PX-TEST-05 / PX-RES-06 / 07 / 08 / 09、PX-FMT-09、PX-FX-01)。改素材、renderer 設定、載入器、build-assets 時必跑。
 * - 畫布 backing store = CSS 尺寸 × min(DPR, 3),DPR 改變時跟著改。
 * - 視窗變大時,目前場景 0.5x 的群組升級成 1x(場景要實作 rebindTextures)。
 * - 遊戲內 vs 原圖:每個目標素材單獨畫在灰底上(遊戲實際的顯示尺寸與級別,對齊整數裝置像素),和 src/assets 的 1x 無損檔
 *   (mitchell 縮到同樣的裝置像素)比 PSNR 與邊緣銳利度(原圖邊緣處的梯度比);manifest 有 mipmap 的要真的有 mip 鏈。
 *   門檻依 2026-12 校準:正常 0.82–0.99 / 22–29 dB;DPR 3 手機畫在 resolution 2 再被瀏覽器放大 → 0.46 / 16 dB。
 *   對照圖寫 SHOTS_DIR/quality/(<尺寸>-<id>.png 遊戲內、-ref.png 原圖縮放)。
 * - 程式光效:光暈貼圖在遊戲內畫出來沿半徑單調、沒有色帶與硬邊。
 * - 縮小顯示要有 mipmap(PX-RES-06):目標在遊戲內以 < 0.75 倍顯示、或目前場景上實際 < 0.75 倍的 sprite,素材沒有 mipmap 就失敗
 *   (把群組列進 scripts/assets.config.json 的 minifiedGroups)。場景掃描印出每個素材在畫面上的實際最小倍率,
 *   QUALITY_TARGETS 的 @scale 用遊戲內實際最小倍率;專案要在掃描測試裡把每個有素材的場景都走到。
 * 環境變數:QUALITY_TARGETS="group/id[#frame][@scale],…"(預設:所有 sprite / ui / frames,最多 8 項)、
 *   QUALITY_MIN_PSNR(dB,預設 20)、QUALITY_MIN_SHARPNESS(遊戲內 / 原圖,預設 0.7)、
 *   QUALITY_QUERY(加在網址上做 A/B,例如 `dprcap=2`、`tier=0.5x`、`fmt=png`、`mip=0`;只在 dev server 有效)。
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS = resolve(HERE, '../../../src/assets');
const OUT = join(SHOTS_DIR, 'quality');
const MIN_PSNR = Number(process.env.QUALITY_MIN_PSNR ?? 20);
const MIN_SHARP = Number(process.env.QUALITY_MIN_SHARPNESS ?? 0.7);
const GREY = 0x80;
const MINIFIED_BELOW = 0.75; // same as quality-probe.ts
const QUERY = process.env.QUALITY_QUERY ?? '';

interface Entry { type: string; width?: number; height?: number; nineSlice?: unknown; files: Record<string, string> }
const manifests = (): Record<string, Record<string, Entry>> => {
  const out: Record<string, Record<string, Entry>> = {};
  for (const g of existsSync(ASSETS) ? readdirSync(ASSETS) : []) {
    const f = join(ASSETS, g, 'manifest.json');
    if (existsSync(f)) out[g] = JSON.parse(readFileSync(f, 'utf8')).assets ?? {};
  }
  return out;
};
const MANIFESTS = manifests();
const IMAGE = new Set(['sprite', 'frames', 'tile', 'background', 'ui']);
const imageGroups = Object.keys(MANIFESTS).filter((g) => Object.values(MANIFESTS[g]!).some((e) => IMAGE.has(e.type)));

interface Target { group: string; id: string; frame: number; scale: number }
const TARGETS: Target[] = process.env.QUALITY_TARGETS
  ? process.env.QUALITY_TARGETS.split(',').filter(Boolean).map((s) => {
    const m = /^([a-z0-9][a-z0-9-]*)\/([^#@]+)(?:#(\d+))?(?:@([\d.]+))?$/.exec(s.trim());
    if (!m) throw new Error(`QUALITY_TARGETS 格式錯誤:${s}(group/id[#frame][@scale])`);
    return { group: m[1]!, id: m[2]!, frame: Number(m[3] ?? 0), scale: Number(m[4] ?? 1) };
  })
  : Object.entries(MANIFESTS).flatMap(([group, assets]) => Object.entries(assets)
    .filter(([, e]) => ['sprite', 'ui', 'frames'].includes(e.type) && !e.nineSlice && e.files['1x.png'])
    .map(([id]) => ({ group, id, frame: 0, scale: 1 }))).slice(0, 8);

const SIZES: Size[] = [
  { name: '1920x1080', width: 1920, height: 1080, dsf: 1, mobile: false },
  { name: '844x390@3x', width: 844, height: 390, dsf: 3, mobile: true },
];

interface Shown { x: number; y: number; w: number; h: number; tier?: string; mipLevels: number; mipmap: boolean; file1x?: string; frames?: { frameWidth: number; frameHeight: number; columns: number; offsetX?: number; offsetY?: number; strideX?: number; strideY?: number } }

/** Load the probe module from the dev server (string evaluate: Playwright does not transform it). */
const loadProbe = (page: Page): Promise<unknown> => page.evaluate('import("/tests/e2e/quality-probe.ts").then((m) => { window.__q = m; })');

const rgb = (buf: Buffer, r: { x: number; y: number; w: number; h: number }): Promise<Buffer> =>
  sharp(buf).extract({ left: r.x, top: r.y, width: r.w, height: r.h }).removeAlpha().raw().toBuffer();

/**
 * a = reference, b = in-game. PSNR (dB) over the inner area (2 px border dropped), best of ±1 px shifts; and edge sharpness:
 * in-game gradient / reference gradient summed over the reference's edges only (|∇| ≥ 24 levels), so flat areas and their
 * compression noise do not count. Blur (a canvas drawn below DPR and stretched, a magnified low tier) drops it well below 1.
 */
function compare(a: Buffer, b: Buffer, w: number, h: number): { psnr: number; sharpness: number } {
  let best = Infinity, bx = 0, by = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    let sq = 0, n = 0;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = (y * w + x) * 3, j = ((y + dy) * w + (x + dx)) * 3;
      for (let k = 0; k < 3; k++) { const d = a[i + k]! - b[j + k]!; sq += d * d; }
      n += 3;
    }
    if (sq / n < best) { best = sq / n; bx = dx; by = dy; }
  }
  const L = (p: Buffer, x: number, y: number): number => { const i = (y * w + x) * 3; return 0.299 * p[i]! + 0.587 * p[i + 1]! + 0.114 * p[i + 2]!; };
  const grad = (p: Buffer, x: number, y: number): number => Math.hypot(L(p, x + 1, y) - L(p, x - 1, y), L(p, x, y + 1) - L(p, x, y - 1));
  let ea = 0, eb = 0;
  for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
    const ga = grad(a, x, y);
    if (ga < 24) continue;
    ea += ga;
    eb += grad(b, x + bx, y + by);
  }
  return { psnr: +(10 * Math.log10((255 * 255) / Math.max(best, 1e-9))).toFixed(2), sharpness: ea > 0 ? +(eb / ea).toFixed(3) : 1 };
}

test('quality: canvas backing store = CSS size × min(DPR, 3) and follows a DPR change (844x390@3x)', async ({ browser }) => {
  const size = SIZES[1]!;
  const { context, page } = await openContext(browser, size);
  await gotoReady(page);
  const canvas = () => page.evaluate(() => {
    const app = (window as any).__app;
    const r = (app.canvas as HTMLCanvasElement).getBoundingClientRect();
    return { w: app.canvas.width, h: app.canvas.height, cssW: r.width, cssH: r.height, res: app.renderer.resolution };
  });
  expect(await canvas()).toEqual({ w: 844 * 3, h: 390 * 3, cssW: 844, cssH: 390, res: 3 });
  // headless Chrome's DPR emulation fires neither the resolution media query nor resize: send the resize a real browser sends
  // with a zoom change (moving to another screen fires the media query, which runs the same code)
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  await page.waitForFunction(() => (window as any).__app.canvas.width === 844 * 2, null, { timeout: 5000 });
  expect(await canvas()).toEqual({ w: 1688, h: 780, cssW: 844, cssH: 390, res: 2 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 3, mobile: true });
  await page.evaluate(() => dispatchEvent(new Event('resize')));
  await page.waitForFunction(() => (window as any).__app.canvas.width === 844 * 3, null, { timeout: 5000 });
  expectNoErrors(page);
  await context.close();
});

test('quality: growing the window upgrades the current scene\'s main group from 0.5x to 1x (PX-RES-07)', async ({ browser }) => {
  const small: Size = { name: '800x450', width: 800, height: 450, dsf: 1, mobile: false };
  const { context, page } = await openContext(browser, small);
  const fetched: string[] = [];
  page.on('request', (r) => { const m = /\/([^/?]+@1x\.(?:avif|png|jpg))(\?.*)?$/.exec(r.url()); if (m && !/[?&](url|import)\b/.test(m[2] ?? '')) fetched.push(m[1]!); });
  await gotoReady(page);
  await loadProbe(page);
  // SceneManager only upgrades the current scene's own group (dev-only <html data-scene-group data-tier-upgrade>)
  const state = (): Promise<{ group?: string; upgrade?: string }> => page.evaluate(() => ({ group: document.documentElement.dataset.sceneGroup, upgrade: document.documentElement.dataset.tierUpgrade }));
  const { group, upgrade } = await state();
  test.skip(!group, 'SceneManager 沒有寫 data-scene-group(不是 dev server,或 scene-manager.ts 是舊版)');
  const tierOf = (): Promise<string | undefined> => page.evaluate((g) => (window as any).__q.tiers([g])[g], group!);
  test.skip(!imageGroups.includes(group!) || (await tierOf()) !== '0.5x', `目前場景的群組 ${group} 沒有圖片或不是 0.5x(場景還沒有素材)`);
  test.skip(upgrade === 'off', '目前場景沒有實作 rebindTextures(PX-RES-07 opt-in):持有素材貼圖的場景要實作後才會升級');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForFunction((g) => (window as any).__q.tiers([g])[g] === '1x' || ['shared', 'failed'].includes(document.documentElement.dataset.tierUpgrade ?? ''), group!, { timeout: 30_000 })
    .catch(() => { throw new Error(`視窗變大後 ${group} 沒有升級成 1x,也沒有回報失敗(data-tier-upgrade=${upgrade}):檢查 SceneManager.checkTier 與場景的 texturesIdle()`); });
  const after = (await state()).upgrade;
  test.skip(after === 'shared', `${group} 同時被其他持有者使用(例如 HUD),PX-RES-07 依設計不升級(只有一個持有者時才換級別)`);
  expect(after, `${group} 的 1x 載入失敗(data-tier-upgrade=failed):看 console / 網路請求`).not.toBe('failed');
  expect(fetched.some((f) => Object.values(MANIFESTS[group!]!).some((e) => e.files['1x.avif']?.replace(/\.avif$/, '') === f.replace(/\.(avif|png|jpg)$/, ''))), `${group} 的 1x 檔有下載`).toBe(true);
  expectNoErrors(page);
  await context.close();
});

for (const size of SIZES) {
  test(`quality: in-game art vs original art scaled to display size (${size.name})`, async ({ browser }) => {
    test.skip(TARGETS.length === 0, '沒有可比對的素材(src/assets 沒有 sprite / ui / frames;接素材後再跑,或設 QUALITY_TARGETS)');
    test.setTimeout(30_000 + TARGETS.length * 15_000);
    mkdirSync(OUT, { recursive: true });
    const { context, page } = await openContext(browser, size);
    await gotoReady(page, QUERY);
    await loadProbe(page);
    const rows: string[] = [];
    const bad: string[] = [];
    for (const t of TARGETS) {
      const s = await page.evaluate(([g, id, f, k]) => (window as any).__q.show((window as any).__app, g, id, f, k), [t.group, t.id, t.frame, t.scale] as const) as Shown;
      const shot = await page.screenshot({ scale: 'device', animations: 'disabled' });
      await page.evaluate(() => (window as any).__q.hide((window as any).__app));
      const meta = await sharp(shot).metadata();
      if (s.x < 0 || s.y < 0 || s.x + s.w > (meta.width ?? 0) || s.y + s.h > (meta.height ?? 0)) {
        rows.push(`${t.group}/${t.id} 略過:畫出來 ${s.w}×${s.h}dp 比畫面 ${meta.width}×${meta.height} 大(縮小 @scale 或用較大的視窗比對)`);
        continue;
      }
      const got = await rgb(shot, s);
      let src = sharp(join(ASSETS, t.group, s.file1x!));
      if (s.frames) {
        const f = s.frames, i = t.frame;
        src = src.extract({ left: (f.offsetX ?? 0) + (i % f.columns) * (f.strideX ?? f.frameWidth), top: (f.offsetY ?? 0) + Math.floor(i / f.columns) * (f.strideY ?? f.frameHeight), width: f.frameWidth, height: f.frameHeight });
        src = sharp(await src.png().toBuffer());
      }
      const ref = await src.resize(s.w, s.h, { fit: 'fill', kernel: 'mitchell' }).flatten({ background: { r: GREY, g: GREY, b: GREY } }).removeAlpha().raw().toBuffer();
      const m = compare(ref, got, s.w, s.h);
      const name = `${size.name}-${t.group}-${t.id}${t.frame ? `-f${t.frame}` : ''}`;
      await sharp(got, { raw: { width: s.w, height: s.h, channels: 3 } }).png().toFile(join(OUT, `${name}.png`));
      await sharp(ref, { raw: { width: s.w, height: s.h, channels: 3 } }).png().toFile(join(OUT, `${name}-ref.png`));
      rows.push(`${t.group}/${t.id} ${s.w}×${s.h}dp tier ${s.tier} mip ${s.mipLevels} PSNR ${m.psnr} dB sharpness ${m.sharpness}`);
      if (m.psnr < MIN_PSNR) bad.push(`${t.group}/${t.id}: PSNR ${m.psnr} < ${MIN_PSNR} dB`);
      if (m.sharpness < MIN_SHARP) bad.push(`${t.group}/${t.id}: 銳利度 ${m.sharpness} < ${MIN_SHARP}(比原圖縮到顯示大小還糊)`);
      if (t.scale < MINIFIED_BELOW && !s.mipmap) bad.push(`${t.group}/${t.id}: 遊戲內以 ${t.scale} 倍顯示(< ${MINIFIED_BELOW})卻沒有 mipmap:把 ${t.group} 列進 scripts/assets.config.json 的 minifiedGroups 再跑 npm run assets(PX-RES-06)`);
      if (s.mipmap && s.mipLevels <= 1) bad.push(`${t.group}/${t.id}: manifest 有 mipmap 但貼圖沒有 mip 鏈(PX-RES-06)`);
    }
    console.log(`[quality ${size.name}]\n  ${rows.join('\n  ')}`);
    expect(bad, rows.join('\n')).toEqual([]);
    expectNoErrors(page);
    await context.close();
  });
}

test('quality: sprites on the current scene drawn below 0.75× their display size have mipmaps (PX-RES-06)', async ({ browser }) => {
  const size = SIZES[0]!;
  const { context, page } = await openContext(browser, size);
  await gotoReady(page, QUERY);
  await loadProbe(page);
  // projects: walk every scene that shows assets here (press / navigate), scanning after each one
  const live = await page.evaluate(() => (window as any).__q.scanStage((window as any).__app)) as Array<{ group: string; id: string; scale: number; mipmap: boolean; mipLevels: number }>;
  const min = new Map<string, { scale: number; mipmap: boolean; mipLevels: number }>();
  for (const l of live) { const k = `${l.group}/${l.id}`; const m = min.get(k); if (!m || l.scale < m.scale) min.set(k, l); }
  console.log(`[quality scan] ${[...min].map(([k, v]) => `${k}@${v.scale}`).join(',') || '(no asset sprites on this scene)'}`);
  const bad = [...min].flatMap(([k, v]) => [
    ...(v.scale < MINIFIED_BELOW && !v.mipmap ? [`${k}: 畫面上 ${v.scale} 倍(< ${MINIFIED_BELOW})卻沒有 mipmap:群組列進 scripts/assets.config.json 的 minifiedGroups(PX-RES-06)`] : []),
    ...(v.mipmap && v.mipLevels <= 1 ? [`${k}: manifest 有 mipmap 但貼圖沒有 mip 鏈`] : []),
  ]);
  expect(bad).toEqual([]);
  expectNoErrors(page);
  await context.close();
});

test('quality: fx glow renders as a smooth gradient in game — no bands, no hard edge (PX-FX-01)', async ({ browser }) => {
  const size = SIZES[0]!;
  const { context, page } = await openContext(browser, size);
  await gotoReady(page);
  await loadProbe(page);
  const s = await page.evaluate(() => (window as any).__q.showGlow((window as any).__app, 512)) as Shown | null;
  test.skip(s === null, '專案刪掉了可選的 src/components/fx/(沒有程式光效);有光效時要用 fx 元件或同等的平滑漸層紋理');
  if (!s) return;
  const shot = await page.screenshot({ scale: 'device', animations: 'disabled' });
  await page.evaluate(() => (window as any).__q.hide((window as any).__app));
  const px = await rgb(shot, s);
  // green channel along the four half-axes from the centre: non-increasing, small steps, back to the backdrop at the edge
  const G = (x: number, y: number): number => px[(y * s.w + x) * 3 + 1]!;
  const c = Math.floor(s.w / 2);
  let maxStep = 0, rises = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    let prev = G(c, c);
    for (let k = 1; k < c; k++) {
      const v = G(c + dx * k, c + dy * k);
      if (v > prev + 1) rises++;
      maxStep = Math.max(maxStep, prev - v);
      prev = v;
    }
    expect(Math.abs(prev - GREY), 'edge = backdrop (no hard edge)').toBeLessThanOrEqual(2);
  }
  expect(s.mipLevels, 'fx textures have a mip chain').toBeGreaterThan(1);
  expect(rises, 'brightness never rises going outwards (no rings)').toBe(0);
  expect(maxStep, 'largest step between neighbouring pixels (8-bit)').toBeLessThanOrEqual(6);
  expectNoErrors(page);
  await context.close();
});
