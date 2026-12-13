import { describe, expect, it } from 'vitest';
import { newMatch, step } from '../src/games/volley/rules.js';
import { LEVELS, planBlue } from '../src/games/volley/cpu.js';

const CPU_PARAMS = { mode: 'solo', level: 'normal', target: 7 };

function cpuSeed(overrides) {
  const seed = newMatch(CPU_PARAMS);
  seed.phase = 'running';
  seed.countdown = 0;
  seed.rally = 1;
  seed.flightAge = 14;
  Object.assign(seed.ball, { x: 414, y: 286, vx: 6, vy: 4, spin: 0, remaining: 0 });
  seed.players[1].charged = true;
  Object.assign(seed, overrides ?? {});
  return seed;
}

describe('volley cpu', () => {
  it('stores the reaction table per level', () => {
    expect(LEVELS.easy).toEqual({ period: 24, speed: 3, offsets: [28, -32, 40, -16] });
    expect(LEVELS.normal).toEqual({ period: 15, speed: 4, offsets: [16, -24, 0, 32] });
    expect(LEVELS.hard).toEqual({ period: 8, speed: 5, offsets: [8, 0, -16, 24] });
  });

  it('samples old flight age and ignores human blue commands in solo', () => {
    const humanRight = { axis: 0, target: 32, taps: [-1] };
    const idleLeft = { axis: 0, target: null, taps: [] };

    const seed = cpuSeed();
    const first = step(seed, [idleLeft, humanRight]).state;
    expect([
      first.ball.x,
      first.ball.y,
      first.flightAge,
      first.cpuTarget,
      first.players[1].y,
      first.players[1].aim,
    ]).toEqual([420, 290, 15, 160, 160, 0]);

    const second = step(first, [{ axis: 0, target: 165, taps: [] }, humanRight]).state;
    expect([second.players[0].y, second.cpuTarget, second.players[1].y, second.players[1].aim]).toEqual([
      165,
      286,
      164,
      1,
    ]);

    const local = step(cpuSeed({ params: { mode: 'local', level: 'normal', target: 7 } }), [
      idleLeft,
      humanRight,
    ]).state;
    expect([local.players[1].y, local.players[1].aim]).toEqual([155, -1]);

    const fresh = cpuSeed({ flightAge: 0 });
    const freshStep = step(fresh, [idleLeft, humanRight]).state;
    expect([freshStep.flightAge, freshStep.cpuTarget, freshStep.players[1].y]).toEqual([1, 160, 160]);

    const late = cpuSeed({ flightAge: 15 });
    late.ball.x = 420;
    late.ball.y = 10;
    late.ball.vy = -4;
    const lateStep = step(late, [idleLeft, humanRight]).state;
    expect([lateStep.cpuTarget, lateStep.players[1].y]).toEqual([86, 156]);

    const frozen = cpuSeed();
    Object.freeze(frozen);
    Object.freeze(frozen.ball);
    Object.freeze(frozen.players[0]);
    Object.freeze(frozen.players[1]);
    const plan = planBlue(frozen);
    expect(plan).toEqual({ target: 160, tap: null, speed: 4 });
  });
});