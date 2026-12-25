// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { spreadShot } from '../src/games/blueprint/weapons.js';

describe('spreadShot', () => {
  it('returns the input direction unchanged when spread is zero', () => {
    const rng = () => 0.5;
    const out = spreadShot(0.3, -0.1, 0, rng);
    expect(out.yaw).toBeCloseTo(0.3, 10);
    expect(out.pitch).toBeCloseTo(-0.1, 10);
  });

  it('returns the exact offset for a fixed rng', () => {
    const values = [0.25, 0.5];
    let i = 0;
    const rng = () => values[i++];
    const out = spreadShot(0, 0, 1, rng);
    const angle = 0.25 * Math.PI * 2;
    const radius = Math.sqrt(0.5) * 1;
    expect(out.yaw).toBeCloseTo(Math.cos(angle) * radius, 10);
    expect(out.pitch).toBeCloseTo(Math.sin(angle) * radius, 10);
  });
});
