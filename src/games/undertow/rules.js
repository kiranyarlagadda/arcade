/**
 * Pure expedition rules for Undertow: the state shape and the deck record.
 * Swimming, drift and collection arrive with later tickets. No clock, DOM or
 * ambient input lives here.
 */

import { cellIndex, chart, species } from './charts.js';

/**
 * @typedef {object} State
 * @property {'deck' | 'wet' | 'receipt' | 'lost' | 'complete'} phase
 * @property {number} dive one-based dive number, 1-3
 * @property {number} x column, 0-8
 * @property {number} y depth row, 0-8; 0 is the hatch
 * @property {number} tick completed strokes
 * @property {number} air remaining air marks
 * @property {number} taken seven-bit mask of collected cells
 * @property {number} bank points banked across the expedition
 * @property {number} landed specimens banked so far
 * @property {number} returns completed expeditions
 * @property {number} lastAward points from the most recent landing
 */

/**
 * The deck record: the expedition waits at hatch cell 40 with the first tank
 * full and every counter zero. Each call returns a fresh object.
 * @returns {State}
 */
export function initial() {
  return {
    phase: 'deck',
    dive: 1,
    x: 4,
    y: 0,
    tick: 0,
    air: 32,
    taken: 0,
    bank: 0,
    landed: 0,
    returns: 0,
    lastAward: 0,
  };
}

/**
 * One chamber's worth of cargo: how many chambers are held, the summed
 * base points of their cells, the pair bonus and the subtotal.
 * @typedef {object} Cargo
 * @property {number} n chambers held, counted from set mask bits
 * @property {number} base sum of the held cells' depth-row base points
 * @property {number} pairs ten points for every unordered pair of chambers
 * @property {number} subtotal base plus pair bonus
 */

/**
 * Reads a taken mask against a chart. Each set bit is one chamber carrying
 * its cell's depth-row base points; the mask value itself is never a count.
 * @param {number} dive one-based dive number, 1-3
 * @param {number} taken seven-bit mask of collected cells
 * @returns {Cargo}
 */
export function cargo(dive, taken) {
  const cells = chart(dive)[3];
  let n = 0;
  let base = 0;
  for (let i = 0; i < cells.length; i += 1) {
    if (taken & (1 << i)) {
      n += 1;
      base += species(Number(cells[i][1]))[1];
    }
  }
  const pairs = 5 * n * (n - 1);
  return { n, base, pairs, subtotal: base + pairs };
}

/**
 * Collects the specimen at the state's final coordinates. A pickup returns
 * a fresh record and drains three extra air to pressurize the chamber once
 * the new count reaches three, saturating at zero; an empty cell or an
 * already held chamber returns the very record handed in. Phase decisions
 * stay elsewhere, so air never moves the phase here.
 * @param {State} s
 * @returns {State}
 */
export function collect(s) {
  const slot = cellIndex(s.dive, s.x, s.y);
  if (slot < 0) return s;
  const bit = 1 << slot;
  if (s.taken & bit) return s;
  const taken = s.taken | bit;
  const { n } = cargo(s.dive, taken);
  const air = n >= 3 ? Math.max(0, s.air - 3) : s.air;
  return { ...s, taken, air };
}