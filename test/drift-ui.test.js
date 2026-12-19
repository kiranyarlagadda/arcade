import { describe, it, expect, vi, afterEach } from 'vitest';
import { create, meta } from '../src/games/drift/index.js';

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

  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.localStorage;
    document.body.innerHTML = '';
  });
});