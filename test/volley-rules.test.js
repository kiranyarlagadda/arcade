import { describe, expect, it } from 'vitest';
import { newMatch, step } from '../src/games/volley/rules.js';

const FIXTURE_PARAMS = { mode: 'local', level: 'normal', target: 7 };
const NEUTRAL_INPUTS = {};

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

describe('volley rules', () => {
  it('launches exactly once on countdown tick sixty', () => {
    const initial = newMatch(FIXTURE_PARAMS);
    expect(initial.phase).toBe('countdown');
    expect(initial.countdown).toBe(60);
    expect(initial.receiver).toBe(0);
    expect(initial.winner).toBe(null);
    expect(initial.cpuTarget).toBe(160);
    expect(initial.scores).toEqual([0, 0]);
    expect(initial.players).toEqual([
      { y: 160, charged: false, aim: 0 },
      { y: 160, charged: false, aim: 0 },
    ]);
    expect(initial.ball).toEqual({ x: 300, y: 160, vx: 0, vy: 0, spin: 0, remaining: 0 });

    deepFreeze(initial);

    let state = initial;
    for (let i = 0; i < 59; i++) {
      state = step(state, NEUTRAL_INPUTS).state;
    }
    expect([state.countdown, state.ball.x, state.ball.vx]).toEqual([1, 300, 0]);
    expect(state.phase).toBe('countdown');

    const launched = step(state, NEUTRAL_INPUTS);
    const s = launched.state;
    expect([s.phase, s.countdown, s.ball.x, s.ball.y, s.ball.vx, s.ball.vy]).toEqual([
      'running',
      0,
      300,
      160,
      -6,
      -1,
    ]);
    expect(launched.effects).toEqual([]);

    expect(initial.countdown).toBe(60);
    expect(initial.ball.vx).toBe(0);

    const seed = newMatch(FIXTURE_PARAMS);
    seed.countdown = 1;
    seed.receiver = 1;
    seed.scores = [1, 2];
    const served = step(seed, NEUTRAL_INPUTS).state;
    expect([served.phase, served.countdown, served.ball.vx, served.ball.vy]).toEqual([
      'running',
      0,
      6,
      -2,
    ]);
  });

  it('copies gameplay params and never mutates frozen inputs or the prior state', () => {
    const params = { mode: 'local', level: 'normal', target: 7 };
    const initial = newMatch(params);
    expect(initial.params).not.toBe(params);
    params.mode = 'solo';
    params.target = 11;
    expect(initial.params).toEqual({ mode: 'local', level: 'normal', target: 7 });

    const inputs = {
      left: { up: false, down: false, charge: false },
      right: { up: false, down: false, charge: false },
    };
    const stateBefore = JSON.parse(JSON.stringify(initial));
    const inputsBefore = JSON.parse(JSON.stringify(inputs));
    deepFreeze(initial);
    deepFreeze(inputs);

    const result = step(initial, inputs);
    const next = result.state;
    expect(next).not.toBe(initial);
    expect(next.params).not.toBe(initial.params);
    expect(next.scores).not.toBe(initial.scores);
    expect(next.curves).not.toBe(initial.curves);
    expect(next.players).not.toBe(initial.players);
    expect(next.players[0]).not.toBe(initial.players[0]);
    expect(next.players[1]).not.toBe(initial.players[1]);
    expect(next.ball).not.toBe(initial.ball);
    expect(JSON.parse(JSON.stringify(initial))).toEqual(stateBefore);
    expect(inputs).toEqual(inputsBefore);
    expect(Array.isArray(result.effects)).toBe(true);
  });
});