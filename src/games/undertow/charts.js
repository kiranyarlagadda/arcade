/**
 * Fixed expedition charts for Undertow.
 *
 * Coordinates are single-digit xy: the first digit is the column x (0-8,
 * rightward) and the second is the depth row y (0-8 downward; row 0 is the
 * hatch). Each chart stores its seven occupied cells as two-character
 * strings in bit order, so the cell at index i carries bit i of the taken
 * mask. Charts are never sorted; printed order is the contract.
 */

/**
 * One chart slot: tank air marks in a full tank, pulse period in ticks,
 * upper sign S and occupied cells in bit order, at tuple positions 0-3.
 * @typedef {[number, number, number, string[]]} ChartTuple
 */

/**
 * Freezes a value together with everything reachable through it.
 * @param {*} value
 * @returns {*} the frozen value
 */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** @type {ChartTuple[]} */
export const CHARTS = deepFreeze([
  [32, 3, 1, ['42', '53', '46', '48', '14', '76', '28']],
  [29, 2, -1, ['32', '25', '08', '63', '44', '57', '78']],
  [26, 2, 1, ['52', '64', '88', '13', '34', '26', '47']],
]);

/**
 * Reads one chart slot; dives are one-based, slots zero-based.
 * @param {number} dive
 * @returns {ChartTuple}
 */
export function chart(dive) {
  return CHARTS[dive - 1];
}

/**
 * Shape and base points by depth row: row 2 holds pearls, rows 3-4 fans,
 * rows 5-6 eels and rows 7-8 crowns. No animal lives at the hatch or in
 * slack row 1.
 * @param {number} y
 * @returns {[string, number] | null} the species cue and points, or null
 */
export function species(y) {
  if (y >= 7) return ['crown', 180];
  if (y >= 5) return ['eel', 100];
  if (y >= 3) return ['fan', 50];
  if (y === 2) return ['pearl', 20];
  return null;
}

/**
 * Bit position of the cell at (x, y), found by concatenating String(x) and
 * String(y); -1 when no animal occupies the cell.
 * @param {number} dive
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function cellIndex(dive, x, y) {
  return chart(dive)[3].indexOf(String(x) + String(y));
}