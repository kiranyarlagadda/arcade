import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The drift audit: mount and unmount the registered element a lot of times
// and make sure nothing pinned by a previous instance is still hanging
// around. Every listener, timer, animation frame, and observer this code
// touches gets counted here; a leak shows up as a nonzero balance at the
// end. The test's own listeners are tracked and removed separately, so the
// production balance stays honest. The shared sound engine is watched
// through a counting AudioContext: with sound="false" coerced to false, not
// one context is ever built, even when keys reach the unlock listeners.
describe('drift dispose audit', () => {
  let counts;
  let contexts;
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
    contexts = 0;
    testListeners = 0;

    originalAddEventListener = EventTarget.prototype.addEventListener;
    originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (...args) {
      counts.listeners++;
      return originalAddEventListener.apply(this, args);
    };
    EventTarget.prototype.removeEventListener = function (...args) {
      counts.listeners--;
      return originalRemoveEventListener.apply(this, args);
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
        close: () => Promise.resolve(),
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
  });

  it('unmounts fifty registered drift races without residue', async () => {
    await import('../src/arcade-game.js');

    let readyCount = 0;
    let resultCount = 0;
    const offResult = track(document, 'game-result', () => {
      resultCount += 1;
    });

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
    }

    offResult();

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
});