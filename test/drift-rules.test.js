// @vitest-environment node
import { expect, it } from 'vitest';
import { COURSES, GATES } from '../src/games/drift/course.js';
import { crosses, integrate, newRun, step, targetPoint, wrap } from '../src/games/drift/rules.js';

it('creates isolated starts and eight signed salt gates', () => {
  // Each row is [x, y, nx, ny, cue]; normals must have exact zeros.
  const rows = [
    [60, 0, 1, 0, 'Straight'],
    [150, 0, 1, 0, 'Right'],
    [185, 100, 0, 1, 'Right'],
    [120, 175, -1, 0, 'Straight'],
    [0, 175, -1, 0, 'Right'],
    [-50, 80, 0, -1, 'Left'],
    [-120, 20, -1, 0, 'Straight'],
    [-240, 20, -1, 0, 'Finish'],
  ];

  expect(GATES).toHaveLength(8);
  for (let i = 0; i < rows.length; i += 1) {
    const [x, y, nx, ny, cue] = rows[i];
    expect(GATES[i].x).toBe(x);
    expect(GATES[i].y).toBe(y);
    expect(GATES[i].nx).toBe(nx);
    expect(GATES[i].ny).toBe(ny);
    expect(GATES[i].cue).toBe(cue);
  }
  expect(Object.isFrozen(GATES)).toBe(true);
  for (let i = 0; i < GATES.length; i += 1) {
    expect(Object.isFrozen(GATES[i])).toBe(true);
  }

  expect(COURSES.wide).toEqual({ halfWidth: 14, gold: 1800, silver: 2160 });
  expect(COURSES.needle).toEqual({ halfWidth: 5, gold: 1650, silver: 1860 });
  expect(Object.isFrozen(COURSES)).toBe(true);

  // Fresh import: two calls give isolated runs with the exact start state.
  const first = newRun();
  const second = newRun();
  const start = {
    ticks: 0,
    x: 0,
    y: 0,
    h: 0,
    a: 0,
    v: 0,
    next: 0,
    splits: [],
    recoveries: 0,
    outcome: 'live',
  };
  expect(first).toEqual(start);
  expect(second).toEqual(start);

  // Push 145 onto the first splits; the second stays empty.
  first.splits.push(145);
  expect(first.splits).toEqual([145]);
  expect(second.splits).toEqual([]);
  expect(first.splits).not.toBe(second.splits);

  // JS remainder alone breaks negative inputs; positive modulo wins.
  const degrees = [-541, -180, 180, 540];
  const expected = [179, -180, -180, -180];
  for (let i = 0; i < degrees.length; i += 1) {
    expect(wrap(degrees[i])).toBe(expected[i]);
  }
});

it('rotates the nose before traction and crosses the angle seam', () => {
  // Trace one: origin facing east at v=50. Right and slide together swing
  // the nose first; travel lags behind and the car only creeps forward.
  const seed = Object.freeze({ ...newRun(), v: 50 });
  const slideRight = Object.freeze({ left: false, right: true, slide: true, recover: false });
  const first = integrate(seed, slideRight);
  expect(first.h).toBe(4);
  expect(first.a).toBeCloseTo(0.4, 8);
  expect(first.v).toBe(49);
  expect(first.x).toBeCloseTo(0.489988059, 8);
  expect(first.y).toBeCloseTo(0.003420818, 8);
  expect(Object.keys(first).sort()).toEqual(['a', 'h', 'v', 'x', 'y']);
  expect(first).not.toBe(seed);

  // Slide released, right still held: the nose keeps turning, travel
  // catches up and speed climbs back to the cap.
  const rightOnly = Object.freeze({ left: false, right: true, slide: false, recover: false });
  const second = integrate(first, rightOnly);
  expect(second.h).toBe(6);
  expect(second.a).toBeCloseTo(2.266666667, 8);
  expect(second.v).toBe(50);

  // Trace two: the seam. At h = a = 179 at rest both directions cancel the
  // steer, then right alone pushes the nose past 180 into negative degrees.
  const seam = Object.freeze({ ...newRun(), h: 179, a: 179 });
  const bothWays = Object.freeze({ left: true, right: true, slide: true, recover: false });
  const pivot = integrate(seam, bothWays);
  expect(pivot.h).toBe(179);
  expect(pivot.a).toBe(179);
  expect(pivot.v).toBe(0);

  const release = Object.freeze({ left: false, right: true, slide: false, recover: false });
  const crossed = integrate(pivot, release);
  expect(crossed.h).toBe(-179);
  expect(crossed.a).toBeCloseTo(179.666666667, 8);
  expect(crossed.v).toBe(1);

  // At rest, right and slide alone still swing the nose four degrees and
  // displace nothing.
  const still = Object.freeze(newRun());
  const pivotInput = Object.freeze({ left: false, right: true, slide: true, recover: false });
  const swing = integrate(still, pivotInput);
  expect(swing.h).toBe(4);
  expect(swing.a).toBeCloseTo(0.4, 8);
  expect(swing.v).toBe(0);
  expect(swing.x).toBe(0);
  expect(swing.y).toBe(0);

  // Frozen inputs and runs are never written to; every tick is fresh state.
  expect(slideRight).toEqual({ left: false, right: true, slide: true, recover: false });
  expect(rightOnly).toEqual({ left: false, right: true, slide: false, recover: false });
  expect(bothWays).toEqual({ left: true, right: true, slide: true, recover: false });
  expect(release).toEqual({ left: false, right: true, slide: false, recover: false });
  expect(pivotInput).toEqual({ left: false, right: true, slide: true, recover: false });
  expect(seed).toEqual({ ...newRun(), v: 50 });
  expect(seam).toEqual({ ...newRun(), h: 179, a: 179 });
});

it('sweeps signed gate planes and guides missed approaches', () => {
  // Needle course: five-metre half-width, poles at ±5 with zero radius.
  const needle = 5;
  const gate1 = GATES[0];
  const gate6 = GATES[5];

  // Gate 1's plane is x = 60. The sweep crosses halfway at +5, exactly on
  // the inclusive edge, although both endpoints sit outside the gate.
  expect(crosses({ x: 59.8, y: 4.9 }, { x: 60.2, y: 5.1 }, gate1, needle)).toBe(true);

  // Nudging both endpoints 0.01 m further out pushes the hit past the edge.
  expect(crosses({ x: 59.8, y: 4.91 }, { x: 60.2, y: 5.11 }, gate1, needle)).toBe(false);

  // Reversed travel is rejected by the signed plane, not by the width.
  expect(crosses({ x: 60.2, y: 5.1 }, { x: 59.8, y: 4.9 }, gate1, needle)).toBe(false);

  // Ending exactly on the plane at the centre still passes.
  expect(crosses({ x: 59.5, y: 0 }, { x: 60, y: 0 }, gate1, needle)).toBe(true);

  // Continuing outward from the plane is rejected before any division.
  expect(crosses({ x: 60, y: 0 }, { x: 60.5, y: 0 }, gate1, needle)).toBe(false);

  // Northbound gate 6 crosses at the opposite pole, five metres west.
  expect(crosses({ x: -55, y: 80.25 }, { x: -55, y: 79.75 }, gate6, needle)).toBe(true);

  // A sweep lying on the plane is rejected before dividing by q - p.
  expect(crosses({ x: 60, y: -10 }, { x: 60, y: 10 }, gate1, needle)).toBe(false);

  // Guidance only points: past the plane aim twelve metres back along the
  // normal, before it aim at the centre. Eligibility never changes.
  expect(targetPoint({ x: -44, y: 79 }, gate6)).toEqual({ x: -50, y: 92 });
  expect(targetPoint({ x: -44, y: 81 }, gate6)).toEqual({ x: -50, y: 80 });
});

it('charges recovery once and awards the last legal finish', () => {
  const wide = COURSES.wide;
  const neutral = Object.freeze({ left: false, right: false, slide: false, recover: false });

  // From the spawn line, neutral throttle climbs to the cap over fifty
  // ticks, keeps rolling for ninety-four more, and sweeps gate one on
  // tick 145.
  let run = newRun();
  for (let i = 0; i < 50; i += 1) run = step(run, neutral, wide);
  expect(run.ticks).toBe(50);
  expect(run.x).toBeCloseTo(12.75, 8);
  expect(run.splits).toEqual([]);

  for (let i = 0; i < 94; i += 1) run = step(run, neutral, wide);
  expect(run.ticks).toBe(144);
  expect(run.x).toBeCloseTo(59.75, 8);
  expect(run.splits).toEqual([]);

  run = step(run, neutral, wide);
  expect(run.ticks).toBe(145);
  expect(run.x).toBeCloseTo(60.25, 8);
  expect(run.splits).toEqual([145]);
  expect(run.next).toBe(1);

  // Parked past gate two yet still owing gate one: the sweep crosses
  // gate two's position, but only the owed gate is examined, so the run
  // stays at zero passes.
  const pastGateTwo = Object.freeze({ ...newRun(), x: 149.75, v: 50 });
  const beyond = step(pastGateTwo, neutral, wide);
  expect(beyond.ticks).toBe(1);
  expect(beyond.x).toBeCloseTo(150.25, 8);
  expect(beyond.splits).toEqual([]);
  expect(beyond.next).toBe(0);

  // Recovery ignores the held steer entirely: the car returns to the
  // spawn line facing gate one, at rest, one recovery poorer.
  const steering = Object.freeze({ left: false, right: true, slide: false, recover: true });
  const rescued = step(beyond, steering, wide);
  expect(rescued.ticks).toBe(2);
  expect(rescued.x).toBe(0);
  expect(rescued.y).toBe(0);
  expect(rescued.h).toBe(0);
  expect(rescued.a).toBe(0);
  expect(rescued.v).toBe(0);
  expect(rescued.recoveries).toBe(1);
  expect(rescued.splits).toEqual([]);
  expect(rescued.next).toBe(0);
  expect(rescued.outcome).toBe('live');

  // Mid-race recovery replants on the last passed centre and aims at the
  // gate still owed; the very next neutral tick climbs back to v = 1.
  const midRace = Object.freeze({ ...newRun(), ticks: 400, x: 190, y: 120, next: 2, splits: [145, 325] });
  const sliding = Object.freeze({ left: false, right: false, slide: true, recover: true });
  const replanted = step(midRace, sliding, wide);
  expect(replanted.ticks).toBe(401);
  expect(replanted.x).toBe(150);
  expect(replanted.y).toBe(0);
  expect(replanted.h).toBeCloseTo(70.709953781, 8);
  expect(replanted.a).toBeCloseTo(70.709953781, 8);
  expect(replanted.v).toBe(0);
  expect(replanted.recoveries).toBe(1);
  expect(replanted.splits).toEqual([145, 325]);
  expect(replanted.next).toBe(2);
  expect(replanted.outcome).toBe('live');

  const crawl = step(replanted, neutral, wide);
  expect(crawl.ticks).toBe(402);
  expect(crawl.v).toBe(1);

  // Seven splits deep at tick 7199, one gate from the line: neutral
  // throttle sweeps gate eight exactly as the clock expires, and the
  // last legal finish beats the timeout.
  const seven = [145, 325, 545, 748, 991, 1211, 1396];
  const atTheLine = Object.freeze({ ...newRun(), ticks: 7199, x: -239.5, y: 20, h: -180, a: -180, v: 50, next: 7, splits: seven });
  const seedSplits = atTheLine.splits;
  const finished = step(atTheLine, neutral, wide);
  expect(finished.ticks).toBe(7200);
  expect(finished.x).toBeCloseTo(-240, 8);
  expect(finished.y).toBeCloseTo(20, 8);
  expect(finished.next).toBe(8);
  expect(finished.splits).toEqual([...seven, 7200]);
  expect(finished.outcome).toBe('finish');
  expect(finished.splits).not.toBe(seedSplits);
  expect(seedSplits).toHaveLength(7);

  // The same approach one pole-width wide of the line misses, so the
  // clock alone resolves the run.
  const wideMiss = Object.freeze({ ...atTheLine, y: 35 });
  const timedOut = step(wideMiss, neutral, wide);
  expect(timedOut.ticks).toBe(7200);
  expect(timedOut.x).toBeCloseTo(-240, 8);
  expect(timedOut.y).toBe(35);
  expect(timedOut.next).toBe(7);
  expect(timedOut.splits).toEqual(seven);
  expect(timedOut.outcome).toBe('timeout');

  // Recovering on the final tick replants on gate seven and still runs
  // out of clock: next stays seven, so timeout, not finish.
  const recoverOnly = Object.freeze({ left: false, right: false, slide: false, recover: true });
  const recoveredAtLine = step(atTheLine, recoverOnly, wide);
  expect(recoveredAtLine.ticks).toBe(7200);
  expect(recoveredAtLine.x).toBe(-120);
  expect(recoveredAtLine.y).toBe(20);
  expect(recoveredAtLine.h).toBe(-180);
  expect(recoveredAtLine.a).toBe(-180);
  expect(recoveredAtLine.v).toBe(0);
  expect(recoveredAtLine.recoveries).toBe(1);
  expect(recoveredAtLine.next).toBe(7);
  expect(recoveredAtLine.splits).toEqual(seven);
  expect(recoveredAtLine.outcome).toBe('timeout');

  // Terminal runs are frozen in place: any input returns the identical
  // object, never a copy.
  expect(step(finished, neutral, wide)).toBe(finished);
  const allHands = Object.freeze({ left: true, right: true, slide: true, recover: true });
  expect(step(finished, allHands, wide)).toBe(finished);
  expect(step(timedOut, neutral, wide)).toBe(timedOut);
});