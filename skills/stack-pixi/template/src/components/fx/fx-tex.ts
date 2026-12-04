/**
 * Effect texture pixels (PX-FX-01), computed in plain TS so the unit test reads exactly what the GPU gets.
 * Every texture is white light with a smooth alpha field (premultiplied: r = g = b = a), evaluated per pixel centre in float and
 * rounded once to 8 bits — no stacked translucent shapes (rings / bands) and no hard-edged polygons. Every border pixel is 0.
 * No pixi import (node-testable); fx-textures.ts uploads the buffers. Sprites using them are additive and tinted per asset
 * (design.ts FX_TINT, PX-FX-02). Optional skeleton component: delete the fx folder if the game has no light effects.
 */
export interface FxPixels {
  width: number;
  height: number;
  /** RGBA, premultiplied white (r = g = b = a). */
  data: Uint8ClampedArray;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Hermite smoothstep from e0 to e1 (e0 > e1 gives a falling edge). */
const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/**
 * Fill a w × h buffer from `f(nx, ny)` (pixel centre in −1..1 on both axes) → alpha 0..1.
 * `edge` = normalised distance from the centre where the field must already be 0: radial fields are evaluated on r / edge so
 * the outermost pixel ring is guaranteed transparent.
 */
function field(w: number, h: number, f: (nx: number, ny: number) => number): FxPixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ny = ((y + 0.5) / h) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w) * 2 - 1;
      const a = Math.round(clamp01(f(nx, ny)) * 255);
      const o = (y * w + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = data[o + 3] = a;
    }
  }
  // border pixels are always transparent (the sampled sprite never ends in a hard edge)
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 4);
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 4);
  return { width: w, height: h, data };
}

/** Radius (normalised) where radial fields reach 0: one pixel inside the border for any size ≥ 32. */
const R_END = 0.94;

/**
 * Soft radial glow: a broad (1 − x²)^2.5 body plus a (1 − x²)^8 hot core, x = r / R_END, so it reaches exactly 0 at R_END.
 * Strictly decreasing along the radius; at 512 px the steepest 8-bit step is 2 / 255 per pixel (PX-FX-01 asks ≤ 3 / 255).
 */
export function glowAlpha(r: number): number {
  const x = r / R_END;
  if (x >= 1) return 0;
  const u = 1 - x * x;
  return 0.6 * u ** 2.5 + 0.4 * u ** 8;
}
export const glowPixels = (size = 512): FxPixels => field(size, size, (x, y) => glowAlpha(Math.hypot(x, y)));

/** Ray layer definitions: two layers (broad + thin) so they can turn in opposite directions. */
export interface RayLayer { beams: number; /** angular half-width (Gaussian σ, radians) */ sigma: number; seed: number; peak: number }
export const RAYS_BROAD: RayLayer = { beams: 8, sigma: 0.12, seed: 7, peak: 0.75 };
export const RAYS_THIN: RayLayer = { beams: 14, sigma: 0.045, seed: 19, peak: 0.9 };

/** Small deterministic generator for the beam jitter (same texture every run). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/**
 * Light beams: every beam is a Gaussian in angle (soft sides) times a radial falloff to its own length (soft tip), with a soft
 * start near the centre so the hub does not form a hard star. Beams are summed (no nearest-beam switch, so no seams).
 */
export function raysPixels(layer: RayLayer, size = 384): FxPixels {
  const rnd = lcg(layer.seed);
  const beams = Array.from({ length: layer.beams }, (_, k) => ({
    a: ((k + (rnd() - 0.5) * 0.35) / layer.beams) * Math.PI * 2,
    len: R_END * (0.72 + 0.28 * rnd()),
    w: layer.sigma * (0.75 + 0.5 * rnd()),
    k: 0.7 + 0.3 * rnd(),
  }));
  return field(size, size, (x, y) => {
    const r = Math.hypot(x, y);
    if (r >= R_END) return 0;
    const th = Math.atan2(y, x);
    let a = 0;
    for (const b of beams) {
      if (r >= b.len) continue;
      let d = th - b.a;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      // the beam widens a little towards its tip (in angle it narrows, so a constant σ looks like a cone)
      const ang = Math.exp(-((d / b.w) ** 2));
      if (ang < 1e-4) continue;
      const along = r / b.len;
      a += b.k * ang * (1 - along) ** 1.6 * smooth(0, 0.18, r);
    }
    return layer.peak * Math.min(1, a) * (1 - smooth(R_END * 0.85, R_END, r));
  });
}

/**
 * Four-point star (sparkle): two crossed tapering streaks + two short diagonal ones + a soft core. Sides are Gaussian, tips taper
 * to 0 before the border.
 */
export function starPixels(size = 128): FxPixels {
  const streak = (u: number, v: number, len: number, width: number): number => {
    const t = Math.abs(u) / len;
    if (t >= 1) return 0;
    const w = width * (1 - t) ** 1.2 + 0.004;
    return (1 - t) ** 2 * Math.exp(-((v / w) ** 2));
  };
  const c = Math.SQRT1_2;
  return field(size, size, (x, y) => {
    const r = Math.hypot(x, y);
    const main = Math.max(streak(x, y, R_END, 0.07), streak(y, x, R_END, 0.07));
    const du = (x + y) * c, dv = (x - y) * c;
    const diag = 0.45 * Math.max(streak(du, dv, 0.45, 0.05), streak(dv, du, 0.45, 0.05));
    const core = Math.exp(-((r / 0.16) ** 2));
    return Math.min(1, main + diag + 0.9 * core) * (1 - smooth(R_END * 0.9, R_END, r));
  });
}

/** Shock-wave ring: Gaussian band at RING_R with a faint inner fill; 0 at the centre's far side and at the border. */
export const RING_R = 0.72;
export function ringPixels(size = 256): FxPixels {
  return field(size, size, (x, y) => {
    const r = Math.hypot(x, y);
    if (r >= R_END) return 0;
    const band = Math.exp(-(((r - RING_R) / 0.055) ** 2));
    const inner = r < RING_R ? 0.14 * (r / RING_R) ** 3 : 0;
    return Math.min(1, band + inner) * (1 - smooth(R_END * 0.88, R_END, r));
  });
}

/** Spark: a small bright core and a wide soft halo (64 px). */
export function sparkPixels(size = 64): FxPixels {
  return field(size, size, (x, y) => {
    const r = Math.hypot(x, y);
    if (r >= R_END) return 0;
    return Math.min(1, Math.exp(-((r / 0.14) ** 2)) + 0.42 * Math.exp(-((r / 0.45) ** 2))) * (1 - smooth(R_END * 0.8, R_END, r));
  });
}

/** Diagonal light band (64 × 256) for a sweep across an object: Gaussian across, smooth fade along. */
export function sweepPixels(w = 64, h = 256): FxPixels {
  return field(w, h, (x, y) => Math.exp(-((x / 0.38) ** 2)) * (1 - smooth(0.55, R_END, Math.abs(y))) * (1 - smooth(0.75, R_END, Math.abs(x))));
}
