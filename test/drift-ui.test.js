import { describe, it, expect, vi, afterEach } from 'vitest';
import { create, meta } from '../src/games/drift/index.js';
import { COURSES, GATES } from '../src/games/drift/course.js';
import { newRun, step } from '../src/games/drift/rules.js';

/**
 * DRIFT-11 gate: one playable instance driven entirely through fake
 * requestAnimationFrame frames. The countdown credit freezes under a
 * manual pause through a host pause/resume cycle, and the offline
 * timeout settles exactly one result with zero storage writes and no
 * pending frames.
 */
describe('drift ui', () => {
  it('freezes countdown credit and settles one offline timeout', () => {
    // Fake rAF: every schedule lands in one map the test drains by hand.
    let nextId = 0;
    const scheduled = new Map();
    const request = vi.fn((callback) => {
      nextId += 1;
      scheduled.set(nextId, callback);
      return nextId;
    });
    const cancel = vi.fn((id) => {
      scheduled.delete(id);
    });
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);

    // happy-dom ships no window.localStorage: install the Map stand-in the
    // production store reads, and watch every write.
    const store = new Map();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: vi.fn((key, value) => {
          store.set(key, String(value));
        }),
        removeItem: (key) => {
          store.delete(key);
        },
      },
    });

    // Literal preconditions: no record on disk for either course.
    expect(store.size).toBe(0);
    expect(window.localStorage.getItem('arcade:drift:v1:wide')).toBeNull();

    const container = document.createElement('div');
    const element = document.createElement('div');
    document.body.append(container, element);

    const game = create({ container, params: {}, element });
    expect(meta.title).toBe('Dusk Drift');
    expect(meta.tags).toEqual(['racing', 'canvas']);

    const states = [];
    const results = [];
    element.addEventListener('game-state', (event) => states.push(event.detail.state));
    element.addEventListener('game-result', (event) => results.push(event.detail));

    // The idle scene is painted on first mount.
    const view = container.querySelector('.drift-view');
    expect(view).not.toBeNull();
    expect(view.querySelector('.drift-start').hidden).toBe(false);

    let now = 0;
    /** Drain every frame the host has scheduled, one callback per pass. */
    const flush = (timestamp) => {
      now = timestamp;
      const callbacks = Array.from(scheduled.values());
      scheduled.clear();
      for (const callback of callbacks) callback(now);
    };

    // Start at baseline 0: the first frame only establishes the timestamp.
    view.querySelector('[data-action="start"]').click();
    expect(states).toEqual(['countdown']);
    flush(0);
    expect(scheduled.size).toBe(1);

    // Jump to 500 ms: the clamped 100 ms delta buys exactly six steps.
    flush(500);
    expect(scheduled.size).toBe(1);

    // Fourteen 100 ms frames walk the remaining 84 countdown steps; the
    // race enters running on the last of them with zero running ticks.
    for (let i = 0; i < 14; i += 1) flush(600 + i * 100);
    expect(states).toEqual(['countdown', 'running']);
    expect(view.querySelector('.drift-clock').textContent).toBe('0:00.000');

    // Manual pause, then a host pause/resume cycle: still paused, and the
    // five seconds spent suspended cost nothing.
    view.querySelector('[data-action="pause"]').click();
    expect(states).toEqual(['countdown', 'running', 'paused']);
    game.pause();
    game.resume();
    expect(states).toEqual(['countdown', 'running', 'paused']);
    flush(6900);
    expect(states).toEqual(['countdown', 'running', 'paused']);
    expect(scheduled.size).toBe(0);

    // Manual resume re-establishes the baseline, then 1200 neutral 100 ms
    // frames drive the clock to the 7200-tick timeout.
    view.querySelector('[data-action="pause"]').click();
    expect(states).toEqual(['countdown', 'running', 'paused', 'running']);
    flush(7000);
    for (let i = 0; i < 1200; i += 1) flush(7100 + i * 100);
    expect(scheduled.size).toBe(0);

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      name: 'drift',
      mode: 'wide',
      stats: { time: 'DNF', medal: null, recoveries: 0 },
      best: null,
    });
    expect(states).toEqual(['countdown', 'running', 'paused', 'running', 'results']);
    expect(window.localStorage.setItem).not.toHaveBeenCalled();
    expect(store.size).toBe(0);

    game.dispose();
    expect(scheduled.size).toBe(0);
    expect(container.querySelector('.drift-view')).toBeNull();
  });

  // DRIFT-12 gate: the race driven entirely through the registered element.
  // The needle schedule comes from a separate pure replay run — the same
  // driver the records gate uses, never injected state — and the host's
  // countdown, tick cadence and result publishing carry it end to end.
  it('publishes one needle best through the registered element', async () => {
    await import('../src/arcade-game.js');

    // Fake rAF: every schedule lands in one map the test drains by hand.
    let nextId = 0;
    const scheduled = new Map();
    const request = vi.fn((callback) => {
      nextId += 1;
      scheduled.set(nextId, callback);
      return nextId;
    });
    const cancel = vi.fn((id) => {
      scheduled.delete(id);
    });
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);

    // happy-dom ships no window.localStorage: install the Map stand-in the
    // production store reads, and start from empty storage.
    const store = new Map();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: vi.fn((key, value) => {
          store.set(key, String(value));
        }),
        removeItem: (key) => {
          store.delete(key);
        },
      },
    });

    // Literal preconditions: no record on disk for the needle course.
    expect(store.size).toBe(0);
    expect(window.localStorage.getItem('arcade:drift:v1:needle')).toBeNull();

    // The replay: each tick aims at the owed gate centre — the bearing from
    // atan2 in degrees, the bearing-minus-heading error reduced into
    // [-180, 180) — and holds exactly the keys that steer it there.
    const schedule = [];
    let replay = newRun();
    for (let i = 0; i < 7200 && replay.outcome === 'live'; i += 1) {
      const gate = GATES[replay.next];
      const bearing = (Math.atan2(gate.y - replay.y, gate.x - replay.x) * 180) / Math.PI;
      let error = bearing - replay.h;
      while (error >= 180) error -= 360;
      while (error < -180) error += 360;
      const input = {
        left: error < -1,
        right: error > 1,
        slide: Math.abs(error) > 45,
        recover: false,
      };
      schedule.push(input);
      replay = step(replay, input, COURSES.needle);
    }
    expect(replay.ticks).toBe(1638);
    expect(replay.outcome).toBe('finish');
    expect(replay.splits).toEqual([145, 325, 545, 748, 991, 1211, 1396, 1638]);
    expect(schedule).toHaveLength(1638);

    const element = document.createElement('arcade-game');
    element.setAttribute('name', 'drift');
    element.setAttribute('course', 'needle');
    const ready = new Promise((resolve) => element.addEventListener('game-ready', resolve, { once: true }));
    document.body.appendChild(element);
    await ready;

    const root = element.querySelector('.drift-view');
    const states = [];
    const results = [];
    element.addEventListener('game-state', (event) => states.push(event.detail.state));
    element.addEventListener('game-result', (event) => results.push(event));

    let now = 0;
    /** Drain every frame the host has scheduled, one callback per pass. */
    const flush = (timestamp) => {
      now = timestamp;
      const callbacks = Array.from(scheduled.values());
      scheduled.clear();
      for (const callback of callbacks) callback(now);
    };

    // Held keys ride real key events on the scoped root, exactly as the
    // input hands hear them; only the codes that actually change move.
    const held = new Set();
    const hold = (input) => {
      const wanted = new Set();
      if (input.left) wanted.add('ArrowLeft');
      if (input.right) wanted.add('ArrowRight');
      if (input.slide) wanted.add('Space');
      for (const code of held) {
        if (!wanted.has(code)) {
          held.delete(code);
          root.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }));
        }
      }
      for (const code of wanted) {
        if (!held.has(code)) {
          held.add(code);
          root.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
        }
      }
    };

    // Start at baseline 0: the first frame only establishes the timestamp.
    // Fifteen 100 ms frames then walk the ninety countdown steps.
    root.querySelector('.drift-start').click();
    expect(states).toEqual(['countdown']);
    flush(0);
    expect(scheduled.size).toBe(1);
    for (let i = 0; i < 15; i += 1) flush(100 + i * 100);
    expect(states).toEqual(['countdown', 'running']);

    // One frame per race tick at integer timestamps: the accumulated credit
    // stays at exactly k consumed ticks with less than one step left, so the
    // keys held before frame k sample exactly tick k.
    for (let k = 1; k <= 1638; k += 1) {
      hold(schedule[k - 1]);
      flush(1500 + Math.ceil((1000 * k) / 60));
    }
    expect(scheduled.size).toBe(0);

    // One bubbling composed result, and the needle best persisted with it.
    expect(results).toHaveLength(1);
    expect(results[0].bubbles).toBe(true);
    expect(results[0].composed).toBe(true);
    expect(results[0].detail).toEqual({
      name: 'drift',
      mode: 'needle',
      stats: { time: '0:27.300', medal: 'gold', recoveries: 0 },
      best: '0:27.300',
    });
    expect(states).toEqual(['countdown', 'running', 'results']);
    expect(store.has('arcade:drift:v1:needle')).toBe(true);

    // Retry through the results panel, then hide and re-enable the ghost:
    // a non-course parameter applies live, so the retry is never reset.
    root.querySelector('.drift-results [data-action="start"]').click();
    expect(states).toEqual(['countdown', 'running', 'results', 'countdown']);
    /** Let the attribute watcher deliver its records. */
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
    element.setAttribute('ghost', 'false');
    await settle();
    element.setAttribute('ghost', 'true');
    await settle();
    expect(states).toEqual(['countdown', 'running', 'results', 'countdown']);
    // Nothing reset: the retry's frame is still armed and the countdown
    // keeps walking under the toggles.
    expect(scheduled.size).toBe(1);
    flush(28900);
    flush(29000);
    expect(states).toEqual(['countdown', 'running', 'results', 'countdown']);

    element.remove();
    expect(scheduled.size).toBe(0);
    expect(element.querySelector('.drift-view')).toBeNull();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.localStorage;
    document.body.innerHTML = '';
  });
});
it('ignores idle pause, returns focus to the host and discards stale frames', () => {
  let id = 0;
  const frames = new Map();
  vi.stubGlobal('requestAnimationFrame', cb => { frames.set(++id, cb); return id; });
  vi.stubGlobal('cancelAnimationFrame', key => frames.delete(key));
  const element = document.createElement('div');
  element.tabIndex = 0;
  document.body.append(element);
  const states = [];
  element.addEventListener('game-state', e => states.push(e.detail.state));
  const game = create({container: element, element, params: {}});
  const key = code => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {code, bubbles: true}));
  const start = element.querySelector('.drift-start');
  try {
    element.querySelector('[data-action=pause]').click();
    start.focus();
    start.click();
    expect.soft(states).toEqual(['countdown']);
    expect.soft(document.activeElement === element).toBe(true);
    game.restart();
    start.click();
    const stale = frames.get(id);
    game.restart();
    start.click();
    stale(5000);
    expect.soft(frames.size).toBe(1);
    const pending = id;
    key('Enter');
    expect(id).toBe(pending);
    key('KeyP');
    expect(states.at(-1)).toBe('paused');
    expect(element.querySelector('[data-action=pause]').textContent).toBe('Resume');
    expect(frames.size).toBe(0);
  } finally {
    game.dispose();
    element.remove();
    vi.unstubAllGlobals();
  }
});
