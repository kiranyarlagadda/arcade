import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { create } from '../src/games/cascade/index.js';

// The direct-mount gate for CASCADE-11: one seeded run of nine centred
// slams, read entirely through the events the mount emits and the visible
// HUD it paints. Nothing here touches run internals — the deterministic
// clock, the empty storage and the event log are the only instruments.

const TICK_MS = 10;

/**
 * Build the deterministic frame driver the mount's clock rides on. Every
 * frame advances ten milliseconds of game time, so one repeated advance is
 * one tick however the browser would normally paint; the first frame after
 * a start is the baseline the clock spends no tick on.
 */
function stubFrames() {
  const state = { now: 0, pending: null, id: 0 };
  const original = {
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.requestAnimationFrame = (callback) => {
    state.id += 1;
    state.pending = callback;
    return state.id;
  };
  globalThis.cancelAnimationFrame = () => {
    state.pending = null;
  };
  /** Deliver one frame: ten milliseconds later, or nothing when none is armed. */
  function frame() {
    if (state.pending === null) return false;
    const callback = state.pending;
    state.pending = null;
    state.now += TICK_MS;
    callback(state.now);
    return true;
  }
  return { frame, restore() {
    globalThis.requestAnimationFrame = original.requestAnimationFrame;
    globalThis.cancelAnimationFrame = original.cancelAnimationFrame;
  } };
}

describe('cascade direct mount', () => {
  let frames;
  let hosts;
  let mounts;

  beforeEach(() => {
    const records = new Map();
    vi.stubGlobal('localStorage', {
      getItem: key => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: key => records.delete(key),
    });
    frames = stubFrames();
    hosts = [];
    mounts = [];
  });

  afterEach(() => {
    for (const game of mounts) game.dispose();
    for (const host of hosts) host.remove();
    frames.restore();
    vi.unstubAllGlobals();
  });

  /**
   * One mount over a fresh focusable host. The event log is attached before
   * create runs so the opening idle state is captured too, and the storage
   * key this scenario names starts empty whatever earlier tests recorded.
   */
  function mountGame(params) {
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.appendChild(host);
    hosts.push(host);
    const events = [];
    for (const type of ['game-state', 'game-result']) {
      host.addEventListener(type, (event) => events.push({ type, detail: event.detail }));
    }
    const game = create({ container: host, params, element: host });
    mounts.push(game);
    return { host, game, events };
  }

  /** One key tap as the separate keydown and keyup pair the gate requires. */
  function tap(host, code) {
    host.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    host.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  }

  /** Advance one tick of the deterministic clock; false when none is armed. */
  function tick() {
    return frames.frame();
  }

  /** Run `count` frames, each a repeated ten-millisecond advance. */
  function ticks(count) {
    for (let n = 0; n < count; n += 1) tick();
  }

  it('finishes nine centered slams with one result', () => {
    // Empty storage: the gate names its own record key and no other.
    window.localStorage.removeItem('arcade.cascade.v1.kiln.1');

    const { host, game, events } = mountGame({ pace: 'kiln', seed: 1, sound: false });

    // The mount opens idle, the host is focused, and Enter starts the run.
    expect(events.filter(e => e.type === 'game-state').map(event => event.detail.state)).toContain('idle');
    host.focus();
    tap(host, 'Enter');
    expect(events.at(-1).detail.state).toBe('running');

    // The baseline frame first: the clock spends no tick on it.
    tick();

    // Space on tick 1, then fresh taps on ticks 41 through 48.
    tap(host, 'Space');
    tick();
    ticks(39);
    for (let n = 0; n < 8; n += 1) {
      tap(host, 'Space');
      tick();
    }

    // The tenth piece finds the spawn blocked: the run is over.
    expect(events.filter(e => e.type === 'game-state').map(event => event.detail.state)).toEqual([
      'idle', 'running', 'results',
    ]);
    const results = events.filter((event) => event.type === 'game-result');
    expect(results).toHaveLength(1);
    expect(results[0].detail).toEqual({
      name: 'cascade',
      mode: 'kiln',
      stats: { score: 438, seams: 2, pieces: 9, maxChain: 2, level: 1, seed: 1 },
      best: 438,
    });
    expect(window.localStorage.getItem('arcade.cascade.v1.kiln.1')).toBe('438');

    // The visible HUD carries the same figures the result reports.
    const hud = host.textContent;
    expect(hud).toContain('SCORE 438');
    expect(hud).toContain('BEST 438');
    expect(hud).toContain('SEAMS 2');

    // Resume cannot replay the loss.
    game.resume();
    ticks(5);
    expect(events).toHaveLength(4);
    expect(host.textContent).toContain('SCORE 438');

    // Separately: a fresh run, paused manually mid-crack.
    game.restart();
    expect(events.at(-1).detail.state).toBe('running');
    tick();
    tap(host, 'Space');
    tick();
    ticks(4);

    tap(host, 'KeyP');
    const frozen = host.textContent;
    ticks(5);
    expect(host.textContent).toBe(frozen);

    // A host pause and resume ride over the manual pause without lifting it.
    game.pause();
    game.resume();
    game.setParams({ sound: true });
    ticks(3);
    expect(host.textContent).toBe(frozen);

    // P lifts the manual pause and the same crack finishes where it stopped.
    tap(host, 'KeyP');
    ticks(9);
    expect(host.textContent).toContain('SCORE 140');

    // A seed change resets the run to idle with a zero score.
    game.setParams({ seed: 2 });
    expect(events.at(-1).detail.state).toBe('idle');
    expect(host.textContent).toContain('SCORE 0');

    // Double dispose: every owned node is gone and the second call is inert.
    game.dispose();
    game.dispose();
    expect(host.childNodes.length).toBe(0);
  });
});