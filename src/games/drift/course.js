/**
 * Dusk Drift course data.
 *
 * World metres, +x east, +y south. Each survey row is baked from
 * [x, y, nx, ny, cue] into named fields: the gate centre, the exact
 * cardinal normal n the car must travel in to cross, and the cue
 * describing the exit after the gate is passed. Normals carry exact
 * zeros. Course data is shared and immutable.
 */

/**
 * @typedef {object} Gate
 * @property {number} x Gate centre, metres east.
 * @property {number} y Gate centre, metres south.
 * @property {number} nx Travel-direction normal, east component; exact 0 or ±1.
 * @property {number} ny Travel-direction normal, south component; exact 0 or ±1.
 * @property {'Straight'|'Right'|'Left'|'Finish'} cue Cue shown after the gate is passed.
 */

/** @type {readonly Gate[]} The eight survey gates, in order. */
export const GATES = Object.freeze([
  Object.freeze({ x: 60, y: 0, nx: 1, ny: 0, cue: 'Straight' }),
  Object.freeze({ x: 150, y: 0, nx: 1, ny: 0, cue: 'Right' }),
  Object.freeze({ x: 185, y: 100, nx: 0, ny: 1, cue: 'Right' }),
  Object.freeze({ x: 120, y: 175, nx: -1, ny: 0, cue: 'Straight' }),
  Object.freeze({ x: 0, y: 175, nx: -1, ny: 0, cue: 'Right' }),
  Object.freeze({ x: -50, y: 80, nx: 0, ny: -1, cue: 'Left' }),
  Object.freeze({ x: -120, y: 20, nx: -1, ny: 0, cue: 'Straight' }),
  Object.freeze({ x: -240, y: 20, nx: -1, ny: 0, cue: 'Finish' }),
]);

/**
 * @typedef {object} Course
 * @property {number} halfWidth Gate half-width in metres.
 * @property {number} gold Gold limit in running ticks.
 * @property {number} silver Silver limit in running ticks.
 */

/** @type {Readonly<Record<string, Course>>} Named courses. */
export const COURSES = Object.freeze({
  wide: Object.freeze({ halfWidth: 14, gold: 1800, silver: 2160 }),
  needle: Object.freeze({ halfWidth: 5, gold: 1650, silver: 1860 }),
});