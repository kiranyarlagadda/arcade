/**
 * Pure expedition rules for Undertow: the state shape and the deck record.
 * Swimming, drift and collection arrive with later tickets. No clock, DOM or
 * ambient input lives here.
 */

import { cellIndex, chart, species } from './charts.js';
import { move } from './motion.js';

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

/**
 * Launches a fresh dive. Only the deck and a receipt may launch: the
 * diver enters wet at hatch cell 40 with tick 0, the chosen chart's full
 * tank, an empty mask and no award, while the banked totals carry
 * through. The dive number only advances when leaving a receipt. Any
 * other phase returns the very record handed in.
 * @param {State} s
 * @returns {State}
 */
export function launch(s) {
  if (s.phase !== 'deck' && s.phase !== 'receipt') return s;
  const dive = s.phase === 'receipt' ? s.dive + 1 : s.dive;
  return { ...s, phase: 'wet', dive, x: 4, y: 0, tick: 0, air: chart(dive)[0], taken: 0, lastAward: 0 };
}

/**
 * Settles a dive that ended at hatch cell 40 after at least one stroke
 * cost. The award is the cargo subtotal plus twice the remaining air when
 * any chamber is held; it joins the bank along with the chamber count and
 * one return, and the tank and mask stay put for display. Dives one and
 * two end on a receipt and dive three completes the expedition. Anything
 * else returns the very record handed in, so a receipt settles only once.
 * @param {State} s
 * @returns {State}
 */
export function settle(s) {
  if (s.phase !== 'wet' || s.x !== 4 || s.y !== 0 || s.tick < 1) return s;
  const { n, subtotal } = cargo(s.dive, s.taken);
  const lastAward = subtotal + (n ? 2 * s.air : 0);
  return {
    ...s,
    phase: s.dive === 3 ? 'complete' : 'receipt',
    bank: s.bank + lastAward,
    landed: s.landed + n,
    returns: s.returns + 1,
    lastAward,
  };
}

/**
 * Resolves one stroke of a wet expedition. While the tick is still zero the
 * launch's own stroke is forced to Down, whatever was asked for, and the
 * swim resolves from the pre-step tick so the drift of the pulse the stroke
 * lands on is included. Only the drifted column and row enter the record,
 * never the swim's intermediate pair. The tick and the air mark advance
 * together, then the hatch settles ahead of every other decision, then
 * collection pressurizes the chamber, and an empty tank ends the
 * expedition lost. Any phase but wet returns the very record handed in.
 * @param {State} s
 * @param {string} stroke one of 'D', 'U', 'L', 'R' or '.' for a wait
 * @returns {State}
 */
export function step(s, stroke) {
  if (s.phase !== 'wet') return s;
  const m = move(s.dive, s.tick, s.x, s.y, s.tick === 0 ? 'D' : stroke);
  let v = { ...s, tick: s.tick + 1, air: s.air - 1, x: m.x, y: m.y };
  if (v.y === 0) return settle(v);
  v = collect(v);
  return v.air === 0 ? { ...v, phase: 'lost' } : v;
}