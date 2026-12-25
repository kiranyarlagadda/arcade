// @vitest-environment node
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

function frozenPair(axis, taps) {
  return Object.freeze([
    Object.freeze({ axis, target: null, taps: Object.freeze([...taps]) }),
    Object.freeze({ axis: 0, target: null, taps: Object.freeze([]) }),
  ]);
}

/**
 * Drives one public solo match and retains a compact capture of every frame,
 * so two independent runs can be compared whole.
 * @param {string} level
 * @param {number} ticks
 * @param {(tick: number) => [object, object]} script
 */
function replayCapture(level, ticks, script) {
  let state = newMatch({ mode: 'solo', level, target: 7 });
  const capture = [project(state, 0, [])];
  for (let tick = 1; tick <= ticks; tick++) {
    const result = step(state, Object.freeze(script(tick)));
    state = result.state;
    capture.push(project(state, tick, result.effects));
  }
  return capture;
}

/**
 * @param {object} s
 * @param {number} tick
 * @param {string[]} effects
 */
function project(s, tick, effects) {
  return {
    tick,
    phase: s.phase,
    countdown: s.countdown,
    scores: [...s.scores],
    left: [s.players[0].y, s.players[0].charged, s.players[0].aim],
    right: [s.players[1].y, s.players[1].charged, s.players[1].aim],
    ball: [s.ball.x, s.ball.y, s.ball.vx, s.ball.vy, s.ball.spin, s.ball.remaining],
    flightAge: s.flightAge,
    cpuTarget: s.cpuTarget,
    rally: s.rally,
    longest: s.longest,
    curves: [...s.curves],
    winner: s.winner,
    receiver: s.receiver,
    effects: [...effects],
  };
}

/**
 * The opening script: left holds up for eight ticks, taps the down hook on
 * tick 101 and holds up again from 181 to 196; right never commands.
 * @param {number} tick
 */
function openingScript(tick) {
  const axis = tick <= 8 || (tick >= 181 && tick <= 196) ? -1 : 0;
  return frozenPair(axis, tick === 101 ? [1] : []);
}

/**
 * The same opening with a silent left: the serve is missed on tick 100.
 * @param {number} tick
 */
function silentScript() {
  return frozenPair(0, []);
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

  it('covers every level cadence on the same public opening', () => {
    const rows = [
      ['easy', 24, 3, [28, -32, 40, -16], 125, 148, 157],
      ['normal', 15, 4, [16, -24, 0, 32], 116, 136, 156],
      ['hard', 8, 5, [8, 0, -16, 24], 109, 128, 155],
    ];
    for (const [level, period, speed, offsets, sampleTick, target, blueY] of rows) {
      expect(LEVELS[level]).toEqual({ period, speed, offsets });
      const capture = replayCapture(level, sampleTick + 1, openingScript);
      expect(capture[sampleTick - 1].cpuTarget).toBe(160);
      expect(capture[sampleTick - 1].right[0]).toBe(160);
      expect(capture[sampleTick].cpuTarget).toBe(target);
      expect(capture[sampleTick].right[0]).toBe(blueY);
      expect(capture[sampleTick + 1].cpuTarget).toBe(target);
      expect(capture[sampleTick + 1].right[0]).toBe(blueY - speed);
    }

    for (const [level] of rows) {
      const outbound = replayCapture(level, 100, silentScript);
      for (const frame of outbound) {
        expect([frame.cpuTarget, frame.right[0]]).toEqual([160, 160]);
      }
      expect(outbound[100].scores).toEqual([0, 1]);
      expect(outbound[100].effects).toEqual(['point']);
    }
  });

  it('replays the opening twice and holds one blue forecast', () => {
    const first = replayCapture('normal', 320, openingScript);
    const second = replayCapture('normal', 320, openingScript);
    expect(second).toEqual(first);
    expect(first).toHaveLength(321);

    const cadence = [
      [100, 160, 160],
      [115, 160, 160],
      [116, 136, 156],
      [121, 136, 136],
      [176, 136, 136],
      [180, 160, 136],
      [260, 160, 160],
      [275, 160, 160],
      [276, 32, 156],
      [291, 32, 96],
      [305, 32, 40],
      [306, 89.5, 44],
      [318, 89.5, 89.5],
      [320, 160, 89.5],
    ];
    for (const [tick, cpuTarget, blueY] of cadence) {
      expect([first[tick].cpuTarget, first[tick].right[0]]).toEqual([cpuTarget, blueY]);
    }

    expect(first[305].flightAge).toBe(45);
    expect(first[305].ball).toEqual([420, 68.5, 8, 3, 1, 0]);
    expect(first[320].ball).toEqual([540, 113.5, -8, 3, 0, 0]);
    expect([first[320].rally, first[320].longest, first[320].curves]).toEqual([4, 4, [1, 0]]);
  });
});