import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The audit: mount and unmount the element a lot of times and make sure
// nothing pinned by a previous instance is still hanging around. Every
// listener, timer, animation frame, and observer this code touches gets
// counted here; a leak shows up as a nonzero balance at the end. Every add
// is also matched against the remove that cancels it, so a removal aimed at
// the wrong target, type or handler cannot cancel a leak out the way an
// aggregate count can.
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

describe('aim dispose audit', () => {
  let counts;
  let originalGetContext;
  let originalAddEventListener;
  let originalRemoveEventListener;
  let originalSetTimeout;
  let originalClearTimeout;
  let originalRAF;
  let originalCAF;
  let OriginalResizeObserver;
  let OriginalIntersectionObserver;

  /** Register one of the test's own listeners and hand back its removal. */
  const track = (target, type, handler) => {
    target.addEventListener(type, handler);
    return () => target.removeEventListener(type, handler);
  };

  beforeEach(() => {
    counts = { listeners: 0, timeouts: 0, raf: 0, resizeObservers: 0, intersectionObservers: 0 };
    ledgerAdds = [];
    ledgerRemoves = [];
    originalGetContext = HTMLCanvasElement.prototype.getContext;
    document.body.replaceChildren();

    originalAddEventListener = EventTarget.prototype.addEventListener;
    originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    // Both wrappers feed the ledger and keep the aggregate tally, so a
    // removal aimed at the wrong target, type or handler cannot cancel a
    // leak out the way an aggregate count alone can.
    EventTarget.prototype.addEventListener = function (type, handler, options) {
      ledgerAdds.push({ target: this, type, listener: handler });
      counts.listeners++;
      return originalAddEventListener.call(this, type, handler, options);
    };
    EventTarget.prototype.removeEventListener = function (type, handler, options) {
      ledgerRemoves.push({ target: this, type, listener: handler });
      counts.listeners--;
      return originalRemoveEventListener.call(this, type, handler, options);
    };

    originalSetTimeout = globalThis.setTimeout;
    originalClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = function (...args) {
      counts.timeouts++;
      return originalSetTimeout.apply(this, args);
    };
    globalThis.clearTimeout = function (...args) {
      counts.timeouts--;
      return originalClearTimeout.apply(this, args);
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
    globalThis.ResizeObserver = class {
      observe() {
        counts.resizeObservers++;
      }
      unobserve() {}
      disconnect() {
        counts.resizeObservers--;
      }
    };
    globalThis.IntersectionObserver = class {
      observe() {
        counts.intersectionObservers++;
      }
      unobserve() {}
      disconnect() {
        counts.intersectionObservers--;
      }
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
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    document.body.replaceChildren();
  });

  it('leaves no outstanding listeners, timers, frames, or observers after 50 mount/unmount cycles', async () => {
    await import('../src/arcade-game.js');

    for (let i = 0; i < 50; i++) {
      const el = document.createElement('arcade-game');
      el.setAttribute('name', 'aim');
      // The resolver is captured outside the executor, so the promise below
      // is already waiting when the element announces itself.
      let resolveReady;
      const ready = new Promise((resolve) => {
        resolveReady = resolve;
      });
      const offReady = track(el, 'game-ready', resolveReady);
      document.body.appendChild(el);
      await ready;
      el.remove();
      offReady();
      // Every listener this cycle added finds its own removal again, so a
      // removal aimed at the wrong type, target or function cannot cancel a
      // leak out of the ledger.
      expectListenerLedger(`cycle ${i}`);
    }

    // Every add the whole audit recorded finds its own removal.
    expectListenerLedger('fifty aim mounts');

    expect(counts.timeouts).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.intersectionObservers).toBe(0);
    expect(counts.listeners).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
  });

  it('mounts, pauses and disposes when the canvas hands back no context and AudioContext is unavailable', async () => {
    // --- the canvas hands back no context and the audio constructor is gone
    let contextAttempts = 0;
    HTMLCanvasElement.prototype.getContext = () => {
      contextAttempts += 1;
      return null;
    };
    delete globalThis.AudioContext;

    await import('../src/arcade-game.js');

    const el = document.createElement('arcade-game');
    el.setAttribute('name', 'aim');
    el.setAttribute('sound', 'true');

    /** @type {Array<string>} Every phase the host heard, in order. */
    const states = [];
    // --- the resolver is captured outside the executor
    let resolveReady;
    const ready = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const offReady = track(el, 'game-ready', resolveReady);
    const offState = track(el, 'game-state', (event) => states.push(event.detail.state));
    document.body.appendChild(el);
    await ready;
    offReady();

    const game = el.game;
    const canvas = el.querySelector('canvas');
    // --- aim paints on a canvas, so the box is still there even though not
    // one context came back, and every draw call bails out on the null one
    expect(canvas).not.toBeNull();
    expect(contextAttempts).toBeGreaterThan(0);
    expect(states).toEqual(['idle']);

    // --- the run starts with no painter: the countdown queues one frame,
    // then the pause cancels it before the clock gets a chance to run it
    canvas.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(states).toEqual(['idle', 'countdown']);
    expect(counts.raf).toBe(1);
    el.pause();
    expect(states).toEqual(['idle', 'countdown', 'paused']);
    expect(counts.raf).toBe(0);

    // --- a gesture reaches the dead audio constructor and stays quiet
    expect(() => el.dispatchEvent(new Event('pointerdown'))).not.toThrow();
    expect(() => el.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true, cancelable: true }),
    )).not.toThrow();

    // --- dispose leaves the ledger balanced and the page clean, and the
    // retained game survives a second dispose
    el.remove();
    game.dispose();
    offState();
    expect(el.querySelector('canvas')).toBeNull();
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(counts.timeouts).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.intersectionObservers).toBe(0);
    expect(counts.listeners).toBe(0);

    // --- late gestures find the guard closed and open no new listener
    const addsBefore = ledgerAdds.length;
    expect(() => {
      canvas.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      el.dispatchEvent(new Event('pointerdown'));
      el.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true, cancelable: true }));
    }).not.toThrow();
    expect(ledgerAdds.length).toBe(addsBefore);

    expectListenerLedger('degraded mount');
  });
});
