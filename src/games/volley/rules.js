/**
 * Pure match rules for Volley: match creation, point preparation, paddle and
 * ball flight, contact resolution at the catch planes, and the countdown that
 * owns serve authority. No clock, DOM or ambient input.
 */

import { planBlue } from './cpu.js';

/**
 * @typedef {object} VolleyParams
 * @property {string} mode
 * @property {string} level
 * @property {number} target
 */

/**
 * @typedef {object} VolleyPlayer
 * @property {number} y
 * @property {boolean} charged
 * @property {number} aim
 */

/**
 * @typedef {object} VolleyBall
 * @property {number} x
 * @property {number} y
 * @property {number} vx
 * @property {number} vy
 * @property {number} spin
 * @property {number} remaining
 */

/**
 * @typedef {object} VolleyInput
 * @property {number} axis
 * @property {number|null} target
 * @property {number[]} taps
 */

/**
 * @typedef {object} VolleyState
 * @property {string} phase
 * @property {number} countdown
 * @property {VolleyParams} params
 * @property {[number, number]} scores
 * @property {[VolleyPlayer, VolleyPlayer]} players
 * @property {VolleyBall} ball
 * @property {number} flightAge
 * @property {number} cpuTarget
 * @property {number} rally
 * @property {number} longest
 * @property {[number, number]} curves
 * @property {number|null} winner
 * @property {number} receiver
 */

/**
 * @typedef {object} VolleyStep
 * @property {VolleyState} state
 * @property {string[]} effects
 */

const LAUNCH_VY_CYCLE = [-1, 2, 1, -2];

const HUMAN_SPEED = 5;
const PADDLE_MIN_Y = 32;
const PADDLE_MAX_Y = 288;
const TOP_RAIL_Y = 0;
const BOTTOM_RAIL_Y = 320;
const RAIL_FOLD_SPAN = 640;
const LEFT_PLANE_X = 60;
const RIGHT_PLANE_X = 540;
const GRAZE_OFFSET = 38;
const RETURN_SPEEDS = [6, 8, 10, 12];
const MAX_VY = 4;
const POINT_COUNTDOWN = 60;

function freshPlayer() {
  return { y: 160, charged: false, aim: 0 };
}

function freshBall() {
  return { x: 300, y: 160, vx: 0, vy: 0, spin: 0, remaining: 0 };
}

function copyPlayer(player) {
  return { y: player.y, charged: player.charged, aim: player.aim };
}

function copyBall(ball) {
  return {
    x: ball.x,
    y: ball.y,
    vx: ball.vx,
    vy: ball.vy,
    spin: ball.spin,
    remaining: ball.remaining,
  };
}

function copyState(state) {
  return {
    phase: state.phase,
    countdown: state.countdown,
    params: { ...state.params },
    scores: [...state.scores],
    players: [copyPlayer(state.players[0]), copyPlayer(state.players[1])],
    ball: copyBall(state.ball),
    flightAge: state.flightAge,
    cpuTarget: state.cpuTarget,
    rally: state.rally,
    longest: state.longest,
    curves: [...state.curves],
    winner: state.winner,
    receiver: state.receiver,
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Moves one paddle from the old frame towards its intention: the target when
 * given (zero included), otherwise y plus axis times speed. The shift is
 * capped at one speed per tick and the result clamps to the paddle rail.
 * @param {VolleyPlayer} player
 * @param {VolleyInput} input
 * @param {number} speed
 * @returns {VolleyPlayer}
 */
export function movePlayer(player, input, speed) {
  const goal = input.target ?? player.y + input.axis * speed;
  const shifted = player.y + clamp(goal - player.y, -speed, speed);
  return { ...player, y: clamp(shifted, PADDLE_MIN_Y, PADDLE_MAX_Y) };
}

/**
 * Advances a flying ball one tick and mirrors it off a rail reached while
 * travelling outward. An inward departure never reflects twice, and signed
 * zero is normalised away.
 * @param {VolleyBall} ball
 * @returns {VolleyBall}
 */
export function advanceBall(ball) {
  let y = ball.y + ball.vy;
  let vy = ball.vy;
  if (vy < 0 && y <= TOP_RAIL_Y) {
    y = y === 0 ? 0 : -y;
    vy = -vy;
  } else if (vy > 0 && y >= BOTTOM_RAIL_Y) {
    y = RAIL_FOLD_SPAN - y;
    vy = -vy;
  }
  return { ...ball, x: ball.x + ball.vx, y, vy };
}

/**
 * Applies one side's queued hook taps in queue order. An empty bank ignores
 * every tap; a charged bank selects the tapped direction per tap, and
 * repeating the held selection disarms it back to neutral.
 * @param {VolleyPlayer} player
 * @param {number[]} taps
 * @returns {VolleyPlayer}
 */
export function applyTaps(player, taps) {
  let aim = player.aim;
  if (player.charged) {
    for (const tap of taps) {
      aim = aim === tap ? 0 : tap;
    }
  }
  return { ...player, aim };
}

/**
 * Applies the commanded late bend before one displacement: while spin
 * movements remain and the ball sits at or beyond halfway in its outgoing
 * direction, each movement adds the signed spin quarter to the vertical
 * speed. Reflection never flips the commanded acceleration.
 * @param {VolleyBall} ball
 * @returns {VolleyBall}
 */
export function accelerate(ball) {
  if (ball.remaining > 0 && (ball.x - 300) * ball.vx >= 0) {
    return { ...ball, vy: ball.vy + ball.spin / 4, remaining: ball.remaining - 1 };
  }
  return ball;
}

/**
 * Settles the contacting side's bank on a successful catch: a spent
 * selection becomes the flight spin for twelve movements and empties the
 * bank, otherwise a perfect offset through six fills an empty bank. The
 * effect appends after the side cue and only the contacting side changes.
 * @param {VolleyState} s
 * @param {number} side
 * @param {number} d
 * @param {string[]} effects
 */
export function settleHook(s, side, d, effects) {
  const player = s.players[side];
  const spent = player.charged ? player.aim : 0;
  s.ball.spin = spent;
  s.ball.remaining = spent ? 12 : 0;
  if (spent) {
    player.charged = false;
    player.aim = 0;
    s.curves[side] += 1;
    effects.push('spend');
  } else if (!player.charged && Math.abs(d) <= 6) {
    player.charged = true;
    effects.push('bank');
  }
}

/**
 * Awards one point to the opponent of the losing side, resets every
 * point-level field while preserving match totals, and enters the next
 * countdown or the terminal results phase.
 * @param {VolleyState} s
 * @param {number} loser
 * @param {string[]} effects
 */
export function awardPoint(s, loser, effects) {
  s.scores[1 - loser] += 1;
  effects.push('point');
  preparePoint(s, loser);
  if (s.scores[0] >= s.params.target || s.scores[1] >= s.params.target) {
    s.phase = 'results';
    s.countdown = 0;
    s.winner = loser === 0 ? 'right' : 'left';
  } else {
    s.phase = 'countdown';
    s.countdown = POINT_COUNTDOWN;
  }
}

/**
 * Resolves one arrival exactly at a contact plane after rail handling: a
 * signed offset through 38 inclusive returns the ball inward and settles the
 * contacting side's bank, otherwise the approach side loses the point. The
 * ball never advances a second time on this tick.
 * @param {VolleyState} s
 * @param {string[]} effects
 */
export function resolvePlane(s, effects) {
  const { ball } = s;
  let side;
  if (ball.x === LEFT_PLANE_X && ball.vx < 0) {
    side = 0;
  } else if (ball.x === RIGHT_PLANE_X && ball.vx > 0) {
    side = 1;
  } else {
    return;
  }
  const d = ball.y - s.players[side].y;
  if (Math.abs(d) > GRAZE_OFFSET) {
    awardPoint(s, side, effects);
    return;
  }
  s.rally += 1;
  s.longest = Math.max(s.longest, s.rally);
  const magnitude = RETURN_SPEEDS[Math.min(3, Math.floor(s.rally / 3))];
  ball.vx = side === 0 ? magnitude : -magnitude;
  ball.vy = clamp(d / 8, -MAX_VY, MAX_VY);
  s.flightAge = 0;
  s.cpuTarget = 160;
  effects.push(side === 0 ? 'left' : 'right');
  settleHook(s, side, d, effects);
}

/**
 * Assigns the receiver and resets every point-level field. Match totals,
 * phase and countdown are left to the caller.
 * @param {VolleyState} s
 * @param {number} receiver
 */
function preparePoint(s, receiver) {
  s.receiver = receiver;
  s.players = [freshPlayer(), freshPlayer()];
  s.ball = freshBall();
  s.rally = 0;
  s.cpuTarget = 160;
  s.flightAge = 0;
}

/**
 * Decrements the countdown once and launches the serve on zero. Always
 * returns before any flight handling.
 * @param {VolleyState} s
 */
function tickCountdown(s) {
  if (s.phase !== 'countdown') {
    return;
  }
  s.countdown -= 1;
  if (s.countdown === 0) {
    s.phase = 'running';
    s.ball.vx = s.receiver ? 6 : -6;
    s.ball.vy = LAUNCH_VY_CYCLE[(s.scores[0] + s.scores[1]) % 4];
  }
}

/**
 * Stationary opening court shared by the idle view and a fresh match.
 * @param {VolleyParams} params
 * @returns {VolleyState}
 */
export function idleCourt(params) {
  return {
    phase: 'idle',
    countdown: 0,
    params: { ...params },
    scores: [0, 0],
    players: [freshPlayer(), freshPlayer()],
    ball: freshBall(),
    flightAge: 0,
    cpuTarget: 160,
    rally: 0,
    longest: 0,
    curves: [0, 0],
    winner: null,
    receiver: 0,
  };
}

/** Start the opening countdown towards the left receiver. @param {VolleyParams} params */
export function newMatch(params) {
  return { ...idleCourt(params), phase: 'countdown', countdown: POINT_COUNTDOWN };
}

/**
 * Reads one side of the input pair, falling back to a neutral intention.
 * @param {unknown} inputs
 * @param {number} index
 * @returns {VolleyInput}
 */
function inputFor(inputs, index) {
  const input = Array.isArray(inputs) ? inputs[index] : undefined;
  return input ?? { axis: 0, target: null, taps: [] };
}

/**
 * Advances the match one tick from a frozen-friendly copy of the state. In
 * solo the forecast from the pre-step state replaces the entire right input,
 * taps included, and its target persists on the state for the following held
 * ticks; local keeps both human inputs and never reads the forecast. Both sides' queued hook taps
 * apply before any movement, each independently in queue order. Both paddles
 * move from the same old frame before the countdown ticks or the ball flies;
 * the launch tick displaces the ball only on the following tick. A flight
 * bends before every displacement and a flight that reaches a contact plane
 * resolves after rail handling and never advances twice on one tick.
 * @param {VolleyState} state
 * @param {VolleyInput[]} inputs
 * @returns {VolleyStep}
 */
export function step(state, inputs) {
  if (state.winner !== null) {
    return { state, effects: [] };
  }
  const next = copyState(state);
  const flying = next.phase === 'running';
  const plan = state.params.mode === 'solo' ? planBlue(state) : null;
  if (plan) {
    next.cpuTarget = plan.target;
  }
  const leftInput = inputFor(inputs, 0);
  const rightInput = plan
    ? { axis: 0, target: plan.target, taps: plan.tap === null ? [] : [plan.tap] }
    : inputFor(inputs, 1);
  const rightSpeed = plan ? plan.speed : HUMAN_SPEED;
  next.players = [
    applyTaps(next.players[0], leftInput.taps),
    applyTaps(next.players[1], rightInput.taps),
  ];
  next.players = [
    movePlayer(next.players[0], leftInput, HUMAN_SPEED),
    movePlayer(next.players[1], rightInput, rightSpeed),
  ];
  const effects = [];
  if (next.phase === 'countdown') {
    tickCountdown(next);
  } else if (flying) {
    next.ball = accelerate(next.ball);
    next.ball = advanceBall(next.ball);
    next.flightAge += 1;
    resolvePlane(next, effects);
  }
  return { state: next, effects };
}