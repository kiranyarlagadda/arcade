import { describe, expect, it } from 'vitest';
import { ROUTE, initial, inside, offset, point, route, step, targets } from '../src/games/apogee/rules.js';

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

describe('apogee state machine', () => {
  it('consumes start separately and lets the last orbit edge beat timeout', () => {
    // Freeze the initial input and state it literally.
    const base = Object.freeze(initial());
    expect(base).toEqual({
      phase: 'idle', leg: 0, age: 0, k: 0, f: 0, loaded: false,
      seals: 3, score: 0, chain: 0, longest: 0, misses: 0, receipt: '',
    });

    // The start press is consumed as its own step: idle -> orbit at age 0.
    const orbit = step(base, true);
    expect(orbit.phase).toBe('orbit');
    expect(orbit.leg).toBe(0);
    expect(orbit.age).toBe(0);
    // The courier rides the orbit position for age 0 on leg 0.
    const start = point(orbit.leg, offset(orbit.age, route(orbit.leg).P), 0);
    expect(start.x).toBeCloseTo(160, 6);
    expect(start.y).toBeCloseTo(140, 6);
    // The frozen source is untouched by the start press.
    expect(base.phase).toBe('idle');
    expect(base.age).toBe(0);

    // Ninety unpressed steps wind the arm up to age 90.
    let wound = orbit;
    for (let i = 0; i < 90; i += 1) {
      wound = step(wound, false);
    }
    expect(wound.phase).toBe('orbit');
    expect(wound.age).toBe(90);

    // The release consumes a separate step: orbit -> flight at k = 0, f = 0.
    const flight = step(wound, true);
    expect(flight.phase).toBe('flight');
    expect(flight.age).toBe(90);
    expect(flight.k).toBe(0);
    expect(flight.f).toBe(0);
    expect(flight.loaded).toBe(false);

    // Fork a last-edge orbit fixture: one seal, two misses, age 719.
    const edge = Object.freeze({
      phase: 'orbit', leg: 0, age: 719, k: 0, f: 0, loaded: false,
      seals: 1, score: 0, chain: 0, longest: 0, misses: 2, receipt: '',
    });

    // Pressing on the final orbit tick beats the timeout and enters flight.
    const edgeFlight = step(edge, true);
    expect(edgeFlight.phase).toBe('flight');
    expect(edgeFlight.k).toBe(-91);
    expect(edgeFlight.f).toBe(0);
    expect(edgeFlight.seals).toBe(1);
    expect(edgeFlight.age).toBe(719);

    // Letting the same tick pass settles LATE and spends the last seal.
    const edgeLate = step(edge, false);
    expect(edgeLate.phase).toBe('results');
    expect(edgeLate.receipt).toBe('LATE');
    expect(edgeLate.age).toBe(0);
    expect(edgeLate.seals).toBe(0);
    expect(edgeLate.misses).toBe(3);

    // Neither branch mutates its frozen source ...
    expect(edge.age).toBe(719);
    expect(edge.seals).toBe(1);
    expect(edge.misses).toBe(2);
    // ... and neither branch exposes age 720.
    expect(edgeFlight.age).not.toBe(720);
    expect(edgeLate.age).not.toBe(720);
  });
});