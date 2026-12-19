import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The audit: mount the real <arcade-game> cabinet with the apogee cartridge
// fifty times, tap it once, and pull it off the page before the next frame.
// Every listener, timer, animation frame, and observer this code touches gets
// counted here; a leak shows up as a nonzero balance at the end. The counter
// setup and restoration mirror test/dispose.test.js.
describe('apogee dispose audit', () => {
  let counts;
  let originalAddEventListener;
  let originalRemoveEventListener;
  let originalSetTimeout;
  let originalClearTimeout;
  let originalRAF;
  let originalCAF;
  let OriginalResizeObserver;
  let OriginalIntersectionObserver;

  beforeEach(() => {
    counts = { listeners: 0, timeouts: 0, raf: 0, resizeObservers: 0, intersectionObservers: 0 };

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
  });

  it('mounts apogee fifty times and releases every cabinet resource', async () => {
    const { GAMES, GAME_NAMES, GAME_INFO } = await import('../src/index.js');

    // --- Roster: exactly one apogee entry, reached lazily, with selector
    // copy matching the cartridge meta and the ticket's literal wording. ---
    expect(GAME_NAMES.filter((name) => name === 'apogee')).toEqual(['apogee']);
    expect(typeof GAMES.apogee).toBe('function');
    const apogee = await GAMES.apogee();
    expect(typeof apogee.create).toBe('function');
    expect(apogee.meta.title).toBe('Apogee');
    expect(apogee.meta.blurb).toBe('Time your release to scoop up orbital mail and stick the landing.');
    expect(apogee.meta.tags).toContain('reflex');
    expect(apogee.meta.params.sound.default).toBe(false);
    expect(GAME_INFO.apogee.title).toBe('Apogee');
    expect(GAME_INFO.apogee.tag).toBe('reflex');
    expect(GAME_INFO.apogee.blurb).toBe('Time your release to scoop up orbital mail and stick the landing.');

    // --- The fifty cycles. Odd cycles carry no sound attribute; even cycles
    // opt in with sound="true". An empty attribute coerces to the same
    // declared default, so either spelling runs the odd cycles silent. ---
    let readyCount = 0;
    let resultCount = 0;
    const onResult = () => {
      resultCount += 1;
    };
    document.addEventListener('game-result', onResult);
    const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;

    try {
      for (let i = 1; i <= 50; i += 1) {
        const el = document.createElement('arcade-game');
        el.setAttribute('name', 'apogee');
        if (i % 2 === 0) {
          el.setAttribute('sound', 'true');
        }
        const ready = new Promise((resolve) => el.addEventListener('game-ready', resolve, { once: true }));
        document.body.appendChild(el);
        await ready;
        readyCount += 1;

        // One primary tap on the canvas, then the cabinet leaves the page
        // before the next frame can run.
        const canvas = el.querySelector('canvas');
        expect(canvas).not.toBeNull();
        canvas.dispatchEvent(new PointerEventCtor('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerType: 'touch',
          button: 0,
          isPrimary: true,
        }));
        el.remove();
      }

      // Let any late frame or timer reach the real clock without touching
      // the audit counters, and confirm nothing remounts itself.
      await new Promise((resolve) => originalSetTimeout(resolve, 0));
      await new Promise((resolve) => originalSetTimeout(resolve, 0));
    } finally {
      document.removeEventListener('game-result', onResult);
    }

    expect(readyCount).toBe(50);
    expect(resultCount).toBe(0);
    expect(counts.listeners).toBe(0);
    expect(counts.timeouts).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(counts.intersectionObservers).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(document.querySelectorAll('arcade-game').length).toBe(0);
  });
});