/**
 * Fold Ferry rules. This slice owns the launch record and the pure geometry
 * of one crease: mirroring a cell across a fold and judging only where the
 * boat lands. No DOM, no clocks and no randomness live here.
 */

import { level } from './levels.js';

/**
 * @typedef {import('./levels.js').Cell} Cell
 * @typedef {import('./levels.js').Stage} Stage
 */

/**
 * One frozen sheet position: where the boat sits, how many offices this
 * route has punched and which crease carried it here (null at launch).
 * @typedef {Object} Frame
 * @property {Cell} cell
 * @property {number} punches
 * @property {string|null} via
 */

/**
 * @typedef {Object} Run
 * @property {number} id
 * @property {Frame[]} frames
 */

/**
 * Open a fresh run at the chart's launch cell: one frozen frame carrying
 * zero punches and no incoming crease.
 * @param {number} id
 * @returns {Run}
 */
export function start(id) {
  const stage = level(id);
  const launch = Object.freeze({ cell: stage.start, punches: 0, via: null });
  return Object.freeze({ id: stage.id, frames: Object.freeze([launch]) });
}

/**
 * Mirror one cell across one crease and judge the landing only. Unlisted
 * creases are rejected before the label is parsed. The reflection never
 * clamps, wraps, traces the path or moves both axes, and every cell
 * comparison is by value.
 * @param {Stage} stage
 * @param {Cell} cell
 * @param {string} c
 * @returns {{ ok: true, cell: Cell } | { ok: false, reason: 'unknown' | 'edge' | 'reef' }}
 */
export function landing(stage, cell, c) {
  if (!stage.creases.includes(c)) {
    return Object.freeze({ ok: false, reason: 'unknown' });
  }
  const axis = c[0] === 'V' ? 0 : 1;
  const target = [cell[0], cell[1]];
  target[axis] = 2 * Number(c[1]) + 1 - cell[axis];
  if (target[axis] < 1 || target[axis] > 6) {
    return Object.freeze({ ok: false, reason: 'edge' });
  }
  for (const reef of stage.reefs) {
    if (reef[0] === target[0] && reef[1] === target[1]) {
      return Object.freeze({ ok: false, reason: 'reef' });
    }
  }
  return Object.freeze({ ok: true, cell: Object.freeze(target) });
}
