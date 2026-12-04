import { ANY_ORIENTATION, DESIGN, LANDSCAPE } from '../config/design';
import type { Insets } from './safe-area';

/** 設計座標 → 畫面(CSS px)的等比縮放與置中(扣掉安全區)。純函式,不 import pixi。 */
export interface Fit { scale: number; x: number; y: number; screenW: number; screenH: number }

export function computeFit(screenW: number, screenH: number, insets: Insets): Fit {
  const w = Math.max(1, screenW - insets.left - insets.right);
  const h = Math.max(1, screenH - insets.top - insets.bottom);
  const scale = Math.min(w / DESIGN.width, h / DESIGN.height);
  return {
    scale,
    x: insets.left + (w - DESIGN.width * scale) / 2,
    y: insets.top + (h - DESIGN.height * scale) / 2,
    screenW,
    screenH,
  };
}

/**
 * Fit for choosing asset tiers (SceneManager and the quality probe share it). Only a landscape game on a portrait screen is
 * turned — a phone held the wrong way that the player will rotate (the #rotate prompt): it gets the landscape fit it will have,
 * with the safe-area insets turned 90°. A portrait game on a landscape screen is usually a desktop that cannot rotate, and a
 * square design accepts any orientation: both use the screen as it is.
 */
export function orientedFit(screenW: number, screenH: number, insets: Insets, landscape: boolean = LANDSCAPE, anyOrientation: boolean = ANY_ORIENTATION): Fit {
  if (anyOrientation || !landscape || screenH <= screenW) return computeFit(screenW, screenH, insets);
  return computeFit(screenH, screenW, { top: insets.left, right: insets.top, bottom: insets.right, left: insets.bottom });
}
