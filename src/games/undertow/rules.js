/**
 * Pure expedition rules for Undertow: the state shape and the deck record.
 * Swimming, drift and collection arrive with later tickets. No clock, DOM or
 * ambient input lives here.
 */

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