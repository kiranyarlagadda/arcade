import { beforeEach, describe, expect, it, vi } from 'vitest';

// The effects mount owns no synth and no listeners of its own: sound.js is
// mocked here so the audit can count every mount and every cue, while the
// shared cue table stays real so the fracture pitches are the real ones.
vi.mock('../src/audio/sound.js', () => ({
  mountSound: vi.fn(() => ({
    unlock: vi.fn(),
    play: vi.fn(),
    drive: vi.fn(),
    stop: vi.fn(),
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  })),
}));

import { mountSound } from '../src/audio/sound.js';
import { score } from '../src/audio/cues.js';
import { createEffects } from '../src/games/cascade/effects.js';
import { initial, step } from '../src/games/cascade/rules.js';

// The sound handle the most recent mountSound call handed back.
const lastHandle = () => mountSound.mock.results.at(-1).value;

// The play calls a handle received, in order, cue and value.
const playsOf = (handle) =>
  handle.play.mock.calls.map(([cue, wave]) => (wave === undefined ? [cue] : [cue, wave]));

// A stand-in localStorage backed by a Map; writes and write attempts are
// recorded for counting. Throwing swaps in a storage that refuses everything.
function stubStorage(entries = [], throwing = false) {
  const writes = [];
  const attempts = [];
  const store = new Map(entries);
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem(key) {
        if (throwing) throw new Error('storage denied');
        return store.has(key) ? store.get(key) : null;
      },
      setItem(key, value) {
        attempts.push([key, String(value)]);
        if (throwing) throw new Error('storage denied');
        writes.push([key, String(value)]);
        store.set(key, String(value));
      },
    },
  });
  return { writes, attempts, store };
}

// A run snapshot carrying the fields the effects read: phase, the counters
// and the normalized pace and seed every run carries from initial().
function runState(over = {}) {
  return {
    board: new Uint8Array(153),
    feed: 'F',
    seed: 1,
    pace: 'kiln',
    score: 0,
    pieces: 0,
    seams: 0,
    maxChain: 0,
    wave: 0,
    fall: 0,
    grounded: false,
    remaining: 0,
    marked: [],
    level: 1,
    phase: 'fall',
    active: null,
    ...over,
  };
}

describe('cascade effects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('plays one cue per transition and records only completed runs', () => {
    const element = document.createElement('div');
    const params = { pace: 'kiln', seed: 1, sound: true };

    // One mount, once, with the mount's sound opt-in.
    const effects = createEffects(element, params);
    expect(mountSound).toHaveBeenCalledTimes(1);
    expect(mountSound).toHaveBeenCalledWith(element, 'cascade', true);
    const handle = lastHandle();

    // Seed 1 opening through tick 40: the slam locks the batten on tick 1,
    // the first seam cracks on tick 13, chips fall, row 16 fills and the
    // second seam cracks on tick 35, and the elbow spawns on tick 40.
    const { writes, store } = stubStorage([['arcade.cascade.v1.kiln.1', '450']]);
    let state = initial({ pace: 'kiln', seed: 1 });
    for (let tick = 1; tick <= 40; tick += 1) {
      const before = state;
      state = step(state, tick === 1 ? ['slam'] : []);
      expect(effects.observe(before, state)).toBeNull();
    }
    expect(playsOf(handle)).toEqual([['lock'], ['fracture', 1], ['fracture', 2]]);

    // The shared cue table turns those waves into those pitches.
    expect(score('cascade', 'fracture', 1)[0].hz).toBe(440);
    expect(score('cascade', 'fracture', 2)[0].hz).toBeCloseTo(466.163762, 5);

    // No completed run yet, so not one byte was written.
    expect(writes).toHaveLength(0);

    // Inject a loss at 438 on the run whose stored best is 450: the lock
    // stamping the final piece still plays, over sounds once after it, the
    // stored 450 survives, and the result detail reports it.
    const falling = runState({ score: 438, pieces: 5, seams: 2 });
    const lost = runState({ phase: 'over', score: 438, pieces: 6, seams: 2 });
    expect(effects.observe(falling, lost)).toEqual({ score: 438, best: 450 });
    expect(writes).toEqual([['arcade.cascade.v1.kiln.1', '450']]);
    expect(playsOf(handle)).toEqual([
      ['lock'], ['fracture', 1], ['fracture', 2], ['lock'], ['over'],
    ]);

    // A repeated over is silent: no second cue and no second write.
    const overAgain = runState({ phase: 'over', score: 438, pieces: 6, seams: 2 });
    expect(effects.observe(lost, overAgain)).toBeNull();
    expect(playsOf(handle)).toHaveLength(5);
    expect(writes).toHaveLength(1);

    // Storage now throws for the slow seed 2 run: the loss still dispatches
    // under its own key — never the stale kiln/1 mount params — and the 438
    // is retained in session memory.
    const denied = stubStorage([], true);
    const slowFalling = runState({ pace: 'slow', seed: 2, score: 438, pieces: 5, seams: 2 });
    const slowLost = runState({ pace: 'slow', seed: 2, phase: 'over', score: 438, pieces: 6, seams: 2 });
    expect(effects.observe(slowFalling, slowLost)).toEqual({ score: 438, best: 438 });
    expect(denied.attempts).toEqual([['arcade.cascade.v1.slow.2', '438']]);
    expect(effects.readBest('slow', 2)).toBe(438);
    expect(store.get('arcade.cascade.v1.kiln.1')).toBe('450');

    // Muting delegates to the handle without remounting anything.
    effects.setEnabled(false);
    expect(handle.setEnabled).toHaveBeenCalledWith(false);
    expect(mountSound).toHaveBeenCalledTimes(1);
  });

  it('reads validated scores and falls back to session memory', () => {
    const element = document.createElement('div');
    const { store } = stubStorage();

    // A completed 500 under kiln 7 is stored, then the stored value turns
    // corrupt; the session memory keeps the best alive.
    const effects = createEffects(element, { pace: 'kiln', seed: 7, sound: false });
    expect(effects.observe(
      runState({ pace: 'kiln', seed: 7, score: 500, pieces: 5 }),
      runState({ pace: 'kiln', seed: 7, phase: 'over', score: 500, pieces: 6 }),
    )).toEqual({ score: 500, best: 500 });
    expect(effects.readBest('kiln', 7)).toBe(500);
    store.set('arcade.cascade.v1.kiln.7', 'nan');
    expect(effects.readBest('kiln', 7)).toBe(500);
    store.set('arcade.cascade.v1.kiln.7', '-5');
    expect(effects.readBest('kiln', 7)).toBe(500);
    store.set('arcade.cascade.v1.kiln.7', '12.5');
    expect(effects.readBest('kiln', 7)).toBe(500);

    // Valid stored scores read straight back, including zero, and a key
    // nobody has played stays at zero. Records stay separate per key.
    stubStorage([['arcade.cascade.v1.kiln.9', '777'], ['arcade.cascade.v1.kiln.11', '0']]);
    expect(effects.readBest('kiln', 9)).toBe(777);
    expect(effects.readBest('kiln', 11)).toBe(0);
    expect(effects.readBest('kiln', 13)).toBe(0);
  });

  it('keeps scoring and result dispatch intact when audio is denied', () => {
    const element = document.createElement('div');
    stubStorage();
    const effects = createEffects(element, { pace: 'kiln', seed: 15, sound: true });
    const handle = lastHandle();
    handle.play.mockImplementation(() => { throw new Error('AudioContext denied'); });

    // The lock and the over both hit the denied context, and the result
    // still dispatches with the best recorded.
    expect(effects.observe(
      runState({ pace: 'kiln', seed: 15, score: 80, pieces: 1 }),
      runState({ pace: 'kiln', seed: 15, phase: 'over', score: 80, pieces: 2 }),
    )).toEqual({ score: 80, best: 80 });
    expect(playsOf(handle)).toEqual([['lock'], ['over']]);
  });

  it('delegates stop and dispose to the sound handle', () => {
    const element = document.createElement('div');
    stubStorage();
    const effects = createEffects(element, { pace: 'kiln', seed: 17, sound: true });
    const handle = lastHandle();

    effects.stop();
    expect(handle.stop).toHaveBeenCalledTimes(1);
    effects.dispose();
    expect(handle.dispose).toHaveBeenCalledTimes(1);
    expect(mountSound).toHaveBeenCalledTimes(1);
  });
});