import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The drift audit: mount and unmount the registered element a lot of times
// and make sure nothing pinned by a previous instance is still hanging
// around. Every listener, timer, animation frame, and observer this code
// touches gets counted here; a leak shows up as a nonzero balance at the
// end. The test's own listeners are tracked and removed separately, so the
// production balance stays honest. Every add is matched against the remove
// that cancels it, so a removal aimed at the wrong target, type or handler
// cannot cancel a leak out the way an aggregate count can. The shared sound
// engine is watched through a counting AudioContext: with sound="false"
// coerced to false, not one context is ever built, even when keys reach the
// unlock listeners.
/** Every listener add and remove the wrapped prototype methods record. */
let ledgerAdds = [];
let ledgerRemoves = [];

/**
 * Matches every recorded addEventListener against a removeEventListener with
 * the same target, type and listener function. An add with no matching remove
 * is a leak; a removal aimed at the wrong target, type or function cannot
 * cancel it out of the ledger the way an aggregate count can.
 * @param {string} label names the cycle or scenario for the failure message
 */
function expectListenerLedger(label) {
  const pending = ledgerAdds.slice();
  for (const remove of ledgerRemoves) {
    const index = pending.findIndex((entry) => entry.target === remove.target
      && entry.type === remove.type
      && entry.listener === remove.listener);
    if (index >= 0) {
      pending.splice(index, 1);
    }
  }
  expect(pending, `unremoved listeners after ${label}`).toEqual([]);
}

describe('drift dispose audit', () => {
  let counts;
  let contexts;
  let closed;
  let testListeners;
  let originalAddEventListener;
  let originalRemoveEventListener;
  let originalSetTimeout;
  let originalClearTimeout;
  let originalRAF;
  let originalCAF;
  let OriginalResizeObserver;
  let OriginalIntersectionObserver;
  let OriginalAudioContext;
  let originalGetContext;

  /** Register one of the test's own listeners, balanced separately. */
  const track = (target, type, handler) => {
    target.addEventListener(type, handler);
    testListeners += 1;
    return () => {
      target.removeEventListener(type, handler);
      testListeners -= 1;
    };
  };

  beforeEach(() => {
    counts = { listeners: 0, timeouts: 0, raf: 0, resizeObservers: 0, intersectionObservers: 0 };
    contexts = closed = 0;
    testListeners = 0;
    ledgerAdds = [];
    ledgerRemoves = [];
    originalGetContext = HTMLCanvasElement.prototype.getContext;

    originalAddEventListener = EventTarget.prototype.addEventListener;
    originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    const listeners = [];
    const capture = options => typeof options === 'boolean' ? options : !!options?.capture;
    function find(target, type, handler, options) {
      return listeners.findIndex(entry => entry.target === target && entry.type === type
        && entry.handler === handler && entry.capture === capture(options));
    }
    EventTarget.prototype.addEventListener = function (type, handler, options) {
      ledgerAdds.push({ target: this, type, listener: handler });
      if (find(this, type, handler, options) < 0) {
        listeners.push({ target: this, type, handler, capture: capture(options) });
      }
      counts.listeners = listeners.length;
      return originalAddEventListener.call(this, type, handler, options);
    };
    EventTarget.prototype.removeEventListener = function (type, handler, options) {
      ledgerRemoves.push({ target: this, type, listener: handler });
      const index = find(this, type, handler, options);
      if (index >= 0) listeners.splice(index, 1);
      counts.listeners = listeners.length;
      return originalRemoveEventListener.call(this, type, handler, options);
    };

    originalSetTimeout = globalThis.setTimeout;
    originalClearTimeout = globalThis.clearTimeout;
    const timers = new Set();
    globalThis.setTimeout = function (callback, ms, ...args) {
      const id = originalSetTimeout(() => {
        timers.delete(id);
        counts.timeouts = timers.size;
        callback(...args);
      }, ms);
      timers.add(id);
      counts.timeouts = timers.size;
      return id;
    };
    globalThis.clearTimeout = function (id) {
      timers.delete(id);
      counts.timeouts = timers.size;
      originalClearTimeout(id);
    };

    originalRAF = globalThis.requestAnimationFrame;
    originalCAF = globalThis.cancelAnimationFrame;
    let nextId = 1;
    const pending = new Map();
    globalThis.requestAnimationFrame = function (cb) {
      const id = nextId++;
      counts.raf++;
      const timer = originalSetTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        counts.raf--;
        cb(originalNow());
      }, 0);
      pending.set(id, timer);
      return id;
    };
    globalThis.cancelAnimationFrame = function (id) {
      if (!pending.has(id)) return;
      originalClearTimeout(pending.get(id));
      pending.delete(id);
      counts.raf--;
    };
    function originalNow() {
      return typeof performance !== 'undefined' ? performance.now() : Date.now();
    }

    OriginalResizeObserver = globalThis.ResizeObserver;
    OriginalIntersectionObserver = globalThis.IntersectionObserver;
    const observer = key => class {
      targets = new Set();
      observe(target) {
        if (!this.targets.has(target)) counts[key]++;
        this.targets.add(target);
      }
      unobserve(target) {
        if (this.targets.delete(target)) counts[key]--;
      }
      disconnect() {
        counts[key] -= this.targets.size;
        this.targets.clear();
      }
    };
    globalThis.ResizeObserver = observer('resizeObservers');
    globalThis.IntersectionObserver = observer('intersectionObservers');

    // happy-dom ships no AudioContext: install a counting constructor, so a
    // sound parameter coerced to true would show up as a built context. The
    // unlock path only ever touches state and resume, so the stub stays
    // minimal — a plain constructor, never an arrow, because it gets newed.
    OriginalAudioContext = globalThis.AudioContext;
    globalThis.AudioContext = function CountingAudioContext() {
      contexts += 1;
      return {
        state: 'suspended',
        resume: () => Promise.resolve(),
        close: async () => { closed++; },
      };
    };
  });

  afterEach(() => {
    EventTarget.prototype.addEventListener = originalAddEventListener;
    EventTarget.prototype.removeEventListener = originalRemoveEventListener;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    globalThis.requestAnimationFrame = originalRAF;
    globalThis.cancelAnimationFrame = originalCAF;
    globalThis.ResizeObserver = OriginalResizeObserver;
    globalThis.IntersectionObserver = OriginalIntersectionObserver;
    globalThis.AudioContext = OriginalAudioContext;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  it('unmounts fifty registered drift races without residue', async () => {
    await import('../src/arcade-game.js');

    let readyCount = 0;
    let resultCount = 0;
    const offResult = track(document, 'game-result', () => {
      resultCount += 1;
    });

    // Some DOMs implement document listeners outside EventTarget's prototype.
    const baseline = { ...counts };
    for (let i = 0; i < 50; i += 1) {
      const el = document.createElement('arcade-game');
      el.setAttribute('name', 'drift');
      el.setAttribute('sound', 'false');
      const released = [];
      const watch = (target, type, handler) => {
        released.push(track(target, type, handler));
      };

      const ready = new Promise((resolve) => {
        watch(el, 'game-ready', () => {
          readyCount += 1;
          resolve();
        });
      });
      document.body.appendChild(el);
      await ready;

      // The scoped view mounted inside the element, and the sound attribute
      // arrived as "false": even a key that reaches the shared engine's
      // capture unlock listener builds no audio context.
      const root = el.querySelector('.drift-view');
      expect(root).not.toBeNull();
      root.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true, cancelable: true }));
      expect(contexts).toBe(0);

      // Start, then change the course to needle: the reset lands on idle.
      root.querySelector('.drift-start').click();
      el.setAttribute('course', 'needle');
      await new Promise((resolve) => {
        watch(el, 'game-state', (event) => {
          if (event.detail.state === 'idle') resolve();
        });
      });

      // Retry, pause, and restart back to idle.
      root.querySelector('.drift-start').click();
      root.querySelector('[data-action="pause"]').click();
      root.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));

      if (i === 49) {
        // The last cycle lifts the element out from under a countdown
        // dispatch, then spends the retained dispose a second time.
        const boundary = el.game;
        watch(el, 'game-state', (event) => {
          if (event.detail.state === 'countdown') el.remove();
        });
        root.querySelector('.drift-start').click();
        boundary.dispose();
      } else {
        el.remove();
      }

      // The released element keeps none of the game's DOM.
      expect(el.querySelector('.drift-view')).toBeNull();
      for (const off of released) off();
      expect(counts).toEqual(baseline);
      // Every listener this cycle added finds its own removal again, so a
      // removal aimed at the wrong type, target or function cannot cancel a
      // leak out of the ledger.
      expectListenerLedger(`cycle ${i}`);
    }

    offResult();

    // Every add the whole audit recorded finds its own removal.
    expectListenerLedger('fifty drift races');

    // Fifty ready announcements, zero results, and no residue anywhere.
    expect(readyCount).toBe(50);
    expect(resultCount).toBe(0);
    expect(contexts).toBe(0);
    expect(document.querySelectorAll('arcade-game').length).toBe(0);
    expect(document.querySelectorAll('.drift-view').length).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(counts.timeouts).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.intersectionObservers).toBe(0);
    expect(counts.listeners).toBe(0);
    expect(testListeners).toBe(0);
  });

  it('closes an unlocked context once and releases its capture listeners', async () => {
    await import('../src/arcade-game.js');
    const el = document.createElement('arcade-game');
    el.setAttribute('name', 'drift');
    el.setAttribute('sound', 'true');
    let off;
    const ready = new Promise(resolve => { off = track(el, 'game-ready', resolve); });
    document.body.append(el);
    await ready;
    off();
    const game = el.game;
    el.dispatchEvent(new Event('pointerdown'));
    expect(contexts).toBe(1);
    el.remove();
    game.dispose();
    el.dispatchEvent(new Event('pointerdown'));
    expect(contexts).toBe(1);
    expect(closed).toBe(1);
    expect(counts.listeners).toBe(0);
    expectListenerLedger('unlocked context');
  });

  it('mounts, races and disposes when the canvas hands back no context and AudioContext is unavailable', async () => {
    // --- the canvas hands back no context and the audio constructor is gone
    HTMLCanvasElement.prototype.getContext = () => null;
    delete globalThis.AudioContext;

    await import('../src/arcade-game.js');

    const el = document.createElement('arcade-game');
    el.setAttribute('name', 'drift');
    el.setAttribute('sound', 'true');

    /** @type {Array<string>} Every phase the host heard, in order. */
    const states = [];
    let resolveReady;
    const ready = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const offReady = track(el, 'game-ready', () => {
      resolveReady();
    });
    const offState = track(el, 'game-state', (event) => {
      states.push(event.detail.state);
    });
    document.body.appendChild(el);
    await ready;
    offReady();

    const game = el.game;
    const root = el.querySelector('.drift-view');
    const canvas = root.querySelector('canvas');
    expect(root).not.toBeNull();
    // --- the field is still reserved and sized with no context to paint into
    expect(canvas).not.toBeNull();
    expect(() => game.resize(600, 400)).not.toThrow();
    expect(canvas.style.width).toBe('600px');
    expect(canvas.style.height).toBe('292px');

    // --- the race runs with no painter: start, pause, resume, restart
    root.querySelector('.drift-start').click();
    expect(states).toEqual(['countdown']);
    expect(root.querySelector('.drift-start').hidden).toBe(true);
    root.querySelector('[data-action="pause"]').click();
    expect(states).toEqual(['countdown', 'paused']);
    expect(root.querySelector('[data-action="pause"]').textContent).toBe('Resume');
    root.querySelector('[data-action="pause"]').click();
    expect(states).toEqual(['countdown', 'paused', 'countdown']);
    root.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
    expect(states).toEqual(['countdown', 'paused', 'countdown', 'idle']);
    expect(root.querySelector('.drift-start').hidden).toBe(false);

    // --- a gesture reaches the dead audio constructor and stays quiet
    expect(() => el.dispatchEvent(new Event('pointerdown'))).not.toThrow();
    expect(contexts).toBe(0);

    // --- dispose leaves the ledger balanced and the page clean
    el.remove();
    game.dispose();
    offState();
    expect(el.querySelector('.drift-view')).toBeNull();
    expect(document.querySelectorAll('.drift-view').length).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.listeners).toBe(0);

    // --- late gestures find the guard closed and open no new listener
    const addsBefore = ledgerAdds.length;
    expect(() => {
      root.querySelector('.drift-start').click();
      el.dispatchEvent(new Event('pointerdown'));
      root.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true, cancelable: true }));
    }).not.toThrow();
    expect(ledgerAdds.length).toBe(addsBefore);

    expectListenerLedger('degraded mount');
  });
});
