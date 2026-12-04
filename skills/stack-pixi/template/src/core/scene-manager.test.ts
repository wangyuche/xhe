import { beforeEach, describe, expect, it, vi } from 'vitest';

// SceneManager without pixi or a DOM: the asset module, the error screen, safe area and the dialog watcher are mocked.
const assets = vi.hoisted(() => ({
  acquireGroup: vi.fn(async () => {}),
  releaseGroup: vi.fn(),
  prepareTier: vi.fn(),
  cancelTier: vi.fn(),
  commitTier: vi.fn((_g: string, rebind: () => void) => { rebind(); return true; }),
  groupTier: vi.fn(() => '0.5x'),
}));
vi.mock('../assets', () => assets);
vi.mock('./app', () => ({ showError: vi.fn() }));
vi.mock('./safe-area', () => ({ readSafeArea: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock('./modal-guard', () => ({ watchModalDialogs: () => () => {} }));
// scene modules: a fake scene that opts in to tier upgrades
const fakeScene = () => ({ root: {}, layout: vi.fn(), setInputEnabled: vi.fn(), destroy: vi.fn(), rebindTextures: vi.fn() });
vi.mock('../scenes/title/TitleScene', () => ({ default: fakeScene }));
vi.mock('../scenes/play/PlayScene', () => ({ default: fakeScene }));

const { SceneManager } = await import('./scene-manager');
const { DESIGN } = await import('../config/design');

function setup() {
  const ticks: Array<() => void> = [];
  const app = {
    screen: { width: DESIGN.width, height: DESIGN.height }, // fit scale 1 → the group needs 1x
    renderer: { resolution: 1, on: vi.fn() },
    ticker: { add: (f: () => void) => ticks.push(f), remove: (f: () => void) => { const i = ticks.indexOf(f); if (i >= 0) ticks.splice(i, 1); } },
    stage: { addChild: vi.fn() },
  };
  const sm = new SceneManager(app as never);
  const scene = (name: string) => ({ name, scene: { root: {}, layout: vi.fn(), setInputEnabled: vi.fn(), destroy: vi.fn(), rebindTextures: vi.fn() } });
  return { sm: sm as unknown as { current: unknown; layout(): void; go(n: string): Promise<void> }, ticks, scene };
}
const deferred = () => { let resolve!: (v: boolean) => void; const p = new Promise<boolean>((r) => { resolve = r; }); return { p, resolve }; };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('PX-RES-07 tier upgrade in SceneManager', () => {
  beforeEach(() => { for (const f of Object.values(assets)) f.mockClear(); assets.groupTier.mockReturnValue('0.5x'); });

  it('commits the prepared 1x on the next tick and rebinds the scene', async () => {
    const { sm, ticks, scene } = setup();
    const cur = scene('title');
    sm.current = cur;
    assets.prepareTier.mockReturnValue(Promise.resolve(true));
    sm.layout();
    expect(assets.prepareTier).toHaveBeenCalledWith('title', '1x');
    await flush();
    expect(ticks).toHaveLength(1);
    ticks[0]!();
    expect(assets.commitTier).toHaveBeenCalledTimes(1);
    expect(cur.scene.rebindTextures).toHaveBeenCalledWith('title');
    expect(assets.cancelTier).not.toHaveBeenCalled();
    expect(ticks).toHaveLength(0);
  });

  it('does nothing for a scene that did not opt in (no rebindTextures)', () => {
    const { sm, scene } = setup();
    const cur = scene('title');
    delete (cur.scene as { rebindTextures?: unknown }).rebindTextures;
    sm.current = cur;
    sm.layout();
    expect(assets.prepareTier).not.toHaveBeenCalled();
  });

  it('checks the tier again once a scene switch finishes (the window grew while the scene was loading)', async () => {
    const { sm } = setup();
    assets.prepareTier.mockReturnValue(new Promise(() => {}));
    await sm.go('title');
    expect(assets.prepareTier).toHaveBeenCalledWith('title', '1x');
  });

  it('A was upgrading when B took over: the load of A comes back cancelled (false) → B is checked, not marked failed', async () => {
    const { sm, scene } = setup();
    sm.current = scene('title');
    const d = deferred();
    assets.prepareTier.mockReturnValueOnce(d.p).mockReturnValue(new Promise(() => {}));
    sm.layout(); // A (title) starts its 1x load
    sm.current = scene('play'); // B is now current (it grew while loading; its own check was skipped)
    d.resolve(false); // B's switch released A's group, which cancelled the prepared tier
    await flush();
    expect(assets.prepareTier).toHaveBeenLastCalledWith('play', '1x');
  });

  it('a failed 1x load is not retried on every resize, only after a scene switch', async () => {
    const { sm, scene } = setup();
    sm.current = scene('title');
    assets.prepareTier.mockReturnValue(Promise.resolve(false));
    sm.layout();
    await flush();
    sm.layout();
    sm.layout();
    await flush();
    expect(assets.prepareTier).toHaveBeenCalledTimes(1);
  });

  it('a commit refused because the group has other holders is not retried on this scene', async () => {
    const { sm, ticks, scene } = setup();
    sm.current = scene('title');
    assets.prepareTier.mockReturnValue(Promise.resolve(true));
    assets.commitTier.mockReturnValueOnce(false);
    sm.layout();
    await flush();
    ticks[0]!();
    sm.layout();
    await flush();
    expect(assets.prepareTier).toHaveBeenCalledTimes(1);
  });

  it('cancels the prepared tier when the scene changed before the load finished (no 1x / 0.5x pair left behind)', async () => {
    const { sm, ticks, scene } = setup();
    sm.current = scene('title');
    const d = deferred();
    assets.prepareTier.mockReturnValueOnce(d.p).mockReturnValue(new Promise(() => {}));
    sm.layout();
    sm.current = scene('play');
    d.resolve(true);
    await flush();
    expect(assets.cancelTier).toHaveBeenCalledWith('title');
    expect(assets.commitTier).not.toHaveBeenCalled();
    expect(ticks).toHaveLength(0);
    expect(assets.prepareTier).toHaveBeenLastCalledWith('play', '1x'); // the new scene decides for itself
  });

  it('cancels the prepared tier when the scene changed while waiting for an idle tick', async () => {
    const { sm, ticks, scene } = setup();
    sm.current = scene('title');
    assets.prepareTier.mockReturnValueOnce(Promise.resolve(true)).mockReturnValue(new Promise(() => {}));
    sm.layout();
    await flush();
    sm.current = scene('play');
    ticks[0]!();
    expect(assets.cancelTier).toHaveBeenCalledWith('title');
    expect(assets.commitTier).not.toHaveBeenCalled();
  });
});
