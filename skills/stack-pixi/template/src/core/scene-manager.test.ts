import { beforeEach, describe, expect, it, vi } from 'vitest';

// SceneManager without pixi or a DOM: the asset module, the error screen, safe area and the dialog watcher are mocked.
const screen = vi.hoisted(() => ({ px: 1 }));
const assets = vi.hoisted(() => ({
  acquireGroup: vi.fn(async () => {}),
  releaseGroup: vi.fn(),
  prepareTier: vi.fn(),
  cancelTier: vi.fn(),
  commitTier: vi.fn((_g: string, rebind: () => void) => { rebind(); return true; }),
  groupTier: vi.fn(() => '0.5x'),
  setScreenPx: vi.fn((scale: number, res: number) => { screen.px = scale * res; }),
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
const { tierFor } = await import('../assets/tier');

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
  beforeEach(() => {
    for (const f of Object.values(assets)) f.mockClear();
    assets.groupTier.mockReturnValue('0.5x');
    assets.prepareTier.mockReset().mockReturnValue(new Promise(() => {}));
  });
  /** enter a scene without triggering an upgrade on the way in (its group already at 1x), then report 0.5x again */
  const enter = async (sm: { go(n: string): Promise<void> }, name: string): Promise<void> => {
    assets.groupTier.mockReturnValue('1x');
    await sm.go(name);
    assets.groupTier.mockReturnValue('0.5x');
  };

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

  // scene switches below go through go() (mocked scene modules), like the game does
  it('A was upgrading when B took over: A is cancelled, its late result is ignored (not marked failed), B is checked', async () => {
    const { sm } = setup();
    const internals = sm as unknown as { failedTiers: Set<string> };
    await enter(sm, 'title');
    const d = deferred();
    assets.prepareTier.mockReset().mockReturnValueOnce(d.p).mockReturnValue(new Promise(() => {}));
    sm.layout(); // A (title) starts its 1x load
    await sm.go('play'); // B takes over
    expect(assets.cancelTier).toHaveBeenCalledWith('title');
    expect(assets.prepareTier).toHaveBeenLastCalledWith('play', '1x'); // checked after the switch
    d.resolve(false); // A's cancelled load reports back late
    await flush();
    expect(internals.failedTiers.has('title:1x')).toBe(false);
    expect(assets.commitTier).not.toHaveBeenCalled();
  });

  it('a prepared tier that finishes after the switch started is cancelled, not committed (no 1x / 0.5x pair left behind)', async () => {
    const { sm, ticks } = setup();
    await enter(sm, 'title');
    const d = deferred();
    assets.prepareTier.mockReset().mockReturnValueOnce(d.p).mockReturnValue(new Promise(() => {}));
    sm.layout();
    await sm.go('play');
    d.resolve(true);
    await flush();
    expect(assets.cancelTier).toHaveBeenCalledWith('title');
    expect(assets.commitTier).not.toHaveBeenCalled();
    expect(ticks).toHaveLength(0);
  });

  it('a switch while waiting for the idle tick stops the tick and cancels the prepared tier', async () => {
    const { sm, ticks } = setup();
    await enter(sm, 'title');
    assets.prepareTier.mockReset().mockReturnValueOnce(Promise.resolve(true)).mockReturnValue(new Promise(() => {}));
    sm.layout();
    await flush();
    expect(ticks).toHaveLength(1);
    await sm.go('play');
    expect(ticks).toHaveLength(0);
    expect(assets.cancelTier).toHaveBeenCalledWith('title');
    expect(assets.commitTier).not.toHaveBeenCalled();
  });

  it('failures of the old scene are cleared only when the new scene is current', async () => {
    const { sm } = setup();
    const internals = sm as unknown as { failedTiers: Set<string> };
    await enter(sm, 'title');
    assets.prepareTier.mockReset().mockReturnValue(Promise.resolve(false));
    sm.layout();
    await flush();
    expect(internals.failedTiers.has('title:1x')).toBe(true);
    assets.prepareTier.mockReturnValue(new Promise(() => {}));
    await sm.go('play');
    expect(internals.failedTiers.has('title:1x')).toBe(false);
  });
});

describe('screen px for groups acquired without a tier (PX-RES-09)', () => {
  it('small window at boot → grown: a panel group acquired afterwards gets 1x even when no upgrade check runs', () => {
    const { sm } = setup();
    const app = (sm as unknown as { app: { screen: { width: number; height: number } } }).app;
    app.screen.width = Math.round(DESIGN.width * 0.4); app.screen.height = Math.round(DESIGN.height * 0.4);
    sm.current = { name: 'title', scene: { root: {}, layout: vi.fn(), setInputEnabled: vi.fn(), destroy: vi.fn() } }; // no rebindTextures: checkTier returns early
    sm.layout();
    expect(tierFor('shop', screen.px, 1)).toBe('0.5x');
    app.screen.width = DESIGN.width; app.screen.height = DESIGN.height;
    sm.layout();
    expect(tierFor('shop', screen.px, 1)).toBe('1x');
  });
});
