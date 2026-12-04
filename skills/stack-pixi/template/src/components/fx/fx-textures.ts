import { BufferImageSource, Texture } from 'pixi.js';
import { RAYS_BROAD, RAYS_THIN, glowPixels, raysPixels, ringPixels, sparkPixels, starPixels, sweepPixels, type FxPixels } from './fx-tex';

/**
 * Light-effect textures made in code once per scene (PX-FX-01; no art, no filters — PX-PERF-04). Pixels come from fx-tex.ts
 * (smooth float fields) and are uploaded as premultiplied white with mipmaps, so they stay smooth when drawn small.
 * Use them on sprites with `blendMode = 'add'` and `tint` from design.ts fxTint() (PX-FX-02). The scene that creates this
 * calls destroy() in its own destroy() (PX-LIFE-01).
 */
export class FxTextures {
  readonly glow: Texture;
  /** broad ray layer (8 beams) */
  readonly rays: Texture;
  /** thin ray layer (14 beams), turned the other way */
  readonly raysThin: Texture;
  readonly star: Texture;
  /** shock-wave ring: the visible ring sits at RING_R of the texture's half size */
  readonly ring: Texture;
  readonly spark: Texture;
  readonly sweep: Texture;
  private readonly all: Texture[];

  constructor() {
    this.glow = upload(glowPixels());
    this.rays = upload(raysPixels(RAYS_BROAD));
    this.raysThin = upload(raysPixels(RAYS_THIN));
    this.star = upload(starPixels());
    this.ring = upload(ringPixels());
    this.spark = upload(sparkPixels());
    this.sweep = upload(sweepPixels());
    this.all = [this.glow, this.rays, this.raysThin, this.star, this.ring, this.spark, this.sweep];
  }

  destroy(): void {
    for (const t of this.all) t.destroy(true);
  }
}

/** Premultiplied RGBA buffer → texture with a full mip chain and linear filtering. */
export function upload(p: FxPixels): Texture {
  return new Texture({
    source: new BufferImageSource({
      resource: new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength),
      width: p.width,
      height: p.height,
      format: 'rgba8unorm',
      alphaMode: 'premultiplied-alpha',
      autoGenerateMipmaps: true,
      mipmapFilter: 'linear',
      scaleMode: 'linear',
    }),
  });
}
