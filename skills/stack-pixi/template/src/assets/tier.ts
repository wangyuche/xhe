import { GROUP_MAX_SCALE } from '../config/design';

/**
 * 素材級別:看實際像素需求,不看裝置類型。
 * - PX-RES-09(新骨架用):pxPerUnit = 設計座標到畫面的縮放(Fit.scale)× renderer.resolution × 群組最大顯示倍率
 *   (design.ts GROUP_MAX_SCALE,含動畫峰值,預設 1);> 0.6 → 1x,否則 0.5x(門檻同 MahjongParty EX-01)。
 * - PX-RES-05 原義(`cover × min(DPR, 2) > 0.6`)保留在 chooseTier(),給還沒換到 RES-09 的專案。
 * 專案可在 budgets「例外」另訂。
 */
export type Tier = '1x' | '0.5x';
export const TIER_1X_ABOVE = 0.6;

/** PX-RES-05(原義):cover × min(DPR, 2) > 0.6 → 1x。 */
export const chooseTier = (cover: number, dpr: number): Tier => (cover * Math.min(dpr || 1, 2) > TIER_1X_ABOVE ? '1x' : '0.5x');

/** PX-RES-09:螢幕 px / 顯示單位 > 0.6 → 1x。 */
export const tierForPx = (pxPerUnit: number): Tier => (pxPerUnit > TIER_1X_ABOVE ? '1x' : '0.5x');

/** PX-RES-09:`group` 在這個 fit scale 與 renderer resolution 下的級別(SceneManager 載入與升級都用這個)。 */
export const tierFor = (group: string, fitScale: number, resolution: number): Tier =>
  tierForPx(fitScale * (resolution || 1) * (GROUP_MAX_SCALE[group] ?? 1));
