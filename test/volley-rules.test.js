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

  it('moves both paddles before flight and mirrors exact rails', () => {
    const initial = newMatch(FIXTURE_PARAMS);
    initial.players[0].y = 34;
    initial.players[1].y = 286;

    const moved = step(initial, [
      { axis: 1, target: 0, taps: [] },
      { axis: 1, target: 287, taps: [] },
    ]).state;
    expect(moved.players[0].y).toBe(32);
    expect(moved.players[1].y).toBe(287);
    expect(moved.countdown).toBe(59);

    const flights = [
      { y: 2, vy: -2, arrivalY: 0, arrivalVy: 2 },
      { y: 318, vy: 2, arrivalY: 320, arrivalVy: -2 },
      { y: 1, vy: -3.5, arrivalY: 2.5, arrivalVy: 3.5 },
      { y: 0, vy: 2, arrivalY: 2, arrivalVy: 2 },
    ];
    for (const flight of flights) {
      const seed = newMatch(FIXTURE_PARAMS);
      seed.phase = 'running';
      seed.countdown = 0;
      seed.ball.x = 300;
      seed.ball.vx = 6;
      seed.ball.y = flight.y;
      seed.ball.vy = flight.vy;
      seed.flightAge = 0;

      const s = step(seed, [
        { axis: 0, target: null, taps: [] },
        { axis: 0, target: null, taps: [] },
      ]).state;
      expect(s.ball.y).toBe(flight.arrivalY);
      expect(s.ball.vy).toBe(flight.arrivalVy);
      expect(s.ball.x).toBe(306);
      expect(s.flightAge).toBe(1);
    }
  });

  it('resolves rail then inclusive graze then terminal miss', () => {
    const neutral = [
      { axis: 0, target: null, taps: [] },
      { axis: 0, target: null, taps: [] },
    ];

    function flyingSeed(overrides) {
      const seed = newMatch(FIXTURE_PARAMS);
      seed.phase = 'running';
      seed.countdown = 0;
      seed.flightAge = 0;
      seed.cpuTarget = 160;
      Object.assign(seed.ball, overrides.ball);
      Object.assign(seed, overrides.rest ?? {});
      return seed;
    }

    const graze = flyingSeed({
      ball: { x: 534, y: 318, vx: 6, vy: 4 },
    });
    graze.players[1].y = 288;
    const grazeStep = step(graze, neutral);
    expect([
      grazeStep.state.ball.x,
      grazeStep.state.ball.y,
      grazeStep.state.ball.vx,
      grazeStep.state.ball.vy,
      grazeStep.state.rally,
      grazeStep.state.longest,
      grazeStep.state.flightAge,
      grazeStep.state.cpuTarget,
    ]).toEqual([540, 318, -6, 3.75, 1, 1, 0, 160]);
    expect(grazeStep.effects).toEqual(['right']);
    expect(grazeStep.state.ball.spin).toBe(0);
    expect(grazeStep.state.ball.remaining).toBe(0);

    const catchSeed = flyingSeed({
      ball: { x: 66, y: 134, vx: -6, vy: 0 },
      rest: { rally: 2 },
    });
    catchSeed.players[0].y = 91;
    const caught = step(catchSeed, [
      { axis: 1, target: null, taps: [] },
      { axis: 0, target: null, taps: [] },
    ]);
    expect([
      caught.state.players[0].y,
      caught.state.rally,
      caught.state.ball.vx,
      caught.state.ball.vy,
      caught.state.ball.x,
      caught.state.ball.y,
    ]).toEqual([96, 3, 8, 4, 60, 134]);
    expect(caught.effects).toEqual(['left']);

    const mirrorSeed = flyingSeed({
      ball: { x: 534, y: 134, vx: 6, vy: 0 },
      rest: { rally: 2 },
    });
    mirrorSeed.players[1].y = 172;
    const mirrored = step(mirrorSeed, neutral);
    expect(mirrored.state.ball.vy).toBe(-4);
    expect(mirrored.state.ball.vx).toBe(-8);
    expect(mirrored.effects).toEqual(['right']);

    const terminalSeed = flyingSeed({
      ball: { x: 66, y: 134.25, vx: -6, vy: 0 },
      rest: { rally: 2, scores: [6, 6] },
    });
    terminalSeed.players[0].y = 91;
    const terminal = step(terminalSeed, [
      { axis: 1, target: null, taps: [] },
      { axis: 0, target: null, taps: [] },
    ]);
    expect([
      terminal.state.scores,
      terminal.state.phase,
      terminal.state.winner,
    ]).toEqual([[6, 7], 'results', 'right']);
    expect(terminal.effects).toEqual(['point']);
    expect(step(terminal.state, neutral)).toEqual({ state: terminal.state, effects: [] });

    const nextPointSeed = flyingSeed({
      ball: { x: 66, y: 134.25, vx: -6, vy: 0 },
      rest: { rally: 2 },
    });
    nextPointSeed.players[0].y = 91;
    const awarded = step(nextPointSeed, [
      { axis: 1, target: null, taps: [] },
      { axis: 0, target: null, taps: [] },
    ]);
    expect([awarded.state.scores[0], awarded.state.scores[1]]).toEqual([0, 1]);
    expect(awarded.state.phase).toBe('countdown');
    expect(awarded.state.countdown).toBe(60);
    expect(awarded.effects).toEqual(['point']);
    expect(awarded.state.receiver).toBe(0);

    let served = awarded.state;
    for (let i = 0; i < 59; i++) {
      served = step(served, neutral).state;
    }
    expect(served.countdown).toBe(1);
    const launch = step(served, neutral);
    expect([
      launch.state.phase,
      launch.state.countdown,
      launch.state.ball.vx,
      launch.state.ball.vy,
    ]).toEqual(['running', 0, -6, 2]);
  });
});