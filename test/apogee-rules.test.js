import { describe, expect, it } from 'vitest';
import { ROUTE, offset, route } from '../src/games/apogee/rules.js';

describe('apogee rules', () => {
  it('wraps the second pass and preserves signed route normals', () => {
    // Row 1: B -> C on the West Loop.
    const row1 = route(1);
    expect(row1.L).toBe(200);
    expect(row1.N).toEqual({ x: -1, y: 0 });
    expect(row1.H).toBe(-40);

    // Row 4: A -> B on the Return lap, the second pass around the route.
    const row4 = route(4);
    expect(row4.L).toBe(320);
    expect(row4.N).toEqual({ x: 0, y: 1 });
    expect(row4.H).toBe(-60);

    // Row 11: D -> A on the Express lap.
    const row11 = route(11);
    expect(row11.L).toBe(200);
    expect(row11.N).toEqual({ x: 1, y: 0 });
    expect(row11.H).toBe(-40);

    // Signed wrap at P=360 across the second pass; the half turn is -180,
    // never +180.
    const ages = [0, 89, 90, 269, 270, 450, 462, 719];
    const expected = [-90, -1, 0, 179, -180, 0, 12, -91];
    expect(ages.map((age) => offset(age, 360))).toEqual(expected);
    expect(offset(270, 360)).not.toBe(180);

    // route(12) must throw instead of recycling AB.
    expect(() => route(12)).toThrow(RangeError);
    expect(() => route(-1)).toThrow(RangeError);
    expect(() => route(2.5)).toThrow(RangeError);

    // The route table is immutable.
    expect(Object.isFrozen(ROUTE)).toBe(true);
  });
});