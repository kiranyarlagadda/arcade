/**
 * Fold Ferry rules. This slice owns the launch record, the pure geometry of
 * one crease (mirroring a cell across a fold, judging only where the boat
 * lands and stamping the next office) and the frozen route history that
 * steps append to. No DOM, no clocks and no randomness live here.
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

/**
 * Compare two chart cells by value.
 * @param {Cell} a
 * @param {Cell} b
 * @returns {boolean}
 */
function sameCell(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * Judge a run as won: its last frame rests on the chart's dock with every
 * office on the route punched. Requires a valid run and reads only that
 * last frame.
 * @param {Run} run
 * @returns {boolean}
 */
export function won(run) {
  const stage = level(run.id);
  const last = run.frames[run.frames.length - 1];
  return sameCell(last.cell, stage.dock) && last.punches === stage.offices.length;
}

/**
 * Predict one crease from a run's last frame without writing history. A
 * finished run always reports 'finished', even for an unlisted label; any
 * other rejection propagates its landing failure unchanged. A legal
 * landing stamps the next office only on arrival there while the count is
 * still below the office list, never by crossing over it, out of order or
 * a second time.
 * @param {Run} run
 * @param {string} c
 * @returns {{ ok: true, frame: Frame } | { ok: false, reason: 'finished' | 'unknown' | 'edge' | 'reef' }}
 */
export function preview(run, c) {
  const stage = level(run.id);
  if (won(run)) {
    return Object.freeze({ ok: false, reason: 'finished' });
  }
  const last = run.frames[run.frames.length - 1];
  const landed = landing(stage, last.cell, c);
  if (!landed.ok) {
    return landed;
  }
  let punches = last.punches;
  if (punches < stage.offices.length && sameCell(landed.cell, stage.offices[punches])) {
    punches += 1;
  }
  return Object.freeze({
    ok: true,
    frame: Object.freeze({ cell: landed.cell, punches, via: c }),
  });
}

/**
 * Commit one crease: preview once and hand back the original run on any
 * failure, otherwise a frozen new run carrying the appended frame.
 * @param {Run} run
 * @param {string} c
 * @returns {Run}
 */
export function step(run, c) {
  const predicted = preview(run, c);
  if (!predicted.ok) {
    return run;
  }
  return Object.freeze({
    id: run.id,
    frames: Object.freeze([...run.frames, predicted.frame]),
  });
}

/**
 * Count the committed folds still on the route: every frame after the
 * launch frame, read straight from the frozen history.
 * @param {Run} run
 * @returns {number}
 */
export function moves(run) {
  return run.frames.length - 1;
}

/**
 * Rewind one committed fold. A launch run and a finished run both hand
 * back the identical reference; any other run freezes a new record whose
 * frames array is a slice through the penultimate frame. The immutable
 * frames are reused as they stand — punches are never decremented, no
 * shared stack is mutated and no selection is stored on a frame — so the
 * restored route keeps the exact position, stamp count and incoming
 * crease each saved frame already recorded.
 * @param {Run} run
 * @returns {Run}
 */
export function undo(run) {
  if (moves(run) === 0 || won(run)) {
    return run;
  }
  return Object.freeze({
    id: run.id,
    frames: Object.freeze(run.frames.slice(0, run.frames.length - 1)),
  });
}

/**
 * Price a route: zero while the ticket is unfinished, otherwise 1000 less
 * 75 for every fold beyond the chart's par, floored at 100. Only the
 * folds still surviving on the route are priced; best scores and events
 * stay outside these rules.
 * @param {Run} run
 * @returns {number}
 */
export function score(run) {
  if (!won(run)) {
    return 0;
  }
  return Math.max(100, 1000 - 75 * (moves(run) - level(run.id).par));
}
