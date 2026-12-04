import { describe, expect, it } from 'vitest';
import { chooseTier, tierFor, tierForPx } from './tier';

describe('tier (PX-RES-09)', () => {
  it('uses 1x on a full-size desktop', () => expect(tierFor('any', 1, 1)).toBe('1x'));
  it('uses 0.5x on a small low-DPR window', () => expect(tierFor('any', 0.4, 1)).toBe('0.5x'));
  it('counts the renderer resolution (DPR 3 phone at cover 0.36 → 1x)', () => expect(tierFor('any', 0.36, 3)).toBe('1x'));
  it('threshold is exclusive at 0.6', () => {
    expect(tierForPx(0.6)).toBe('0.5x');
    expect(tierForPx(0.61)).toBe('1x');
  });
});

describe('chooseTier (PX-RES-05, original meaning kept)', () => {
  it('caps DPR at 2', () => expect(chooseTier(0.25, 3)).toBe('0.5x'));
  it('uses 1x on a full-size desktop', () => expect(chooseTier(1, 1)).toBe('1x'));
});
