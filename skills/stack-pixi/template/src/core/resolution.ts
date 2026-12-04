/**
 * Canvas resolution (PX-RES-08, the newer version of PX-RES-02). No pixi import, so it is unit-tested in node.
 * Cap 3: a DPR-3 phone drawn at 2 is stretched 1.5× by the browser and every sprite looks soft.
 * DEV-only `?dprcap=<n>` lowers the cap for quality A/B (always off in production builds).
 */
export const MAX_RESOLUTION = 3;

const devCap = (): number | undefined => {
  if (!import.meta.env?.DEV || typeof location === 'undefined') return undefined;
  return Number(new URLSearchParams(location.search).get('dprcap')) || undefined;
};

/** Renderer resolution for a device pixel ratio: min(DPR, cap) (DPR missing → 1; zoomed-out DPR < 1 is kept). */
export function targetResolution(dpr: number = typeof window === 'undefined' ? 1 : window.devicePixelRatio, cap: number = devCap() ?? MAX_RESOLUTION): number {
  return Math.min(dpr || 1, cap);
}
