import { describe, expect, it, vi } from 'vitest';

const cached = vi.hoisted(() => new Set<string>());
vi.mock('pixi.js', () => ({
  Assets: { cache: { has: (a: string) => cached.has(a) }, add: vi.fn(), load: vi.fn(async () => {}), unload: vi.fn(async (a: string) => { cached.delete(a); }), get: vi.fn() },
  Rectangle: class {},
  Texture: class {},
}));

const { __loadImages, __refCount, acquireGroup, cancelTier, commitTier, frameRects, groupTier, prepareTier, releaseGroup, setScreenPx } = await import('.');
const { Assets } = await import('pixi.js');

describe('asset groups (PX-LOAD-08)', () => {
  it('counts acquire / release', async () => {
    await acquireGroup('title');
    await acquireGroup('title');
    expect(__refCount('title')).toBe(2);
    releaseGroup('title');
    expect(__refCount('title')).toBe(1);
    releaseGroup('title');
    expect(__refCount('title')).toBe(0);
  });
  it('honours a release that happens while the group is still loading', async () => {
    const p = acquireGroup('play');
    releaseGroup('play');
    await p;
    expect(__refCount('play')).toBe(0);
  });
});

describe('frameRects (PX-RES-06)', () => {
  it('cuts a gutter-packed sheet by offset + stride', () => {
    const f = { count: 3, fps: 10, frameWidth: 160, frameHeight: 160, columns: 2, offsetX: 8, offsetY: 8, strideX: 176, strideY: 176 };
    expect(frameRects(f)).toEqual([
      { x: 8, y: 8, width: 160, height: 160 },
      { x: 184, y: 8, width: 160, height: 160 },
      { x: 8, y: 184, width: 160, height: 160 },
    ]);
  });
  it('still reads an old tight grid (no stride)', () => {
    expect(frameRects({ count: 2, fps: 10, frameWidth: 50, frameHeight: 40, columns: 2 })[1]).toEqual({ x: 50, y: 0, width: 50, height: 40 });
  });
});

describe('tier upgrade (PX-RES-07)', () => {
  it('prepareTier loads the other tier, commitTier swaps it after rebind', async () => {
    await acquireGroup('title', '0.5x');
    expect(groupTier('title')).toBe('0.5x');
    expect(await prepareTier('title', '0.5x')).toBe(false); // already there
    expect(await prepareTier('title', '1x')).toBe(true);
    expect(groupTier('title')).toBe('0.5x'); // nothing swapped before commit
    let seen: string | undefined;
    expect(commitTier('title', () => { seen = groupTier('title'); })).toBe(true);
    expect(seen).toBe('1x');
    expect(commitTier('title', () => {})).toBe(false); // nothing prepared any more
    releaseGroup('title');
    expect(groupTier('title')).toBeUndefined();
  });
  it('asking for the tier the group is already at drops a stale prepared tier', async () => {
    await acquireGroup('title', '0.5x');
    expect(await prepareTier('title', '1x')).toBe(true);
    expect(await prepareTier('title', '0.5x')).toBe(false);
    expect(commitTier('title', () => { throw new Error('must not rebind'); })).toBe(false);
    releaseGroup('title');
  });
  it('does not commit while the group has more than one holder (the other holder cannot rebind)', async () => {
    await acquireGroup('title', '0.5x');
    await acquireGroup('title', '0.5x');
    expect(await prepareTier('title', '1x')).toBe(true);
    expect(commitTier('title', () => { throw new Error('must not rebind'); })).toBe(false);
    expect(groupTier('title')).toBe('0.5x');
    expect(commitTier('title', () => {})).toBe(false); // prepared copy dropped
    releaseGroup('title');
    releaseGroup('title');
  });
  it('a release cancels a prepared tier', async () => {
    await acquireGroup('play', '0.5x');
    expect(await prepareTier('play', '1x')).toBe(true);
    releaseGroup('play');
    expect(commitTier('play', () => { throw new Error('must not rebind'); })).toBe(false);
    cancelTier('play'); // no-op
  });
});

describe('default tier for groups loaded outside SceneManager (PX-RES-09)', () => {
  it('acquireGroup without a tier follows the current screen', async () => {
    setScreenPx(0.4, 1); // small low-DPR window
    await acquireGroup('boot');
    expect(groupTier('boot')).toBe('0.5x');
    releaseGroup('boot');
    setScreenPx(1, 2);
    await acquireGroup('boot');
    expect(groupTier('boot')).toBe('1x');
    releaseGroup('boot');
    setScreenPx(1, 1);
  });
});

describe('failed image load cleans up (PX-LOAD-08)', () => {
  it('textures already in the cache when the load fails are unloaded and their references dropped', async () => {
    // one image whose file is missing (url() throws) while its alias already sits in the cache from the half-done load
    const manifest = { group: 'zz', assets: { 'a.b': { type: 'sprite' as const, files: { '1x.avif': 'a.b@1x.avif', '1x.png': 'a.b@1x.png' } } } };
    cached.add('a.b#1x');
    await expect(__loadImages('zz', manifest, '1x')).rejects.toThrow(/asset file missing/);
    expect(Assets.unload).toHaveBeenCalledWith('a.b#1x');
    expect(cached.has('a.b#1x')).toBe(false);
  });
});
