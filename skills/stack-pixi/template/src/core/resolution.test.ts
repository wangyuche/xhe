import { describe, expect, it } from 'vitest';
import { MAX_RESOLUTION, targetResolution } from './resolution';

describe('targetResolution (PX-RES-08)', () => {
  it('draws a DPR-3 phone at 3 (cap is 3, not 2)', () => {
    expect(MAX_RESOLUTION).toBe(3);
    expect(targetResolution(3)).toBe(3);
  });
  it('follows fractional DPR below the cap', () => expect(targetResolution(2.625)).toBe(2.625));
  it('caps higher DPR at 3', () => expect(targetResolution(4)).toBe(3));
  it('uses 1 when DPR is missing', () => expect(targetResolution(0)).toBe(1));
});
