import { describe, expect, it } from 'vitest';
import { DESIGN } from '../config/design';
import { computeFit, orientedFit } from './layout';

const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe('orientedFit', () => {
  it('turns a portrait screen for a landscape game and rotates the insets with it', () => {
    const p = orientedFit(390, 844, { top: 47, right: 0, bottom: 34, left: 0 }, true);
    const l = computeFit(844, 390, { top: 0, right: 47, bottom: 0, left: 34 }); // same turn as the original SceneManager code
    expect(p).toEqual(l);
  });
  it('leaves a screen already in the game orientation alone', () => {
    expect(orientedFit(1920, 1080, none, true)).toEqual(computeFit(1920, 1080, none));
  });
  it('does not turn a portrait game on a landscape desktop (it cannot rotate)', () => {
    expect(orientedFit(1920, 1080, none, false, false)).toEqual(computeFit(1920, 1080, none));
  });
  it('does not turn a square (any-orientation) design', () => {
    expect(orientedFit(390, 844, none, true, true)).toEqual(computeFit(390, 844, none));
  });
});

describe('computeFit', () => {
  it('scales the design to fit and centres it', () => {
    const f = computeFit(DESIGN.width / 2, DESIGN.height, none);
    expect(f.scale).toBeCloseTo(0.5);
    expect(f.x).toBeCloseTo(0);
    expect(f.y).toBeCloseTo(DESIGN.height / 4);
  });
  it('keeps content inside the safe area', () => {
    const f = computeFit(DESIGN.width, DESIGN.height, { top: 0, right: 40, bottom: 0, left: 40 });
    expect(f.x).toBeGreaterThanOrEqual(40);
    expect(f.x + DESIGN.width * f.scale).toBeLessThanOrEqual(DESIGN.width - 40 + 1e-6);
  });
});
