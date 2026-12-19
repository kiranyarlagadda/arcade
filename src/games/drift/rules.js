/**
 * Dusk Drift pure rules.
 *
 * Slice A keeps this module free of browser APIs and motion.
 * DRIFT-01 defines only the starting run state and the angle
 * wrapping every later transition relies on.
 */

import { GATES } from './course.js';

/**
 * @typedef {object} Input
 * @property {boolean} left Steer left.
 * @property {boolean} right Steer right.
 * @property {boolean} slide Hold the slide.
 * @property {boolean} recover Request recovery back onto the course.
 */

/**
 * @typedef {object} Run
 * @property {number} ticks Elapsed running ticks.
 * @property {number} x Position, metres east.
 * @property {number} y Position, metres south.
 * @property {number} h Heading in signed degrees.
 * @property {number} a Travel angle in signed degrees.
 * @property {number} v Speed in cm per tick.
 * @property {number} next Zero-based index of the gate to pass next.
 * @property {number[]} splits Running tick of each passed gate.
 * @property {number} recoveries Recovery count so far.
 * @property {string} outcome 'live' while the run is racing.
 */

/**
 * A fresh run at the start line: at (0, 0), facing east, at rest.
 * Every call returns isolated state, including a fresh splits array.
 *
 * @returns {Run} The starting run state.
 */
export function newRun() {
  return {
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
}

/**
 * Wrap degrees into [-180, 180) by positive modulo, so negative
 * inputs do not break on the JS remainder alone.
 *
 * @param {number} degrees Any angle in degrees.
 * @returns {number} The equivalent angle in [-180, 180).
 */
export function wrap(degrees) {
  return ((degrees + 180) % 360 + 360) % 360 - 180;
}

/**
 * Advance a run by exactly one sixtieth of a second.
 *
 * Steering swings the nose first, the travel angle lags toward the new
 * nose, speed climbs or bleeds by one centimetre per tick, and the
 * updated travel angle carries the car. Recovery belongs to the caller:
 * this integrator never reads the clock, checks gates or rounds, and
 * always returns a fresh object.
 *
 * @param {Run} run The state before the tick.
 * @param {Input} input The four controls held for this tick.
 * @returns {{ x: number, y: number, h: number, a: number, v: number }} The state after the tick.
 */
export function integrate(run, input) {
  const steer = Number(input.right) - Number(input.left);
  const h = wrap(run.h + steer * (input.slide ? 4 : 2));
  const a = wrap(run.a + wrap(h - run.a) / (input.slide ? 10 : 3));
  const v = Math.min(Math.max(run.v + (input.slide ? -1 : 1), 0), 50);
  const radians = (a * Math.PI) / 180;
  return {
    x: run.x + (v / 100) * Math.cos(radians),
    y: run.y + (v / 100) * Math.sin(radians),
    h,
    a,
    v,
  };
}

/**
 * Test whether one tick's sweep crosses one signed gate plane.
 *
 * The plane runs through the gate centre along the exact cardinal
 * normal n the gate demands. Only the car centre counts: poles have
 * zero radius and the half-width edge is inclusive. Sweeps that begin
 * on or past the plane, end before it, or run parallel along it are
 * rejected before any division.
 *
 * @param {{ x: number, y: number }} old The car centre before the tick.
 * @param {{ x: number, y: number }} end The car centre after the tick.
 * @param {import('./course.js').Gate} gate The single gate to examine.
 * @param {number} halfWidth Gate half-width in metres, poles included.
 * @returns {boolean} True when the sweep crosses the plane inside the width.
 */
export function crosses(old, end, gate, halfWidth) {
  const ux = old.x - gate.x;
  const uy = old.y - gate.y;
  const wx = end.x - gate.x;
  const wy = end.y - gate.y;
  const p = ux * gate.nx + uy * gate.ny;
  const q = wx * gate.nx + wy * gate.ny;
  if (!(p < 0 && q >= 0)) return false;
  const t = -p / (q - p);
  const hx = ux + t * (wx - ux);
  const hy = uy + t * (wy - uy);
  return Math.abs(-gate.ny * hx + gate.nx * hy) <= halfWidth;
}

/**
 * Point missed-approach guidance at one gate.
 *
 * While the car sits before the plane the target is the centre itself;
 * once past it the target steps twelve metres back along the normal so
 * the arrow points at the approach side. Guidance never changes
 * eligibility: crosses decides that alone.
 *
 * @param {{ x: number, y: number }} position The car centre.
 * @param {import('./course.js').Gate} gate The single gate to guide toward.
 * @returns {{ x: number, y: number }} The guidance target.
 */
export function targetPoint(position, gate) {
  const distance = (position.x - gate.x) * gate.nx + (position.y - gate.y) * gate.ny;
  if (distance < 0) return { x: gate.x, y: gate.y };
  return { x: gate.x - 12 * gate.nx, y: gate.y - 12 * gate.ny };
}

/**
 * Resolve the outcome once a transition lands: sweeping the eighth gate
 * always beats the clock, and anything still live at tick 7200 times out.
 *
 * @param {number} next The owed gate index after the transition.
 * @param {number} ticks The tick count after the transition.
 * @returns {'live'|'finish'|'timeout'} The outcome for the new state.
 */
function resolve(next, ticks) {
  if (next === GATES.length) return 'finish';
  if (ticks === 7200) return 'timeout';
  return 'live';
}

/**
 * Advance an ordered race by exactly one tick.
 *
 * A terminal run comes back untouched, identity and all. Recovery skips
 * integration and gate sweeps entirely: the car is replanted on the last
 * passed centre — the start line before gate one — loses every point of
 * speed, pays exactly one recovery, and faces the gate it still owes.
 * Otherwise the integrator runs and only the owed gate is examined; a
 * clean sweep appends the new tick to a fresh splits array and advances
 * once. Nothing else penalises the run: a miss merely costs the driving
 * time it took, and recovery costs its own tick and acceleration.
 *
 * @param {Run} run The state before the tick.
 * @param {Input} input The four controls held for this tick.
 * @param {import('./course.js').Course} course The course being raced.
 * @returns {Run} The state after the tick, or the same object once terminal.
 */
export function step(run, input, course) {
  if (run.outcome !== 'live') return run;
  const ticks = run.ticks + 1;

  if (input.recover) {
    const home = run.next === 0 ? { x: 0, y: 0 } : GATES[run.next - 1];
    const target = GATES[run.next];
    const h = wrap((Math.atan2(target.y - home.y, target.x - home.x) * 180) / Math.PI);
    return {
      ...run,
      ticks,
      x: home.x,
      y: home.y,
      h,
      a: h,
      v: 0,
      recoveries: run.recoveries + 1,
      outcome: resolve(run.next, ticks),
    };
  }

  const moved = integrate(run, input);
  const crossed = crosses(run, moved, GATES[run.next], course.halfWidth);
  const next = crossed ? run.next + 1 : run.next;
  return {
    ...run,
    ticks,
    x: moved.x,
    y: moved.y,
    h: moved.h,
    a: moved.a,
    v: moved.v,
    splits: crossed ? [...run.splits, ticks] : run.splits,
    next,
    outcome: resolve(next, ticks),
  };
}