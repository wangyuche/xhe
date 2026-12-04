import { describe, expect, it } from 'vitest';
import { ParticlePool, emitBurst } from './particles';

const seq = (): (() => number) => { let s = 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

describe('PX-FX-03 particle pool (fixed cap, reused objects)', () => {
  it('never holds more live particles than the cap; a full pool makes the burst smaller', () => {
    const pool = new ParticlePool(40);
    expect(pool.items.length).toBe(40);
    const made = [0, 1, 2].map(() => emitBurst(pool, { x: 0, y: 0, count: 18, unit: 100, tints: [0xffcc66], rnd: seq() }));
    expect(made).toEqual([18, 18, 4]);
    expect(pool.alive).toBe(40);
    expect(pool.spawn()).toBeUndefined();
    expect(pool.items.length).toBe(40);
  });

  it('reuses the same objects after they die (no new particles per burst)', () => {
    const pool = new ParticlePool(8);
    const objects = new Set(pool.items);
    for (let round = 0; round < 5; round++) {
      emitBurst(pool, { x: 10, y: 10, count: 8, unit: 50, tints: [0xffffff], rnd: seq() });
      expect(pool.alive).toBe(8);
      for (let t = 0; t < 100; t++) pool.step(16); // 1.6 s > max life 0.8 s
      expect(pool.alive).toBe(0);
    }
    for (const p of pool.items) expect(objects.has(p)).toBe(true);
    expect(pool.items.length).toBe(8);
  });

  it('particles shrink and fade (eased) before they die, and cycle the given tints', () => {
    const pool = new ParticlePool(4);
    emitBurst(pool, { x: 0, y: 0, count: 4, unit: 100, tints: [0x111111, 0x222222], rnd: seq() });
    expect(pool.items.map((p) => p.tint)).toEqual([0x111111, 0x222222, 0x111111, 0x222222]);
    const p = pool.items[0]!;
    const samples: Array<[number, number]> = [];
    while (p.live) { samples.push([p.scale, p.alpha]); pool.step(16); }
    for (let k = 1; k < samples.length; k++) {
      expect(samples[k]![0]).toBeLessThanOrEqual(samples[k - 1]![0]);
      expect(samples[k]![1]).toBeLessThanOrEqual(samples[k - 1]![1] + 1e-9);
    }
    expect(p.alpha).toBe(0);
  });

  it('clear() frees every slot', () => {
    const pool = new ParticlePool(5);
    emitBurst(pool, { x: 0, y: 0, count: 5, unit: 10, tints: [], rnd: seq() });
    pool.clear();
    expect(pool.alive).toBe(0);
    expect(pool.spawn()).toBeDefined();
  });

  it('rejects a missing or non-positive cap', () => {
    expect(() => new ParticlePool(0)).toThrow();
    expect(() => new ParticlePool(1.5)).toThrow();
  });
});
