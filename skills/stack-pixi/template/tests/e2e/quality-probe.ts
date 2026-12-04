import { Container, Graphics, NineSliceSprite, Sprite, type Application, type Texture } from 'pixi.js';
import { acquireGroup, describeTexture, entry, frameTextures, groupTier, releaseGroup, texture } from '../../src/assets';
import { tierFor } from '../../src/assets/tier';
import { computeFit, orientedFit } from '../../src/core/layout';
import { readSafeArea } from '../../src/core/safe-area';

/**
 * Browser-side helper for specs/quality.spec.ts (PX-TEST-05). The dev server serves it at /tests/e2e/quality-probe.ts and
 * resolves its imports to the same module instances the game uses (same asset loader, same pixi), so no product code is
 * needed for the test. It draws one asset (or one fx texture) alone over a flat grey backdrop, at the size the game shows it
 * (manifest display size × fit scale × scale), snapped to whole device pixels so the spec can compare it with the original art.
 */
export const BACKDROP = 0x808080;

let overlay: Container | undefined;
let held: string | undefined;
/**
 * The fx folder is optional (projects without light effects delete it): load it through a glob, which is simply empty when the
 * folder is gone, so typecheck / build / the other quality tests keep working and only the glow test skips.
 */
const fxModules = import.meta.glob<{ FxTextures: new () => { glow: Texture } }>('../../src/components/fx/fx-textures.ts');
let fx: { glow: Texture } | undefined;
/** ticker state before the probe stopped it (restored by hide). */
let tickerWasStarted: boolean | undefined;

export interface Shown {
  /** device-pixel rect of the drawn image */
  x: number; y: number; w: number; h: number;
  tier: string | undefined;
  mipLevels: number;
  mipmap: boolean;
  file1x: string | undefined;
  frames?: { count: number; frameWidth: number; frameHeight: number; columns: number; offsetX?: number; offsetY?: number; strideX?: number; strideY?: number };
}

function place(app: Application, sprite: Sprite, cssW: number, cssH: number): { x: number; y: number; w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(2, Math.round(cssW * dpr)), h = Math.max(2, Math.round(cssH * dpr));
  const x = Math.round(((app.screen.width - w / dpr) / 2) * dpr), y = Math.round(((app.screen.height - h / dpr) / 2) * dpr);
  sprite.position.set(x / dpr, y / dpr);
  sprite.setSize(w / dpr, h / dpr);
  return { x, y, w, h };
}

function backdrop(app: Application): Container {
  const o = new Container();
  o.addChild(new Graphics().rect(0, 0, app.screen.width, app.screen.height).fill(BACKDROP));
  app.stage.addChild(o);
  overlay = o;
  tickerWasStarted ??= app.ticker.started;
  app.ticker.stop();
  return o;
}

/** Draw `group/id` (frame `frame` of a frames sheet) alone; the group is acquired at the tier the game would pick. */
export async function show(app: Application, group: string, id: string, frame = 0, scale = 1): Promise<Shown> {
  hide(app);
  const fit = computeFit(app.screen.width, app.screen.height, readSafeArea()); // display size: the layout the scene uses now
  // tier: the same oriented fit SceneManager.tierOf uses (rotation + safe-area swap)
  await acquireGroup(group, tierFor(group, orientedFit(app.screen.width, app.screen.height, readSafeArea()).scale, app.renderer.resolution));
  held = group;
  const e = entry(group, id);
  const tex = e?.frames ? frameTextures(group, id)?.[frame] : texture(group, id);
  if (!e || !tex || !e.width || !e.height) throw new Error(`quality probe: ${group}/${id} not found or has no display size`);
  const o = backdrop(app);
  const sprite = new Sprite(tex);
  o.addChild(sprite);
  const r = place(app, sprite, e.width * fit.scale * scale, e.height * fit.scale * scale);
  app.render();
  return { ...r, tier: groupTier(group), mipLevels: tex.source.mipLevelCount, mipmap: e.mipmap === true, file1x: e.files['1x.png'] ?? e.files['1x.jpg'], frames: e.frames };
}

/** Draw the fx glow texture (PX-FX-01) at `cssSize` px, tinted, additive, over the backdrop; null when src/components/fx/ was deleted. */
export async function showGlow(app: Application, cssSize: number, tint = 0xffc040): Promise<Shown | null> {
  hide(app);
  const load = Object.values(fxModules)[0];
  if (!load) return null;
  fx ??= new (await load()).FxTextures();
  const o = backdrop(app);
  const sprite = new Sprite(fx.glow);
  sprite.blendMode = 'add';
  sprite.tint = tint;
  o.addChild(sprite);
  const r = place(app, sprite, cssSize, cssSize);
  app.render();
  return { ...r, tier: undefined, mipLevels: fx.glow.source.mipLevelCount, mipmap: true, file1x: undefined };
}

export function hide(app: Application): void {
  overlay?.destroy({ children: true });
  overlay = undefined;
  if (held) releaseGroup(held);
  held = undefined;
  if (tickerWasStarted) app.ticker.start(); // only restart what the probe stopped
  tickerWasStarted = undefined;
}

export const tiers = (groups: readonly string[]): Record<string, string | undefined> => Object.fromEntries(groups.map((g) => [g, groupTier(g)]));

/** Minimum on-screen scale (relative to the manifest display size) below which an asset must have mipmaps (PX-RES-06). */
export const MINIFIED_BELOW = 0.75;

export interface LiveSprite { group: string; id: string; scale: number; mipmap: boolean; mipLevels: number }

/**
 * Every visible sprite of the current scene that shows a manifest asset, with its on-screen scale relative to the asset's
 * display size × fit scale (1 = drawn at its design size; 0.5 = drawn at half). Nine-slice sprites are skipped.
 */
export function scanStage(app: Application): LiveSprite[] {
  const fit = computeFit(app.screen.width, app.screen.height, readSafeArea());
  const out: LiveSprite[] = [];
  const shown = (o: Container): boolean => { for (let p: Container | null = o; p; p = p.parent) if (!p.visible || p.alpha <= 0) return false; return true; };
  const walk = (o: Container): void => {
    if (o instanceof Sprite && !(o instanceof NineSliceSprite) && shown(o)) {
      const d = describeTexture(o.texture);
      if (d && d.entry.width && d.entry.height && !d.entry.nineSlice) {
        const b = o.getBounds();
        const scale = Math.min(b.width / (d.entry.width * fit.scale), b.height / (d.entry.height * fit.scale));
        out.push({ group: d.group, id: d.id, scale: +scale.toFixed(3), mipmap: d.entry.mipmap === true, mipLevels: o.texture.source.mipLevelCount });
      }
    }
    for (const c of o.children) walk(c as Container);
  };
  walk(app.stage);
  return out;
}
