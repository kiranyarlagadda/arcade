import { describe, expect, it } from 'vitest';
import { ROUTE, inside, offset, point, route, targets } from '../src/games/apogee/rules.js';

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

describe('apogee analytic flight', () => {
  it('keeps the signed bow fixed through partial and sideways flights', () => {
    // Row 0 (West AB) launched dead centre: k = 0 sampled across the flight.
    const centre = [
      [0, 200, 100],
      [15, 280, 133.75],
      [30, 360, 160],
      [60, 520, 100],
    ];
    for (const [f, x, y] of centre) {
      const p = point(0, 0, f);
      expect(p.x).toBeCloseTo(x, 6);
      expect(p.y).toBeCloseTo(y, 6);
    }

    // Row 0 launched a quarter period late: only the arm and tangent rotate
    // with k, while the signed bow keeps bending toward the original normal.
    const sideways = [
      [15, 240, 253.75],
      [30, 240, 360],
    ];
    for (const [f, x, y] of sideways) {
      const p = point(0, 90, f);
      expect(p.x).toBeCloseTo(x, 6);
      expect(p.y).toBeCloseTo(y, 6);
    }

    // Row 1 (West BC) gate points.
    const row1 = targets(1);
    expect(row1.parcel.x).toBeCloseTo(600, 6);
    expect(row1.parcel.y).toBeCloseTo(240, 6);
    expect(row1.chute.x).toBeCloseTo(560, 6);
    expect(row1.chute.y).toBeCloseTo(340, 6);

    // Row 4 (Return AB) flight midpoint at k = 0.
    const mid = point(4, 0, 30);
    expect(mid.x).toBeCloseTo(360, 6);
    expect(mid.y).toBeCloseTo(40, 6);

    // Inclusive squared-distance containment at the origin, radius 5.
    expect(inside({ x: 3, y: 4 }, { x: 0, y: 0 }, 5)).toBe(true);
    expect(inside({ x: 3, y: 4.000001 }, { x: 0, y: 0 }, 5)).toBe(false);
  });
});