/**
 * Pure match rules for Volley: match creation, point preparation and the
 * countdown that owns serve authority. No clock, DOM or ambient input.
 */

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
 * Creates a fresh match state. The opening point is prepared for the left
 * receiver and the countdown owns the first launch.
 * @param {VolleyParams} params
 * @returns {VolleyState}
 */
export function newMatch(params) {
  /** @type {VolleyState} */
  const state = {
    phase: 'countdown',
    countdown: 60,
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
  preparePoint(state, 0);
  return state;
}

/**
 * Advances the match one tick from a frozen-friendly copy of the state.
 * @param {VolleyState} state
 * @param {object} inputs
 * @returns {VolleyStep}
 */
export function step(state, inputs) {
  if (state.winner !== null) {
    return { state, effects: [] };
  }
  const next = copyState(state);
  if (next.phase === 'countdown') {
    tickCountdown(next);
  }
  return { state: next, effects: [] };
}