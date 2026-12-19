import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The echo audit: mount and unmount the registered element a lot of times and
// make sure nothing pinned by a previous instance is still hanging around.
// Every listener, timer, animation frame and observer this code touches gets
// counted here; a leak shows up as a nonzero balance at the end. The test's
// own listeners are tracked and removed separately, so the production balance
// stays honest. Every add is matched against the remove that cancels it, so a
// removal aimed at the wrong target, type or handler cannot cancel a leak out
// the way an aggregate count can. The shared sound engine is watched through a
// counting AudioContext: with sound="false" coerced to false, not one context
// is ever built, even when a key reaches the unlock listeners.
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

describe('echo dispose audit', () => {
  let counts;
  let contexts;
  let closed;
  let testListeners;
  let frameClock;
  let queued;
  let nextId;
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

  /** Fires the single queued frame at the next 20 ms tick. */
  const pump = () => {
    const entry = queued.shift();
    expect(entry).toBeDefined();
    counts.raf -= 1;
    frameClock += 20;
    entry.callback(frameClock);
  };

  beforeEach(() => {
    counts = { listeners: 0, timeouts: 0, raf: 0, resizeObservers: 0, intersectionObservers: 0 };
    contexts = closed = 0;
    testListeners = 0;
    frameClock = 0;
    ledgerAdds = [];
    ledgerRemoves = [];
    queued = [];
    nextId = 1;
    originalGetContext = HTMLCanvasElement.prototype.getContext;

    originalAddEventListener = EventTarget.prototype.addEventListener;
    originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    const listeners = [];
    const capture = (options) => (typeof options === 'boolean' ? options : !!options?.capture);
    function find(target, type, handler, options) {
      return listeners.findIndex((entry) => entry.target === target && entry.type === type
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

    // One fake rAF queue stands in for the display: the audit fires the one
    // queued frame by hand, so every frame is driven explicitly and a frame
    // left pending at teardown is a leak the balance below names.
    originalRAF = globalThis.requestAnimationFrame;
    originalCAF = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = function (cb) {
      const id = nextId++;
      queued.push({ id, callback: cb });
      counts.raf += 1;
      return id;
    };
    globalThis.cancelAnimationFrame = function (id) {
      const index = queued.findIndex((entry) => entry.id === id);
      if (index < 0) return;
      queued.splice(index, 1);
      counts.raf -= 1;
    };

    OriginalResizeObserver = globalThis.ResizeObserver;
    OriginalIntersectionObserver = globalThis.IntersectionObserver;
    const observer = (key) => class {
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
    // minimal, a plain constructor, never an arrow, because it gets newed.
    OriginalAudioContext = globalThis.AudioContext;
    globalThis.AudioContext = function CountingAudioContext() {
      contexts += 1;
      return {
        state: 'suspended',
        resume: () => Promise.resolve(),
        close: async () => { closed++; },
      };
    };

    // The controller reads one monotonic clock: every frame the audit fires
    // lands on an exact multiple of 20 ms, so no pulse boundary or recovery
    // gap can depend on wall time.
    vi.spyOn(performance, 'now').mockImplementation(() => frameClock);
    document.body.replaceChildren();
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
    if (OriginalAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = OriginalAudioContext;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('unmounts fifty registered echo orchards without residue', async () => {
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
      el.setAttribute('name', 'echo');
      el.setAttribute('sound', 'false');
      const released = [];
      const watch = (target, type, handler) => {
        released.push(track(target, type, handler));
      };

      // The resolver is captured outside the executor, so the promise below
      // is already waiting when the element announces itself.
      let resolveReady;
      const ready = new Promise((resolve) => {
        resolveReady = resolve;
      });
      const states = [];
      watch(el, 'game-state', (event) => states.push(event.detail.state));
      watch(el, 'game-ready', () => {
        readyCount += 1;
        resolveReady();
      });
      document.body.appendChild(el);
      await ready;

      // The scoped orchard mounted inside the element, and the sound attribute
      // arrived as "false": even a key that reaches the shared engine's
      // capture unlock listener builds no audio context.
      const root = el.querySelector('.echo-root');
      expect(root).not.toBeNull();
      root.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true, cancelable: true }));
      expect(contexts).toBe(0);

      if (i === 49) {
        // The last cycle lifts the element out from under a countdown
        // dispatch, then spends the retained dispose a second time.
        const boundary = el.game;
        watch(el, 'game-state', (event) => {
          if (event.detail.state === 'countdown') el.remove();
        });
        root.querySelector('[data-action="play"]').click();
        expect(states).toEqual(['idle', 'countdown']);
        boundary.dispose();
        expect(states).toEqual(['idle', 'countdown']);
      } else {
        // Start, drive one frame of the chain, then suspend and unmount.
        root.querySelector('[data-action="play"]').click();
        expect(states).toEqual(['idle', 'countdown']);
        pump();
        expect(queued).toHaveLength(1);
        el.pause();
        expect(states).toEqual(['idle', 'countdown', 'paused']);
        expect(queued).toHaveLength(0);
        el.remove();
      }

      // The released element keeps none of the game's DOM.
      expect(el.querySelector('.echo-root')).toBeNull();
      for (const off of released) off();
      expect(counts).toEqual(baseline);
      // Every listener this cycle added finds its own removal again, so a
      // removal aimed at the wrong type, target or function cannot cancel a
      // leak out of the ledger.
      expectListenerLedger(`cycle ${i}`);
    }

    offResult();

    // Every add the whole audit recorded finds its own removal.
    expectListenerLedger('fifty echo orchards');

    // Fifty ready announcements, zero results, and no residue anywhere.
    expect(readyCount).toBe(50);
    expect(resultCount).toBe(0);
    expect(contexts).toBe(0);
    expect(closed).toBe(0);
    expect(document.querySelectorAll('arcade-game').length).toBe(0);
    expect(document.querySelectorAll('.echo-root').length).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(counts.timeouts).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.intersectionObservers).toBe(0);
    expect(counts.listeners).toBe(0);
    expect(testListeners).toBe(0);
  });

  it('mounts, plays and disposes when the canvas hands back no context and AudioContext is unavailable', async () => {
    // --- the canvas hands back no context and the audio constructor is gone
    HTMLCanvasElement.prototype.getContext = () => null;
    delete globalThis.AudioContext;

    await import('../src/arcade-game.js');

    const el = document.createElement('arcade-game');
    el.setAttribute('name', 'echo');
    el.setAttribute('sound', 'true');

    /** @type {Array<string>} Every phase the host heard, in order. */
    const states = [];
    // --- the resolver is captured outside the executor
    let resolveReady;
    const ready = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const offReady = track(el, 'game-ready', () => {
      resolveReady();
    });
    const offState = track(el, 'game-state', (event) => states.push(event.detail.state));
    document.body.appendChild(el);
    await ready;
    offReady();

    const game = el.game;
    const root = el.querySelector('.echo-root');
    expect(root).not.toBeNull();
    // --- the orchard is painted in SVG and never asks the box for a context,
    // so the dead getContext is inert here and no canvas is ever reserved
    expect(el.querySelector('canvas')).toBeNull();
    expect(states).toEqual(['idle']);

    // --- the run starts with no painter and no audio constructor
    root.querySelector('[data-action="play"]').click();
    expect(states).toEqual(['idle', 'countdown']);
    pump();
    expect(queued).toHaveLength(1);
    el.pause();
    expect(states).toEqual(['idle', 'countdown', 'paused']);
    expect(queued).toHaveLength(0);

    // --- a gesture reaches the dead audio constructor and stays quiet
    expect(() => el.dispatchEvent(new Event('pointerdown'))).not.toThrow();
    expect(() => el.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true, cancelable: true }),
    )).not.toThrow();

    // --- dispose leaves the ledger balanced and the page clean
    el.remove();
    game.dispose();
    offState();
    expect(el.querySelector('.echo-root')).toBeNull();
    expect(document.querySelectorAll('.echo-root').length).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.intersectionObservers).toBe(0);
    expect(counts.listeners).toBe(0);

    // --- late gestures find the guard closed and open no new listener
    const addsBefore = ledgerAdds.length;
    expect(() => {
      root.querySelector('[data-action="play"]').click();
      el.dispatchEvent(new Event('pointerdown'));
      el.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true, cancelable: true }));
    }).not.toThrow();
    expect(ledgerAdds.length).toBe(addsBefore);

    expectListenerLedger('degraded mount');
  });
});