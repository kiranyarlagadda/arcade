// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ROUTE, initial, inside, offset, point, route, step, targets } from '../src/games/apogee/rules.js';

// Test-only drivers for the recovery gate. wait runs n unpressed steps;
// transfer winds n waits, spends one separate press on the release at f=0,
// then lets the flight settle over sixty more unpressed steps.
const wait = (s, n) => {
  let out = s;
  for (let i = 0; i < n; i += 1) {
    out = step(out, false);
  }
  return out;
};

const transfer = (s, n) => {
  const launched = step(wait(s, n), true);
  let out = launched;
  for (let i = 0; i < 60; i += 1) {
    out = step(out, false);
  }
  return out;
};

// Exhaustive-sweep table, stated literally per lap: the period, the
// inclusive absolute offset limits on long legs (AB, CD) and short legs
// (BC, DA), and the single long-leg |k| that loads the saddle but misses
// the chute, which settles WIDE instead of EMPTY.
const SWEEP_LAPS = [
  { P: 360, longLimit: 8, shortLimit: 12, wideOnLong: null },
  { P: 300, longLimit: 4, shortLimit: 7, wideOnLong: 5 },
  { P: 240, longLimit: 2, shortLimit: 4, wideOnLong: 3 },
];

// Sweep one leg across every orbit age: seed a fresh orbit at the age with
// three seals and zero counters, spend one separate press on the release,
// then let the flight settle over sixty unpressed steps. The signed error
// is enumerated independently of the module: the raw age - P/4 runs from
// -P/4 through 3P/4-1, and P is subtracted at or above P/2.
const sweepLeg = (leg) => {
  const { P } = SWEEP_LAPS[Math.floor(leg / 4)];
  const rows = [];
  for (let age = 0; age < P; age += 1) {
    const seed = Object.freeze({
      phase: 'orbit', leg, age, k: 0, f: 0, loaded: false,
      seals: 3, score: 0, chain: 0, longest: 0, misses: 0, receipt: '',
    });
    let settled = step(seed, true);
    for (let i = 0; i < 60; i += 1) {
      settled = step(settled, false);
    }
    let k = age - P / 4;
    if (k >= P / 2) {
      k -= P;
    }
    rows.push({ age, k, settled });
  }
  return rows;
};

// Drive one input stream through two shifts that each start from an
// independent idle state with their own separate start press, comparing
// the complete state after every identical input. Ticks count every step
// after the start press; checkpoints land wherever the input asks.
const replay = (program) => {
  let left = initial();
  let right = initial();
  left = step(left, true);
  right = step(right, true);
  expect(left).toEqual(right);
  let ticks = 0;
  const checkpoints = [];
  for (const input of program) {
    left = step(left, input.press);
    right = step(right, input.press);
    ticks += 1;
    expect(left).toEqual(right);
    if (input.mark) {
      checkpoints.push({ ticks, state: left });
    }
  }
  return { state: left, ticks, checkpoints };
};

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

describe('apogee flight settlement', () => {
  it('samples BC only at thirty and distinguishes empty from wide', () => {
    // West BC (leg 1) wound to age 103 with one banked delivery: the release
    // freezes k at 13 and the counters start from score 150, chain 1, seals 3.
    const wound = Object.freeze({
      phase: 'orbit', leg: 1, age: 103, k: 0, f: 0, loaded: false,
      seals: 3, score: 150, chain: 1, longest: 1, misses: 0, receipt: '',
    });
    const released = step(wound, true);
    expect(released.phase).toBe('flight');
    expect(released.k).toBe(13);
    expect(released.f).toBe(0);
    expect(released.loaded).toBe(false);

    // Wind to f=29: the courier sits inside the saddle but has not been
    // sampled yet, so loaded is still false.
    let at29 = released;
    for (let i = 0; i < 29; i += 1) {
      at29 = step(at29, false);
    }
    expect(at29.f).toBe(29);
    expect(at29.loaded).toBe(false);
    const near = point(1, 13, 29);
    expect(Math.hypot(near.x - 600, near.y - 240)).toBeCloseTo(23.080419, 6);
    expect(inside(near, { x: 600, y: 240 }, 24)).toBe(true);

    // A queued edge is discarded mid-flight: f still advances by exactly one
    // and the frozen k survives, even though the crest is now outside.
    const at30 = step(at29, true);
    const crest = point(1, 13, 30);
    expect(at30.f).toBe(30);
    expect(at30.k).toBe(13);
    expect(at30.loaded).toBe(false);
    expect(Math.hypot(crest.x - 600, crest.y - 240)).toBeCloseTo(24.384719, 6);
    expect(inside(crest, { x: 600, y: 240 }, 24)).toBe(false);

    // The counters hold all the way to the settlement tick.
    let at59 = at30;
    for (let i = 0; i < 29; i += 1) {
      at59 = step(at59, false);
    }
    expect(at59.f).toBe(59);
    expect(at59.score).toBe(150);
    expect(at59.seals).toBe(3);

    // F=60 settles EMPTY on the same leg: one seal spent, chain cleared.
    const empty = step(at59, true);
    expect(empty.phase).toBe('orbit');
    expect(empty.receipt).toBe('EMPTY');
    expect(empty.leg).toBe(1);
    expect(empty.score).toBe(150);
    expect(empty.seals).toBe(2);
    expect(empty.chain).toBe(0);
    expect(empty.age).toBe(0);
    expect(empty.misses).toBe(1);

    // Return AB (leg 4) wound to age 80: k freezes at 5, the saddle is
    // caught at thirty, but the chute rim is missed by a mile.
    const returnWound = Object.freeze({
      phase: 'orbit', leg: 4, age: 80, k: 0, f: 0, loaded: false,
      seals: 3, score: 0, chain: 0, longest: 0, misses: 0, receipt: '',
    });
    const caught = step(returnWound, true);
    expect(caught.k).toBe(5);
    let sampled = caught;
    for (let i = 0; i < 30; i += 1) {
      sampled = step(sampled, false);
    }
    expect(sampled.f).toBe(30);
    expect(sampled.loaded).toBe(true);
    const saddle = point(4, 5, 30);
    expect(Math.hypot(saddle.x - 360, saddle.y - 40)).toBeCloseTo(17.262934, 6);

    // F=60 lands outside the chute: WIDE, not EMPTY, and f=60 never shows
    // up as a running frame.
    let settled = sampled;
    for (let i = 0; i < 30; i += 1) {
      settled = step(settled, false);
    }
    const rim = point(4, 5, 60);
    expect(Math.hypot(rim.x - 520, rim.y - 100)).toBeCloseTo(33.755677, 6);
    expect(settled.phase).toBe('orbit');
    expect(settled.receipt).toBe('WIDE');
    expect(settled.leg).toBe(4);
    expect(settled.score).toBe(0);
    expect(settled.seals).toBe(2);
    expect(settled.chain).toBe(0);
    expect(settled.age).toBe(0);

    // One tick earlier on the same arm the parcel sticks: PAID 100, leg 5.
    const early = Object.freeze({ ...returnWound, age: 79 });
    const earlyFlight = step(early, true);
    expect(earlyFlight.k).toBe(4);
    let paid = earlyFlight;
    for (let i = 0; i < 60; i += 1) {
      paid = step(paid, false);
    }
    expect(paid.phase).toBe('orbit');
    expect(paid.receipt).toBe('PAID 100');
    expect(paid.score).toBe(100);
    expect(paid.chain).toBe(1);
    expect(paid.longest).toBe(1);
    expect(paid.leg).toBe(5);
    expect(paid.age).toBe(0);
  });
});

describe('apogee recovery and terminal accounting', () => {
  it('keeps paid mail through lost seals and resets only on retry', () => {
    // A synthetic mid-shift ledger on leg 0: score 375 with chain 2 cannot
    // be reached on the first leg, and the accounting must hold anyway.
    const seeded = Object.freeze({
      phase: 'orbit', leg: 0, age: 0, k: 0, f: 0, loaded: false,
      seals: 3, score: 375, chain: 2, longest: 2, misses: 0, receipt: '',
    });
    expect(seeded.phase).toBe('orbit');
    expect(seeded.leg).toBe(0);
    expect(seeded.score).toBe(375);
    expect(seeded.chain).toBe(2);
    expect(seeded.longest).toBe(2);
    expect(seeded.seals).toBe(3);

    // Ninety-nine waits wind the arm to k = 9; the release reaches the chute
    // rim, but the saddle was missed, so the transfer settles EMPTY.
    const lost = transfer(seeded, 99);
    expect(lost.phase).toBe('orbit');
    expect(lost.receipt).toBe('EMPTY');
    expect(lost.leg).toBe(0);
    expect(lost.score).toBe(375);
    expect(lost.chain).toBe(0);
    expect(lost.longest).toBe(2);
    expect(lost.seals).toBe(2);
    expect(lost.misses).toBe(1);
    expect(lost.age).toBe(0);

    // The frozen error was 9: the saddle is out of reach at thirty while the
    // chute rim is still inside the ring at sixty.
    const saddle = point(0, 9, 30);
    expect(Math.hypot(saddle.x - 360, saddle.y - 160)).toBeCloseTo(25.879611, 6);
    expect(inside(saddle, { x: 360, y: 160 }, 24)).toBe(false);
    const rim = point(0, 9, 60);
    expect(Math.hypot(rim.x - 520, rim.y - 100)).toBeCloseTo(50.604596, 6);
    expect(inside(rim, { x: 520, y: 100 }, 56)).toBe(true);

    // Two full 720-tick winds: the first spends the third seal and rewinds
    // to orbit, the second spends the last seal and ends the shift.
    const firstLate = wait(lost, 720);
    expect(firstLate.phase).toBe('orbit');
    expect(firstLate.receipt).toBe('LATE');
    expect(firstLate.seals).toBe(1);
    expect(firstLate.misses).toBe(2);
    expect(firstLate.score).toBe(375);

    const shiftOver = wait(firstLate, 720);
    expect(shiftOver.phase).toBe('results');
    expect(shiftOver.receipt).toBe('LATE');
    expect(shiftOver.seals).toBe(0);
    expect(shiftOver.misses).toBe(3);
    expect(shiftOver.score).toBe(375);
    expect(shiftOver.leg).toBe(0);

    // Without a press nothing moves: no automatic fourth attempt.
    const held = wait(shiftOver, 5);
    expect(held).toEqual(shiftOver);
    expect(held.phase).toBe('results');
    expect(held.seals).toBe(0);
    expect(held.receipt).toBe('LATE');

    // Only a press resets, and it resets to a brand-new shift.
    const retry = step(shiftOver, true);
    expect(retry.phase).toBe('orbit');
    expect(retry.age).toBe(0);
    expect(retry.leg).toBe(0);
    expect(retry.seals).toBe(3);
    expect(retry.score).toBe(0);
    expect(retry.longest).toBe(0);
    expect(retry.receipt).toBe('');
    expect(retry.chain).toBe(0);
    expect(retry.misses).toBe(0);

    // A separate ledger: the Express lap's last leg, six deliveries deep.
    const express = Object.freeze({
      phase: 'orbit', leg: 11, age: 0, k: 0, f: 0, loaded: false,
      seals: 3, score: 1800, chain: 6, longest: 6, misses: 0, receipt: '',
    });

    // The precision tip reads the wrapped error: 59 ticks on a 240-tick lap
    // freezes k at -1, inside the one-tick precision band.
    expect(offset(59, 240)).toBe(-1);
    const twelfth = transfer(express, 59);
    expect(twelfth.phase).toBe('results');
    expect(twelfth.leg).toBe(12);
    expect(twelfth.score).toBe(2050);
    expect(twelfth.chain).toBe(7);
    expect(twelfth.longest).toBe(7);
    expect(twelfth.receipt).toBe('PAID 250');

    // Leg 12 has no route row: a false step must not fetch it, and it must
    // keep the terminal ledger exactly as the twelfth delivery left it.
    const heldExpress = wait(twelfth, 3);
    expect(heldExpress).toEqual(twelfth);
    expect(heldExpress.leg).toBe(12);
    expect(heldExpress.receipt).toBe('PAID 250');

    // A separate West Loop ledger: BC at age zero with one banked delivery.
    const west = Object.freeze({
      phase: 'orbit', leg: 1, age: 0, k: 0, f: 0, loaded: false,
      seals: 3, score: 150, chain: 1, longest: 1, misses: 0, receipt: '',
    });
    const woundWest = wait(west, 462);
    expect(woundWest.phase).toBe('orbit');
    expect(woundWest.age).toBe(462);

    // The second pass wraps the raw error 372 back to 12, outside the
    // precision band, so the bonus reads the incoming chain of one.
    const launchWest = step(woundWest, true);
    expect(launchWest.phase).toBe('flight');
    expect(launchWest.k).toBe(12);

    let settledWest = launchWest;
    for (let i = 0; i < 60; i += 1) {
      settledWest = step(settledWest, false);
    }
    expect(settledWest.phase).toBe('orbit');
    expect(settledWest.leg).toBe(2);
    expect(settledWest.score).toBe(275);
    expect(settledWest.chain).toBe(2);
    expect(settledWest.longest).toBe(2);
    expect(settledWest.receipt).toBe('PAID 125');
    expect(settledWest.seals).toBe(3);
    expect(settledWest.age).toBe(0);
  });
});

describe('apogee exhaustive sweep and deterministic replay', () => {
  it('exhausts 3600 releases and replays a perfect 1632 tick shift', () => {
    // The sweep: every one of the twelve legs, seeded at every orbit age
    // of its lap, one release per seed. 4*(360+300+240) releases in all.
    const totals = { PAID: 0, WIDE: 0, EMPTY: 0 };
    const lapSuccess = [0, 0, 0];
    let releases = 0;
    for (let leg = 0; leg < 12; leg += 1) {
      const lapIndex = Math.floor(leg / 4);
      const lap = SWEEP_LAPS[lapIndex];
      const rows = sweepLeg(leg);
      expect(rows).toHaveLength(lap.P);
      releases += rows.length;

      // The independent wrap spans the full signed range, and the half
      // turn lands on -P/2 rather than +P/2.
      const ks = rows.map((row) => row.k);
      expect(Math.min(...ks)).toBe(-lap.P / 2);
      expect(Math.max(...ks)).toBe(lap.P / 2 - 1);

      for (const row of rows) {
        const longLeg = leg % 4 === 0 || leg % 4 === 2;
        const limit = longLeg ? lap.longLimit : lap.shortLimit;
        const abs = Math.abs(row.k);
        let kind;
        if (abs <= limit) {
          kind = 'PAID';
          lapSuccess[lapIndex] += 1;
        } else if (longLeg && lap.wideOnLong !== null && abs === lap.wideOnLong) {
          kind = 'WIDE';
        } else {
          kind = 'EMPTY';
        }
        totals[kind] += 1;

        const { settled } = row;
        if (kind === 'PAID') {
          // Fresh counters on every seed: the award is the flat fare plus
          // the tip only inside the one-tick precision band.
          expect(settled.receipt).toBe(Math.abs(row.k) <= 1 ? 'PAID 150' : 'PAID 100');
          expect(settled.seals).toBe(3);
          expect(settled.misses).toBe(0);
          expect(settled.chain).toBe(1);
          expect(settled.leg).toBe(leg + 1);
          expect(settled.phase).toBe(leg === 11 ? 'results' : 'orbit');
        } else {
          expect(settled.receipt).toBe(kind);
          expect(settled.seals).toBe(2);
          expect(settled.misses).toBe(1);
          expect(settled.chain).toBe(0);
          expect(settled.leg).toBe(leg);
          expect(settled.phase).toBe('orbit');
        }
      }
    }
    expect(releases).toBe(3600);
    expect(totals).toEqual({ PAID: 160, WIDE: 8, EMPTY: 3432 });
    expect(lapSuccess).toEqual([84, 48, 28]);

    // West AB wound to age 82: the raw error is 82 - 90 = -8, one tick
    // inside the long-leg limit of 8.
    const wound = wait(step(initial(), true), 82);
    expect(wound.phase).toBe('orbit');
    expect(wound.age).toBe(82);
    const launched = step(wound, true);
    expect(launched.phase).toBe('flight');
    expect(launched.k).toBe(-8);
    expect(launched.f).toBe(0);

    // The gate distances are the independent chord
    // 2*sqrt(40^2 + (L*u)^2)*sin(pi*|k|/P): the world bow cancels, so the
    // displacement from the dead-centre flight equals the distance to the
    // gate centre. Leg 0: L = 320, parcel (360, 160), chute (520, 100).
    const chord = (u) =>
      2 * Math.sqrt(40 * 40 + (320 * u) ** 2) * Math.sin((Math.PI * 8) / 360);
    const crest = point(0, -8, 30);
    const centre30 = point(0, 0, 30);
    expect(Math.hypot(crest.x - 360, crest.y - 160)).toBeCloseTo(23.009065, 6);
    expect(Math.hypot(crest.x - centre30.x, crest.y - centre30.y)).toBeCloseTo(chord(0.5), 6);
    const rim = point(0, -8, 60);
    const centre60 = point(0, 0, 60);
    expect(Math.hypot(rim.x - 520, rim.y - 100)).toBeCloseTo(44.991574, 6);
    expect(Math.hypot(rim.x - centre60.x, rim.y - centre60.y)).toBeCloseTo(chord(1), 6);

    // Wind to f=29 and press: the edge is discarded mid-flight and f still
    // advances exactly once, so the sample at thirty reads the saddle.
    let at29 = launched;
    for (let i = 0; i < 29; i += 1) {
      at29 = step(at29, false);
    }
    expect(at29.f).toBe(29);
    expect(at29.loaded).toBe(false);
    const at30 = step(at29, true);
    expect(at30.f).toBe(30);
    expect(at30.k).toBe(-8);
    expect(at30.loaded).toBe(true);

    // The rim check at sixty pays the flat fare: the error of eight is
    // outside the precision band and the chain was zero.
    let settled = at30;
    for (let i = 0; i < 30; i += 1) {
      settled = step(settled, false);
    }
    expect(settled.phase).toBe('orbit');
    expect(settled.receipt).toBe('PAID 100');
    expect(settled.score).toBe(100);
    expect(settled.chain).toBe(1);
    expect(settled.longest).toBe(1);
    expect(settled.leg).toBe(1);
    expect(settled.seals).toBe(3);
    expect(settled.age).toBe(0);

    // No buffered launch: the discarded press queued nothing, so the very
    // next orbit tick is a plain wind-up step and the receipt stays up.
    const nextTick = step(settled, false);
    expect(nextTick.phase).toBe('orbit');
    expect(nextTick.age).toBe(1);
    expect(nextTick.receipt).toBe('PAID 100');

    // The perfect shift: four transfers per lap wound to the tangent of
    // the lap (waits 90, 75, 60), each release followed by sixty settling
    // steps. Every launch freezes k at zero, so every transfer banks the
    // fare plus the full precision tip.
    const lapWaits = [90, 75, 60];
    const program = [];
    for (let lap = 0; lap < 3; lap += 1) {
      for (let t = 0; t < 4; t += 1) {
        for (let i = 0; i < lapWaits[lap]; i += 1) {
          program.push({ press: false, mark: false });
        }
        program.push({ press: true, mark: false });
        for (let i = 0; i < 60; i += 1) {
          // The checkpoint lands on the settlement tick: the sixtieth
          // settling step is the one that drives f to 60.
          program.push({ press: false, mark: i === 59 });
        }
      }
    }
    const run = replay(program);
    expect(run.ticks).toBe(1632);
    expect(run.checkpoints).toHaveLength(12);

    // Per transfer: wait + one release step + sixty settling steps.
    expect(run.checkpoints.map((cp) => cp.ticks)).toEqual([
      151, 302, 453, 604, 740, 876, 1012, 1148, 1269, 1390, 1511, 1632,
    ]);
    // Lap cumulative totals excluding the start press.
    expect([run.checkpoints[3].ticks, run.checkpoints[7].ticks, run.checkpoints[11].ticks])
      .toEqual([604, 1148, 1632]);
    expect([run.checkpoints[3].state.score, run.checkpoints[7].state.score, run.checkpoints[11].state.score])
      .toEqual([750, 1750, 2750]);

    // Every transfer pays 100 + 25*min(previous chain, 4) + 50.
    expect(run.checkpoints.map((cp) => cp.state.score)).toEqual([
      150, 325, 525, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750,
    ]);
    for (const cp of run.checkpoints) {
      expect(cp.state.receipt.startsWith('PAID ')).toBe(true);
      expect(cp.state.misses).toBe(0);
      expect(cp.state.seals).toBe(3);
    }
    expect(run.checkpoints.map((cp) => cp.state.chain)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(run.checkpoints.map((cp) => cp.state.longest)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(run.checkpoints.map((cp) => cp.state.phase)).toEqual([
      'orbit', 'orbit', 'orbit', 'orbit',
      'orbit', 'orbit', 'orbit', 'orbit',
      'orbit', 'orbit', 'orbit', 'results',
    ]);

    // The twelfth delivery wins immediately on leg 12.
    expect(run.state.phase).toBe('results');
    expect(run.state.leg).toBe(12);
    expect(run.state.score).toBe(2750);
    expect(run.state.chain).toBe(12);
    expect(run.state.longest).toBe(12);
    expect(run.state.misses).toBe(0);
    expect(run.state.seals).toBe(3);
    expect(run.state.receipt).toBe('PAID 250');
  });
});