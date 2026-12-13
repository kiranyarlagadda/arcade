/**
 * Blue's forecast for Volley: the per-level reaction table and the pure
 * planner that reads the pre-step state alone and returns blue's whole
 * right-side intention for solo play. No clock, DOM, ambient input or
 * mutation of the state it reads.
 */

/**
 * @typedef {object} CpuLevel
 * @property {number} period
 * @property {number} speed
 * @property {number[]} offsets
 */

/**
 * @typedef {object} CpuPlan
 * @property {number} target
 * @property {number|null} tap
 * @property {number} speed
 */

/**
 * @typedef {object} CpuPlayerView
 * @property {number} y
 * @property {boolean} charged
 * @property {number} aim
 */

/**
 * @typedef {object} CpuBallView
 * @property {number} x
 * @property {number} y
 * @property {number} vx
 * @property {number} vy
 */

/**
 * The slice of match state the planner reads, all from before the tick.
 * @typedef {object} CpuStateView
 * @property {string} phase
 * @property {{ level: string }} params
 * @property {number[]} scores
 * @property {CpuPlayerView[]} players
 * @property {CpuBallView} ball
 * @property {number} flightAge
 * @property {number} cpuTarget
 * @property {number} rally
 */

const RIGHT_PLANE_X = 540;
const RAIL_FOLD_SPAN = 640;
const PADDLE_MIN_Y = 32;
const PADDLE_MAX_Y = 288;
const HOME_Y = 160;

/**
 * Reaction cadence, approach speed and aim-bias cycle per difficulty. The
 * offsets index by (total points + floor(rally / 2)) modulo four.
 * @type {Record<string, CpuLevel>}
 */
export const LEVELS = {
  easy: { period: 24, speed: 3, offsets: [28, -32, 40, -16] },
  normal: { period: 15, speed: 4, offsets: [16, -24, 0, 32] },
  hard: { period: 8, speed: 5, offsets: [8, 0, -16, 24] },
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Plans blue's entire right-side intention from the pre-step state: the
 * forecast target only on a tick whose old flight age is positive and
 * divisible by the level period, the held target otherwise, and a single
 * hook tap on the first armed sample when the bank is charged and neutral.
 * The projection ignores future acceleration and spin.
 * @param {CpuStateView} state
 * @returns {CpuPlan}
 */
export function planBlue(state) {
  const { period, speed, offsets } = LEVELS[state.params.level] ?? LEVELS.normal;
  const { ball } = state;
  const inbound = state.phase === 'running' && ball.vx > 0;
  let target = inbound ? state.cpuTarget : HOME_Y;
  let tap = null;
  if (inbound && state.flightAge > 0 && state.flightAge % period === 0) {
    const z = ball.y + ball.vy * ((RIGHT_PLANE_X - ball.x) / ball.vx);
    const r = ((z % RAIL_FOLD_SPAN) + RAIL_FOLD_SPAN) % RAIL_FOLD_SPAN;
    const bias = offsets[(state.scores[0] + state.scores[1] + Math.floor(state.rally / 2)) % 4];
    target = clamp(Math.min(r, RAIL_FOLD_SPAN - r) + bias, PADDLE_MIN_Y, PADDLE_MAX_Y);
    const blue = state.players[1];
    if (blue.charged && blue.aim === 0) {
      tap = state.players[0].y <= HOME_Y ? 1 : -1;
    }
  }
  return { target, tap, speed };
}