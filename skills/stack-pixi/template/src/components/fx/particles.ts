/**
 * Fixed particle pool (PX-FX-03 / PX-PERF-03) as plain numbers (no pixi import, node-testable).
 * `cap` objects are made once and never grown; spawn() reuses a dead one or returns undefined when all are alive (the burst is
 * simply smaller). The Pixi side (ParticleLayer.ts) keeps one sprite per slot. Every curve is eased, none is linear.
 * Units: px and ms (gravity px / ms², speeds px / ms).
 */
export interface Particle {
  live: boolean;
  x: number; y: number; vx: number; vy: number;
  /** gravity (px / ms², +y is down) */
  g: number;
  age: number; life: number;
  rot: number; spin: number;
  /** base size (px) and the values to draw this frame */
  size: number; scale: number; alpha: number;
  tint: number;
}

const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);
const easeInQuad = (t: number): number => clamp01(t) ** 2;
const easeInExpo = (t: number): number => { const x = clamp01(t); return x <= 0 ? 0 : 2 ** (10 * x - 10); };

export class ParticlePool {
  readonly items: readonly Particle[];
  private next = 0;
  private liveCount = 0;

  /** `cap` = hard limit of live particles for the whole effect layer (a project value, e.g. 150; budgets 文件). */
  constructor(readonly cap: number) {
    if (!(Number.isInteger(cap) && cap > 0)) throw new Error(`ParticlePool cap must be a positive integer (got ${cap})`);
    this.items = Array.from({ length: cap }, (): Particle => ({ live: false, x: 0, y: 0, vx: 0, vy: 0, g: 0, age: 0, life: 0, rot: 0, spin: 0, size: 0, scale: 0, alpha: 0, tint: 0xffffff }));
  }

  get alive(): number { return this.liveCount; }

  spawn(): Particle | undefined {
    for (let k = 0; k < this.cap; k++) {
      const p = this.items[(this.next + k) % this.cap]!;
      if (p.live) continue;
      this.next = (this.next + k + 1) % this.cap;
      p.live = true;
      p.age = 0;
      this.liveCount++;
      return p;
    }
    return undefined;
  }

  /** Advance every live particle by dt ms: gravity, a little air drag, spin, shrink (ease-in) and fade (ease-in). */
  step(dt: number): void {
    if (!this.liveCount) return;
    for (const p of this.items) {
      if (!p.live) continue;
      p.age += dt;
      if (p.age >= p.life) { p.live = false; p.alpha = 0; this.liveCount--; continue; }
      const k = p.age / p.life;
      p.vy += p.g * dt;
      p.vx *= Math.exp(-0.0012 * dt); // air drag, stable for any frame time (a long frame never flips the sign)
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      p.scale = 1 - easeInQuad(k);
      p.alpha = 1 - easeInExpo(k) * 0.4 - easeInQuad(k) * 0.6;
    }
  }

  clear(): void {
    for (const p of this.items) { p.live = false; p.alpha = 0; }
    this.liveCount = 0;
  }
}

export interface BurstOptions {
  x: number; y: number;
  /** particles wanted (fewer when the pool is full) */
  count: number;
  /** reference length (px), e.g. the object's height: speed, size and gravity scale with it */
  unit: number;
  /** colours, cycled (design.ts FX_TINT light / main, PX-FX-02) */
  tints: readonly number[];
  rnd?: () => number;
}

/**
 * Spark burst at (x, y): thrown mostly upwards and outwards with an initial speed, gravity, spin and a shrink / fade.
 * Returns how many the pool could give.
 */
export function emitBurst(pool: ParticlePool, o: BurstOptions): number {
  const rnd = o.rnd ?? Math.random;
  const u = o.unit;
  let made = 0;
  for (let k = 0; k < o.count; k++) {
    const p = pool.spawn();
    if (!p) break;
    const a = -Math.PI / 2 + ((k + rnd() * 0.8) / o.count - 0.5) * Math.PI * 1.8; // spread round the circle, biased upwards
    const v = u * (0.003 + 0.0032 * rnd());
    p.x = o.x + Math.cos(a) * u * 0.16;
    p.y = o.y + Math.sin(a) * u * 0.16;
    p.vx = Math.cos(a) * v;
    p.vy = Math.sin(a) * v - u * 0.0011;
    p.g = u * 0.0000075;
    p.life = 480 + 320 * rnd();
    p.rot = rnd() * Math.PI;
    p.spin = (rnd() - 0.5) * 0.024;
    p.size = u * (0.13 + 0.11 * rnd());
    p.scale = 1;
    p.alpha = 1;
    p.tint = o.tints.length ? o.tints[k % o.tints.length]! : 0xffffff;
    made++;
  }
  return made;
}
