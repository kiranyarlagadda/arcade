/**
 * Dusk Drift pure rules.
 *
 * Slice A keeps this module free of browser APIs and motion.
 * DRIFT-01 defines only the starting run state and the angle
 * wrapping every later transition relies on.
 */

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