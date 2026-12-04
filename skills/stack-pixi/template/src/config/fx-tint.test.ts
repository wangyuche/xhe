import { describe, expect, it } from 'vitest';
import { FX_TINT, FX_TRIGGERS, fxTint } from './design';

describe('PX-FX-02 effect colours come from the asset (one table, no fallback)', () => {
  it('every key that triggers an effect has its own FX_TINT entry', () => {
    const missing = FX_TRIGGERS.filter((k) => !Object.prototype.hasOwnProperty.call(FX_TINT, k));
    expect(missing, 'add these keys to FX_TINT in src/config/design.ts').toEqual([]);
    for (const k of FX_TRIGGERS) {
      const t = fxTint(k);
      expect(Number.isInteger(t.main) && t.main >= 0 && t.main <= 0xffffff).toBe(true);
      expect(Number.isInteger(t.light) && t.light >= 0 && t.light <= 0xffffff).toBe(true);
    }
  });
  it('an unknown key throws instead of silently drawing white light', () => {
    expect(() => fxTint('__no_such_key__')).toThrow(/FX_TINT/);
    expect(() => fxTint('constructor')).toThrow(/FX_TINT/);
    expect(() => fxTint('toString')).toThrow(/FX_TINT/);
  });
});
