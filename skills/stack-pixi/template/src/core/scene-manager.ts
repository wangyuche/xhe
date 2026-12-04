import type { Application, Container } from 'pixi.js';
import { acquireGroup, cancelTier, commitTier, groupTier, prepareTier, releaseGroup } from '../assets';
import { tierFor, type Tier } from '../assets/tier';
import { t } from '../i18n';
import { showError } from './app';
import { LANDSCAPE } from '../config/design';
import { computeFit, type Fit } from './layout';
import { watchModalDialogs } from './modal-guard';
import { readSafeArea } from './safe-area';

/** 場景介面:每個場景一個資料夾、動態 import、各自一個 chunk(PX-LOAD-01;場景只從這裡動態 import,PX-LOAD-09)。 */
export interface Scene {
  readonly root: Container;
  /** 唯一的版面入口(PX-RES-03):由 SceneManager 在 renderer resize 時呼叫。 */
  layout(fit: Fit): void;
  setInputEnabled(enabled: boolean): void;
  /** PX-LIFE-01:destroy({children:true}),移除監聽、ticker 回呼、dialog 綁定。 */
  destroy(): void;
  /**
   * PX-RES-07(選填):群組換了級別(視窗變大,0.5x → 1x)之後呼叫;把持有該群組貼圖的物件改指
   * `texture()` / `frameTextures()` 的新貼圖(舊級別在這之後立刻釋放)。沒有實作的場景到下次切換場景才換級別。
   */
  rebindTextures?(group: string): void;
  /** 選填:回 false 時延後換級別(例如動畫進行中不想換貼圖);預設隨時可換。 */
  texturesIdle?(): boolean;
}

export interface SceneContext {
  app: Application;
  go: (name: SceneName) => Promise<void>;
}

/** 場景表:新增場景時在這裡加一行;只能從這裡動態 import 場景(首屏不靜態 import 其他場景)。 */
const SCENES = {
  title: { group: 'title', load: () => import('../scenes/title/TitleScene') },
  play: { group: 'play', load: () => import('../scenes/play/PlayScene') },
} as const;
export type SceneName = keyof typeof SCENES;

export class SceneManager {
  private current?: { name: SceneName; scene: Scene };
  private queue: Promise<void> = Promise.resolve();
  private modalOpen = false;

  constructor(private readonly app: Application) {
    app.renderer.on('resize', () => this.layout());
    watchModalDialogs((open) => {
      this.modalOpen = open;
      this.current?.scene.setInputEnabled(!open);
    });
  }

  /** 給場景用:切換失敗(chunk 或素材載入失敗)顯示錯誤畫面與重新載入,不留下沒反應的按鈕。 */
  goSafe(name: SceneName): Promise<void> {
    return this.go(name).catch((e: unknown) => {
      console.warn('scene switch failed', e);
      showError(t('error.load'));
    });
  }

  get currentName(): SceneName | undefined {
    return this.current?.name;
  }

  private pending?: SceneName;

  go(name: SceneName): Promise<void> {
    // 連點同一個按鈕:同一個場景已在切換中或已是目前場景就不重複切換
    if (this.pending === name || (!this.pending && this.current?.name === name)) return this.queue.catch(() => {});
    this.pending = name;
    // 前一次切換失敗不能卡住之後的切換:佇列先吞掉錯誤再接下一個
    const run = this.queue.catch(() => {}).then(() => this.swap(name)).finally(() => { if (this.pending === name) this.pending = undefined; });
    this.queue = run;
    return run;
  }

  /** 群組在目前畫面需要的級別(PX-RES-09);用「轉到正確方向後」的畫面算(直式開機的橫式遊戲,旋轉後也拿 1x)。 */
  private tierOf(group: string): Tier {
    const { width, height } = this.app.screen;
    const [w, h] = LANDSCAPE ? [Math.max(width, height), Math.min(width, height)] : [Math.min(width, height), Math.max(width, height)];
    const ins = readSafeArea();
    // 寬高對調時安全區也要跟著轉 90°
    const swapped = w !== width;
    const fit = computeFit(w, h, swapped ? { top: ins.left, right: ins.top, bottom: ins.right, left: ins.bottom } : ins);
    return tierFor(group, fit.scale, this.app.renderer.resolution);
  }

  private upgrading?: string;
  private commitTick?: () => void;

  /**
   * PX-RES-07:目前場景的群組是 0.5x、畫面變大後需要 1x → 背景載入 1x(prepareTier),場景 idle 時換上(commitTier)並釋放 0.5x。
   * 只升級不降級(視窗來回拉不會反覆重載)。場景要自己 opt-in 實作 rebindTextures 才換(沒實作 = 舊貼圖還在用,不換)。
   */
  private checkTier(): void {
    const cur = this.current;
    if (!cur?.scene.rebindTextures || this.upgrading || this.pending) return;
    const group = SCENES[cur.name].group;
    if (groupTier(group) !== '0.5x' || this.tierOf(group) !== '1x') return;
    this.upgrading = group;
    void prepareTier(group, '1x').then((ok) => {
      if (!ok) { this.upgrading = undefined; return; }
      if (this.current !== cur) { this.dropUpgrade(group); return; }
      const tick = (): void => {
        if (this.current !== cur) { this.stopCommitTick(); this.dropUpgrade(group); return; }
        if (cur.scene.texturesIdle && !cur.scene.texturesIdle()) return;
        this.stopCommitTick();
        this.upgrading = undefined;
        commitTier(group, () => cur.scene.rebindTextures!(group));
      };
      this.commitTick = tick;
      this.app.ticker.add(tick);
    });
  }

  /**
   * 準備好的級別沒有換上就換了場景:丟掉暫存的那一份(新場景可能共用同一群組,releaseGroup 不會清掉它,
   * 否則 1x / 0.5x 兩份貼圖並存),再讓新場景自己判斷要不要升級。
   */
  private dropUpgrade(group: string): void {
    cancelTier(group);
    this.upgrading = undefined;
    this.checkTier();
  }

  private stopCommitTick(): void {
    if (this.commitTick) this.app.ticker.remove(this.commitTick);
    this.commitTick = undefined;
  }

  private async swap(name: SceneName): Promise<void> {
    const def = SCENES[name];
    const acquired = acquireGroup(def.group, this.tierOf(def.group));
    let scene: Scene;
    try {
      const [mod] = await Promise.all([def.load(), acquired]);
      scene = mod.default({ app: this.app, go: (n) => this.goSafe(n) });
    } catch (e) {
      // 載入或建立失敗:已取得的素材群組要還回去(參考計數)
      await acquired.then(() => releaseGroup(def.group), () => {});
      throw e;
    }
    const prev = this.current;
    this.app.stage.addChild(scene.root);
    this.current = { name, scene };
    scene.setInputEnabled(!this.modalOpen);
    // DEV only: lets the quality E2E tell "this scene did not opt in to tier upgrades" from "the upgrade failed"
    if (import.meta.env.DEV) document.documentElement.dataset.tierUpgrade = scene.rebindTextures ? 'on' : 'off';
    this.layout();
    if (prev) {
      prev.scene.destroy();
      releaseGroup(SCENES[prev.name].group);
    }
    performance.mark(`${name}:ready`);
  }

  layout(): void {
    const { width, height } = this.app.screen;
    this.current?.scene.layout(computeFit(width, height, readSafeArea()));
    this.checkTier();
  }
}
