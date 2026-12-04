import { describe, expect, it } from 'vitest';
import { RAYS_BROAD, RAYS_THIN, RING_R, glowAlpha, glowPixels, raysPixels, ringPixels, sparkPixels, starPixels, sweepPixels, type FxPixels } from './fx-tex';

const A = (p: FxPixels, x: number, y: number): number => p.data[(y * p.width + x) * 4 + 3]!;

/** Every border pixel is fully transparent, and every pixel is premultiplied white (r = g = b = a). */
function expectCleanEdges(p: FxPixels): void {
  for (let x = 0; x < p.width; x++) { expect(A(p, x, 0)).toBe(0); expect(A(p, x, p.height - 1)).toBe(0); }
  for (let y = 0; y < p.height; y++) { expect(A(p, 0, y)).toBe(0); expect(A(p, p.width - 1, y)).toBe(0); }
  for (let o = 0; o < p.data.length; o += 4) {
    if (p.data[o] !== p.data[o + 3] || p.data[o + 1] !== p.data[o + 3] || p.data[o + 2] !== p.data[o + 3]) throw new Error(`pixel ${o / 4} not premultiplied white`);
  }
}

/** Largest step between horizontal and vertical neighbours (8-bit levels). */
function maxNeighbourStep(p: FxPixels): number {
  let m = 0;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    if (x > 0) m = Math.max(m, Math.abs(A(p, x, y) - A(p, x - 1, y)));
    if (y > 0) m = Math.max(m, Math.abs(A(p, x, y) - A(p, x, y - 1)));
  }
  return m;
}

/** Alpha around a circle of radius `r` (normalised) with ~1 px arc steps. */
function ring(p: FxPixels, r: number): number[] {
  const R = (p.width / 2) * r;
  const n = Math.round(2 * Math.PI * R);
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return A(p, Math.round(p.width / 2 - 0.5 + Math.cos(a) * R), Math.round(p.height / 2 - 0.5 + Math.sin(a) * R));
  });
}

describe('PX-FX-01 effect textures are smooth (no banding, no hard edges)', () => {
  it('glow: alpha falls monotonically along every radius, ≤ 3/255 per pixel, 0 at the edge', () => {
    const g = glowPixels();
    expect(g.width).toBe(g.height);
    const c = g.width / 2;
    expect(A(g, c, c)).toBeGreaterThan(240); // bright centre
    // centre → edge in 8 directions
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      let prev = A(g, c, c);
      for (let k = 1; k < c; k++) {
        const x = c + dx * k, y = c + dy * k;
        if (x < 0 || y < 0 || x >= g.width || y >= g.height) break;
        const a = A(g, x, y);
        expect(a, `monotonic at ${dx},${dy} k=${k}`).toBeLessThanOrEqual(prev);
        expect(prev - a, `step at ${dx},${dy} k=${k}`).toBeLessThanOrEqual(3);
        prev = a;
      }
      expect(prev).toBe(0);
    }
    // and between any two neighbouring pixels of the whole texture
    expect(maxNeighbourStep(g)).toBeLessThanOrEqual(3);
    expectCleanEdges(g);
  });

  it('rays: two layers (8 broad + 14 thin beams) with soft beam sides and soft tips', () => {
    for (const layer of [RAYS_BROAD, RAYS_THIN]) {
      const p = raysPixels(layer);
      expectCleanEdges(p);
      const around = ring(p, 0.4);
      const peak = Math.max(...around);
      expect(peak).toBeGreaterThan(60);
      // count the beams: rising crossings of half the peak round the circle
      let beams = 0;
      for (let k = 0; k < around.length; k++) if (around[k]! >= peak / 2 && around[(k - 1 + around.length) % around.length]! < peak / 2) beams++;
      expect(beams, `beams of the ${layer.beams}-beam layer`).toBe(layer.beams);
      // soft sides: no jump between neighbouring pixels larger than 40 % of the peak (a hard wedge jumps ~100 %)
      let step = 0;
      for (let k = 1; k < around.length; k++) step = Math.max(step, Math.abs(around[k]! - around[k - 1]!));
      expect(step / peak, 'beam side softness').toBeLessThan(0.4);
      // soft tips: brightness fades towards the outside (outer ring dimmer than the inner one, never a hard rim)
      expect(Math.max(...ring(p, 0.85))).toBeLessThan(peak * 0.35);
    }
    // the layers differ (they turn in opposite directions on screen)
    expect(raysPixels(RAYS_BROAD).data).not.toEqual(raysPixels(RAYS_THIN).data);
  });

  it('star, shock-wave ring, spark and sweep band: transparent edges, smooth bodies', () => {
    const star = starPixels();
    const s = star.width / 2;
    expectCleanEdges(star);
    // four points: the axes are brighter than the diagonals at the same distance
    const d = Math.round(s * 0.5);
    expect(A(star, s + d, s)).toBeGreaterThan(A(star, s + Math.round(d * 0.71), s + Math.round(d * 0.71)) + 20);
    expect(A(star, s, s - d)).toBeGreaterThan(40);
    expect(A(star, s, s)).toBeGreaterThan(240);

    const rg = ringPixels();
    expectCleanEdges(rg);
    const c = rg.width / 2;
    const at = (r: number): number => A(rg, Math.round(c + r * c), c);
    expect(at(RING_R)).toBeGreaterThan(200);
    expect(at(0)).toBeLessThan(20);
    expect(at(RING_R) - at(RING_R + 0.2)).toBeGreaterThan(150);
    // the band's sides ramp over several pixels
    let maxStep = 0;
    for (let x = c; x < rg.width - 1; x++) maxStep = Math.max(maxStep, Math.abs(A(rg, x + 1, c) - A(rg, x, c)));
    expect(maxStep).toBeLessThan(80);

    for (const p of [sparkPixels(), sweepPixels()]) {
      expectCleanEdges(p);
      const centre = A(p, p.width / 2, p.height / 2);
      expect(centre).toBeGreaterThan(150);
      // small sprites (64 px) may fall faster, but never in a hard step (< 25 % of the peak between neighbours)
      expect(maxNeighbourStep(p) / centre).toBeLessThan(0.25);
    }
  });

  it('glow field itself is strictly decreasing and reaches 0 before the edge (any size)', () => {
    let prev = glowAlpha(0);
    for (let r = 0.01; r < 1; r += 0.01) {
      const a = glowAlpha(r);
      if (prev > 0) expect(a).toBeLessThan(prev);
      else expect(a).toBe(0);
      prev = a;
    }
    expect(glowAlpha(0.95)).toBe(0);
    for (const size of [64, 128, 256]) {
      const g = glowPixels(size);
      expectCleanEdges(g);
      expect(maxNeighbourStep(g)).toBeLessThanOrEqual(Math.ceil(3 * (512 / size)));
    }
  });
});
