import { Container, Sprite, type Texture } from 'pixi.js';
import { prefersReducedMotion } from '../../services/motion';
import { ParticlePool, emitBurst, type BurstOptions } from './particles';

/**
 * Pooled sparks on screen (PX-FX-03): one additive sprite per pool slot, made once; dead slots are hidden.
 * burst() does nothing under prefers-reduced-motion (read on every call, so switching it on mid-game takes effect at once) or
 * while the caller is fast-forwarding (PX-FX-04); live particles are cleared the moment reduced motion is seen.
 * The owner calls update(dt) from its ticker callback and destroy() from its own destroy() (PX-LIFE-01; the texture belongs
 * to FxTextures and is not destroyed here).
 */
export class ParticleLayer extends Container {
  readonly pool: ParticlePool;
  private readonly sprites: Sprite[] = [];

  constructor(texture: Texture, cap: number) {
    super();
    this.pool = new ParticlePool(cap);
    for (let k = 0; k < cap; k++) {
      const s = new Sprite(texture);
      s.anchor.set(0.5);
      s.blendMode = 'add';
      s.visible = false;
      this.sprites.push(s);
    }
    this.addChild(...this.sprites);
  }

  /** Spark burst (tints from design.ts fxTint, PX-FX-02). `skip` = fast-forward / skip requested: no particles. Returns how many started. */
  burst(o: BurstOptions, skip = false): number {
    if (prefersReducedMotion()) { if (this.pool.alive) this.clear(); return 0; }
    if (skip) return 0;
    return emitBurst(this.pool, o);
  }

  update(dt: number): void {
    if (this.pool.alive && prefersReducedMotion()) { this.clear(); return; }
    this.pool.step(dt);
    const items = this.pool.items;
    for (let k = 0; k < items.length; k++) {
      const p = items[k]!, s = this.sprites[k]!;
      s.visible = p.live && p.alpha > 0.01 && p.scale > 0.01;
      if (!s.visible) continue;
      s.position.set(p.x, p.y);
      s.rotation = p.rot;
      s.setSize(p.size * p.scale, p.size * p.scale);
      s.alpha = p.alpha;
      s.tint = p.tint;
    }
  }

  /** Hide everything at once (scene reset, reduced motion switched on). */
  clear(): void {
    this.pool.clear();
    for (const s of this.sprites) s.visible = false;
  }

  override destroy(): void {
    super.destroy({ children: true });
  }
}
