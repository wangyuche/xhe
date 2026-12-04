import { Assets, NineSliceSprite, Rectangle, Texture } from 'pixi.js';
import { forgetAudio } from '../core/audio';
import { tierFor, type Tier } from './tier';

/**
 * 素材載入(PX-LOAD-01 / 03 / 08、PX-RES-01 / 04 / 05、PX-LIFE-01):
 * - 每個群組 `src/assets/<group>/manifest.json` 由 scripts/build-assets.mjs 產生;檔案經 Vite 加 hash,輸出到 assets/<group>/。
 * - 全部用 lazy glob:群組素材只在 acquireGroup() 時下載,不進首屏。
 * - 參考計數:acquire / release 成對;計數歸零才 unload,而且只 unload 自己載過、cache 裡真的有的 alias。
 */
export interface ManifestEntry {
  type: 'sprite' | 'frames' | 'tile' | 'background' | 'ui' | 'sfx' | 'bgm';
  width?: number;
  height?: number;
  anchor?: [number, number];
  density?: number;
  nineSlice?: [number, number, number, number];
  nineSlice1x?: [number, number, number, number];
  stretchTo?: [number, number];
  /** 格資訊(1x px);offset / stride = build-assets 加 gutter 重新打包後的版面(PX-RES-06,mipmap 不會混到隔壁格)。 */
  frames?: { count: number; fps: number; frameWidth: number; frameHeight: number; columns: number; offsetX?: number; offsetY?: number; strideX?: number; strideY?: number };
  /** build-assets 寫入:縮小顯示的素材(frames 一律、assets.config.json 的 minifiedGroups)→ 建 mipmap(PX-RES-06)。 */
  mipmap?: boolean;
  files: Record<string, string>; // 例如 { "1x.avif": "hero@1x.avif", "1x.png": …, "0.5x.avif": …, "ogg": …, "m4a": … }
}
export type Manifest = { group: string; assets: Record<string, ManifestEntry> };

const manifests = import.meta.glob<Manifest>('./*/manifest.json', { import: 'default' });
// 副檔名與 stack-pixi check-assets / check-early 認得的素材一致(avif png jpg jpeg webp ogg m4a mp3)
const urls = import.meta.glob<string>(['./*/*.avif', './*/*.png', './*/*.jpg', './*/*.jpeg', './*/*.webp', './*/*.ogg', './*/*.m4a', './*/*.mp3'], { query: '?url', import: 'default' });

/** DEV-only quality A/B switches (`?fmt=png`, `?tier=1x|0.5x`, `?mip=0`); always off in production builds. */
const DEV_FLAGS = ((): { png: boolean; tier?: Tier; noMip: boolean } => {
  if (!import.meta.env.DEV || typeof location === 'undefined') return { png: false, noMip: false };
  const q = new URLSearchParams(location.search);
  const t = q.get('tier');
  return { png: q.get('fmt') === 'png', tier: t === '1x' || t === '0.5x' ? t : undefined, noMip: q.get('mip') === '0' };
})();

/**
 * PX-RES-06: entries drawn well below their texture size carry `mipmap: true` in the manifest (build-assets: every frames
 * sheet, and every image of the groups in scripts/assets.config.json `minifiedGroups`) and get a full mip chain with trilinear
 * filtering. Pixi only builds it where the GPU can (WebGL2, or power-of-two sizes on WebGL1); elsewhere the texture stays
 * single-level bilinear. frames sheets are packed with a gutter by build-assets so mips never mix neighbouring frames.
 */
const MIP_DATA = { autoGenerateMipmaps: true, mipmapFilter: 'linear', scaleMode: 'linear' } as const;

/** Pixi 內部 alias = `<id>#<級別>`:換級別時是不同的貼圖,不會拿到舊級別的快取。 */
const aliasOf = (id: string, t: Tier): string => `${id}#${t}`;
/** 還在進行的 unload(重新載入同一個 alias 前要等它完成,避免拿到即將被 destroy 的貼圖)。 */
const unloading = new Map<string, Promise<void>>();

interface Images { aliases: string[]; aliasById: Map<string, string> }
const loaded = new Map<string, Images & { tier: Tier; count: number; manifest: Manifest; audio: Map<string, { ogg: string; m4a: string }> }>();
/** A second tier of a loaded group being prepared for a swap (prepareTier → commitTier). */
const staged = new Map<string, { tier: Tier; cancelled: boolean; images?: Images; done: Promise<boolean> }>();
/** frames 切出的格貼圖(每個 alias 一份,unload 時 destroy)。 */
const frameCache = new Map<string, Texture[]>();
/** 載入中的群組被 acquire / release 的淨次數(載入完成後併入 count;歸零就直接 release)。 */
const pendingCounts = new Map<string, number>();
/** 已經 Assets.add 過的 alias(unload 後 resolver 仍保留,不要重複 add)。 */
const owner = new Map<string, string>(); // alias → `<group>/<檔名>`(同步登記,不同群組同 id 不同圖時改用帶群組的 alias)
const registered = new Set<string>(); // 已經 Assets.add 過的 alias
/** 每個 alias 被幾個已載入群組使用(PX-LOAD-08:跨群組共用的貼圖,計數歸零才 unload)。 */
const aliasRefs = new Map<string, number>();
const pendingLoads = new Map<string, Promise<void>>();

async function url(group: string, file: string): Promise<string> {
  const load = urls[`./${group}/${file}`];
  if (!load) throw new Error(`asset file missing: ${group}/${file}`);
  return load();
}

/**
 * Screen px per design unit (fit scale × renderer resolution) of the current screen: SceneManager keeps it up to date, so groups
 * loaded outside SceneManager (panels, HUD) without an explicit tier still get the right one (PX-RES-09).
 */
let screenPx = 1;
export function setScreenPx(fitScale: number, resolution: number): void {
  screenPx = fitScale * (resolution || 1);
}

/** `t` = tier for this group (default: assets/tier.ts tierFor on the current screen); ignored when the group is already loaded (use prepareTier / commitTier). */
export async function acquireGroup(group: string, t: Tier = tierFor(group, screenPx, 1)): Promise<void> {
  if (DEV_FLAGS.tier) t = DEV_FLAGS.tier;
  const cur = loaded.get(group);
  if (cur) {
    cur.count++;
    return;
  }
  pendingCounts.set(group, (pendingCounts.get(group) ?? 0) + 1);
  let p = pendingLoads.get(group);
  if (!p) {
    p = loadGroup(group, t).then(() => {
      pendingLoads.delete(group);
      const g = loaded.get(group)!;
      g.count += pendingCounts.get(group) ?? 0;
      pendingCounts.delete(group);
      if (g.count <= 0) { g.count = 1; releaseGroup(group); } // 載入期間已全部 release
    }, (e: unknown) => { pendingLoads.delete(group); pendingCounts.delete(group); throw e; });
    pendingLoads.set(group, p);
  }
  await p;
}

async function loadManifest(group: string): Promise<Manifest> {
  const m = manifests[`./${group}/manifest.json`];
  return m ? await m() : { group, assets: {} };
}

/** Registers and loads every image of `manifest` at tier `t` (reference counts taken before the first await). */
async function loadImages(group: string, manifest: Manifest, t: Tier): Promise<Images> {
  const aliases: string[] = [];
  const aliasById = new Map<string, string>();
  // 級別在 acquire 當下就決定(t);manifest 載入後立刻佔住每個 alias 的參考計數,之後的 await 期間別的群組 release 也不會把它 unload
  for (const [id, a] of Object.entries(manifest.assets)) {
    if (a.type === 'sfx' || a.type === 'bgm') continue;
    let alias = aliasOf(id, t);
    const want = a.files[`${t}.avif`];
    // 同一個 id 已被別的群組用不同檔案註冊過:改用帶群組的 alias,避免拿到別人的圖
    if (owner.has(alias) && owner.get(alias) !== `${group}/${want}`) alias = `${group}:${alias}`;
    if (!owner.has(alias)) owner.set(alias, `${group}/${want}`); // await 之前登記,同時載入的群組也看得到
    aliasById.set(id, alias);
    aliases.push(alias);
    aliasRefs.set(alias, (aliasRefs.get(alias) ?? 0) + 1);
  }
  try {
    // 所有網址平行解析(每個都是 lazy chunk;逐一 await 在 Slow 4G 下每個多一個 RTT)
    await Promise.all(Object.entries(manifest.assets).map(async ([id, a]) => {
      if (a.type === 'sfx' || a.type === 'bgm') return;
      const alias = aliasById.get(id)!;
      const fallback = a.files[`${t}.png`] ?? a.files[`${t}.jpg`];
      // PX-FMT-01: Pixi picks avif or the fallback by browser support (DEV-only `?fmt=png` forces the fallback for quality A/B)
      const src = DEV_FLAGS.png ? [await url(group, fallback!)] : await Promise.all([url(group, a.files[`${t}.avif`]!), url(group, fallback!)]);
      await unloading.get(alias);
      const mip = a.mipmap === true && !DEV_FLAGS.noMip && !(a.frames && a.frames.strideX === undefined); // unpadded (old) sheets: no mips
      if (!registered.has(alias) && !Assets.cache.has(alias)) { Assets.add({ alias, src, data: mip ? { ...MIP_DATA } : undefined }); registered.add(alias); }
    }));
    if (aliases.length) await Assets.load(aliases.filter((al) => !Assets.cache.has(al)));
  } catch (e) {
    // a load that failed half way may already have put some textures in the cache: drop our references and unload the ones
    // nobody else holds (same as a release)
    releaseAliases(aliases);
    throw e;
  }
  return { aliases, aliasById };
}

async function loadGroup(group: string, t: Tier): Promise<void> {
  const manifest = await loadManifest(group);
  const audio = new Map<string, { ogg: string; m4a: string }>();
  const audioP = Promise.all(Object.entries(manifest.assets).map(async ([id, a]) => {
    if (a.type !== 'sfx' && a.type !== 'bgm') return;
    const [ogg, m4a] = await Promise.all([url(group, a.files.ogg!), url(group, a.files.m4a!)]);
    audio.set(id, { ogg, m4a });
  }));
  // both settle before either failure is thrown (no unhandled rejection; images loaded before an audio failure are released)
  const [img, aud] = await Promise.allSettled([loadImages(group, manifest, t), audioP]);
  if (aud.status === 'rejected') {
    if (img.status === 'fulfilled') releaseAliases(img.value.aliases);
    throw aud.reason;
  }
  if (img.status === 'rejected') throw img.reason;
  const images = img.value;
  loaded.set(group, { ...images, tier: t, count: 0, manifest, audio });
}

/** Drops one reference from each alias; the last reference destroys its frame textures and unloads it (PX-LOAD-08). */
function releaseAliases(aliases: readonly string[]): void {
  for (const id of aliases) {
    const n = (aliasRefs.get(id) ?? 1) - 1;
    if (n > 0) { aliasRefs.set(id, n); continue; }
    aliasRefs.delete(id);
    for (const t of frameCache.get(id) ?? []) t.destroy(false); // 只毀掉格貼圖,共用的 source 由 Assets 釋放
    frameCache.delete(id);
    if (Assets.cache.has(id)) {
      const p = Assets.unload(id).catch(() => {}).finally(() => unloading.delete(id));
      unloading.set(id, p);
    }
  }
}

export function releaseGroup(group: string): void {
  if (pendingLoads.has(group)) { pendingCounts.set(group, (pendingCounts.get(group) ?? 0) - 1); return; }
  const cur = loaded.get(group);
  if (!cur || --cur.count > 0) return;
  loaded.delete(group);
  cancelTier(group);
  for (const a of cur.audio.values()) { forgetAudio(a.ogg); forgetAudio(a.m4a); }
  releaseAliases(cur.aliases);
}

/**
 * Loads a loaded group's images at another tier next to the current ones (e.g. the window grew past the 1x threshold).
 * Resolves true once commitTier() can swap; false when there is nothing to do (not loaded, already at `t`, cancelled by a
 * release, or the load failed — the group keeps its current tier).
 */
export function prepareTier(group: string, t: Tier): Promise<boolean> {
  const cur = loaded.get(group);
  if (!cur || DEV_FLAGS.tier) return Promise.resolve(false);
  if (cur.tier === t) { cancelTier(group); return Promise.resolve(false); } // already there: drop a stale other-tier load
  const st0 = staged.get(group);
  if (st0 && st0.tier === t) return st0.done;
  if (st0) cancelTier(group);
  const st: { tier: Tier; cancelled: boolean; images?: Images; done: Promise<boolean> } = { tier: t, cancelled: false, done: Promise.resolve(false) };
  st.done = loadImages(group, cur.manifest, t).then((images) => {
    if (st.cancelled || loaded.get(group) !== cur) { releaseAliases(images.aliases); return false; }
    st.images = images;
    return true;
  }, () => { if (staged.get(group) === st) staged.delete(group); return false; });
  staged.set(group, st);
  return st.done;
}

/** Drops a prepared (or still loading) tier that will not be committed (scene left). */
export function cancelTier(group: string): void {
  const st = staged.get(group);
  if (!st) return;
  st.cancelled = true;
  staged.delete(group);
  if (st.images) releaseAliases(st.images.aliases);
}

/**
 * Swaps a group to its prepared tier. `rebind` runs after texture() / frameTextures() answer the new tier and must move
 * every display object off the old textures; the old tier is released right after it (PX-LOAD-08). Returns false (and
 * does not call `rebind`) when nothing is prepared.
 */
export function commitTier(group: string, rebind: () => void): boolean {
  const cur = loaded.get(group), st = staged.get(group);
  if (!cur || !st?.images) return false;
  // held by more than one owner (e.g. a HUD and the scene): only the caller can rebind, the others would keep pointing at the
  // old tier after it is released → do not upgrade; drop the prepared copy so two tiers are not kept
  if (cur.count > 1) { cancelTier(group); return false; }
  staged.delete(group);
  const old = cur.aliases;
  cur.aliases = st.images.aliases;
  cur.aliasById = st.images.aliasById;
  cur.tier = st.tier;
  try {
    rebind();
  } finally {
    releaseAliases(old);
  }
  return true;
}

/** 取素材資訊;沒有(缺素材)回 undefined,呼叫端畫 Graphics 佔位並把 id 列進 assets.needs.json。 */
export function entry(group: string, id: string): ManifestEntry | undefined {
  return loaded.get(group)?.manifest.assets[id];
}
/** 取貼圖:用這個群組載入時的級別(不同群組可能載入不同級別的同一個 id)。 */
export const texture = (group: string, id: string): Texture | undefined => {
  const alias = loaded.get(group)?.aliasById.get(id);
  return alias && Assets.cache.has(alias) ? Assets.get<Texture>(alias) : undefined;
};
export const audioSrc = (group: string, id: string): { ogg: string; m4a: string } | undefined => loaded.get(group)?.audio.get(id);

/**
 * 九宮格:NineSliceSprite 的邊界是貼圖單位(1x px),所以用 nineSlice1x 與 1x 尺寸建立,再縮放 1/density 回到顯示尺寸。
 * width / height 是要顯示的大小(設計座標);兩個都沒給時用 manifest 的 stretchTo(有的話),再沒有用顯示尺寸;只給一軸時另一軸用顯示尺寸。
 */
export function nineSlice(group: string, id: string, width?: number, height?: number): NineSliceSprite | undefined {
  const e = entry(group, id);
  const tex = texture(group, id);
  if (!e?.nineSlice1x || !tex) return undefined;
  const d = e.density ?? 1;
  const [top, right, bottom, left] = e.nineSlice1x;
  const s = new NineSliceSprite({ texture: tex, leftWidth: left, topHeight: top, rightWidth: right, bottomHeight: bottom,
    // 兩軸都沒給才用 stretchTo;只給一軸時,另一軸用 manifest 的顯示尺寸
    width: (width ?? (height == null ? e.stretchTo?.[0] : undefined) ?? e.width!) * d, height: (height ?? (width == null ? e.stretchTo?.[1] : undefined) ?? e.height!) * d });
  s.scale.set(1 / d);
  return s;
}

/** Frame rectangles (1x px) of a sheet: packed sheets use offset + stride, older ones are a tight frameWidth × frameHeight grid. */
export function frameRects(f: NonNullable<ManifestEntry['frames']>): Array<{ x: number; y: number; width: number; height: number }> {
  const sx = f.strideX ?? f.frameWidth, sy = f.strideY ?? f.frameHeight, ox = f.offsetX ?? 0, oy = f.offsetY ?? 0;
  return Array.from({ length: f.count }, (_, i) => ({ x: ox + (i % f.columns) * sx, y: oy + Math.floor(i / f.columns) * sy, width: f.frameWidth, height: f.frameHeight }));
}

/** frames:用 manifest 的格資訊切出各格(貼圖單位 = 1x px,與檔案級別無關)。同一個 alias 只切一次,群組 unload 時 destroy;呼叫端不要自己 destroy。 */
export function frameTextures(group: string, id: string): Texture[] | undefined {
  const e = entry(group, id);
  const alias = loaded.get(group)?.aliasById.get(id);
  const base = texture(group, id);
  if (!e?.frames || !base || !alias) return undefined;
  let list = frameCache.get(alias);
  if (!list) {
    list = frameRects(e.frames).map((r) => new Texture({ source: base.source, frame: new Rectangle(r.x, r.y, r.width, r.height) }));
    frameCache.set(alias, list);
  }
  return list;
}

/** Which loaded asset a texture (or a frame of it) comes from; undefined for textures not loaded through this module. */
export function describeTexture(tex: Texture): { group: string; id: string; entry: ManifestEntry } | undefined {
  for (const [group, g] of loaded) {
    for (const [id, alias] of g.aliasById) {
      if (Assets.cache.has(alias) && Assets.get<Texture>(alias).source === tex.source) return { group, id, entry: g.manifest.assets[id]! };
    }
  }
  return undefined;
}

/** Tier the group is currently loaded at (undefined = not loaded). */
export const groupTier = (group: string): Tier | undefined => loaded.get(group)?.tier;

/** 測試用:直接載入一份 manifest 的圖片(驗證失敗時的清理)。 */
export const __loadImages = (group: string, manifest: Manifest, t: Tier): Promise<unknown> => loadImages(group, manifest, t);
/** 測試用:群組目前的參考計數(沒載入 = 0)。 */
export const __refCount = (group: string): number => loaded.get(group)?.count ?? 0;
