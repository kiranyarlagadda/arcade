/**
 * One-displacement motion for Undertow: the pulse forecast and the
 * resolution of a single stroke into a swim plus, on pulse ticks, one
 * sideways drift. Both exports take the pre-step tick, the count of
 * completed strokes before the stroke being resolved. No air, pickups or
 * launch policy lives here.
 */

import { chart } from './charts.js';

/** Stroke characters mapped to column and row deltas; '.' is a wait. */
const STROKE_DELTA = {
  D: [0, 1],
  U: [0, -1],
  L: [-1, 0],
  R: [1, 0],
  '.': [0, 0],
};

/**
 * @typedef {object} Forecast
 * @property {number} inTicks strokes until the next pulse, 1 through the period
 * @property {number} upper upper-stream sign of the next pulse, S or -S
 * @property {number} deep deep-stream sign, opposite of upper
 */

/**
 * @typedef {object} Motion
 * @property {number} swimX column after the swim, clamped 0-8
 * @property {number} swimY row after the swim; column 4 may reach hatch row
 *   0, every other column stops at slack row 1
 * @property {number} x final column after the swim and any drift, clamped 0-8
 * @property {number} y final row; drift is sideways, so this is swimY
 * @property {boolean} pushed whether the stroke lands on a pulse tick while
 *   swimming at row 2 or deeper
 */

/**
 * Clamps a value into an inclusive range.
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number} the clamped value
 */
function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

/**
 * Forecasts the next pulse from the pre-step tick. A pulse lands every
 * period ticks and the upper sign flips after every two pulses, so pulse
 * k carries sign S while floor((k - 1) / 2) is even.
 * @param {number} dive one-based dive number, 1-3
 * @param {number} tick completed strokes before the next stroke
 * @returns {Forecast}
 */
export function forecast(dive, tick) {
  const [, period, sign] = chart(dive);
  const completed = Math.floor(tick / period);
  const upper = sign * (Math.floor(completed / 2) % 2 === 1 ? -1 : 1);
  return { inTicks: period - (tick % period), upper, deep: -upper };
}

/**
 * Resolves one stroke from the pre-step tick: swim first, then the drift of
 * the pulse the stroke lands on. Upper water at rows 2-4 follows the pulse
 * sign, deep water at rows 5-8 pushes against it. The swim and the drift
 * clamp separately, so a wall stop before drift never combines with the
 * drift offset.
 * @param {number} dive one-based dive number, 1-3
 * @param {number} tick completed strokes before the stroke being resolved
 * @param {number} x column before the stroke, 0-8
 * @param {number} y row before the stroke, 0-8
 * @param {string} stroke one of 'D', 'U', 'L', 'R' or '.' for a wait
 * @returns {Motion}
 */
export function move(dive, tick, x, y, stroke) {
  const [dx, dy] = STROKE_DELTA[stroke];
  const { inTicks, upper, deep } = forecast(dive, tick);
  const swimX = clamp(x + dx, 0, 8);
  const swimY = clamp(y + dy, swimX === 4 ? 0 : 1, 8);
  const pushed = inTicks === 1 && swimY >= 2;
  const drift = pushed ? (swimY >= 5 ? deep : upper) : 0;
  return { swimX, swimY, x: clamp(swimX + drift, 0, 8), y: swimY, pushed };
}