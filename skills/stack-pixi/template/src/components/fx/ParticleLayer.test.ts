import { describe, expect, it, vi } from 'vitest';

// minimal pixi stand-ins (node has no GPU): only what ParticleLayer touches
vi.mock('pixi.js', () => {
  class Container { children: unknown[] = []; addChild(...c: unknown[]): void { this.children.push(...c); } destroy(): void {} }
  class Sprite { anchor = { set: () => {} }; position = { set: () => {} }; visible = true; rotation = 0; alpha = 1; tint = 0xffffff; blendMode = 'normal'; setSize(): void {} constructor(readonly texture: unknown) {} }
  return { Container, Sprite };
});
const motion = vi.hoisted(() => ({ prefersReducedMotion: vi.fn(() => false) }));
vi.mock('../../services/motion', () => motion);

const { ParticleLayer } = await import('./ParticleLayer');
const burst = { x: 0, y: 0, count: 10, unit: 100, tints: [0xffffff] };

describe('PX-FX-04 ParticleLayer honours reduced motion and fast-forward', () => {
  it('bursts normally, skips while fast-forwarding', () => {
    motion.prefersReducedMotion.mockReturnValue(false);
    const layer = new ParticleLayer({} as never, 20);
    expect(layer.burst(burst, true)).toBe(0);
    expect(layer.burst(burst)).toBe(10);
    expect(layer.pool.alive).toBe(10);
  });
  it('reads reduced motion on every call: switched on mid-game → no new particles and live ones cleared', () => {
    motion.prefersReducedMotion.mockReturnValue(false);
    const layer = new ParticleLayer({} as never, 20);
    layer.burst(burst);
    motion.prefersReducedMotion.mockReturnValue(true);
    layer.update(16);
    expect(layer.pool.alive).toBe(0);
    expect(layer.burst(burst)).toBe(0);
    expect(layer.pool.alive).toBe(0);
  });
});
