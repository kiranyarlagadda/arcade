import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The audit: mount the real <arcade-game> cabinet with the apogee cartridge
// fifty times, tap it once, and pull it off the page before the next frame.
// Every listener, timer, animation frame, and observer this code touches gets
// counted here; a leak shows up as a nonzero balance at the end. The counter
// setup and restoration mirror test/dispose.test.js. On top of the counters
// a ledger matches each addEventListener against a removeEventListener with
// the same target, type and listener function, the way
// test/volley-dispose.test.js does, so a removal aimed at the wrong target,
// type or function can no longer cancel a leak out of the count.
describe('apogee dispose audit', () => {
  /** Every listener add and remove the wrapped prototype methods record. */
  let ledgerAdds = [];
  let ledgerRemoves = [];

  /**
   * Matches every recorded addEventListener against a removeEventListener
   * with the same target, type and listener function. An add with no
   * matching remove is a leak; a removal aimed at the wrong target, type or
   * function cannot cancel it out of the ledger the way an aggregate count
   * can.
   * @param {string} label names the cycle or scenario for the failure message
   * @param {Array<{target: EventTarget, type: string, listener: Function}>} owned
   *   registrations the test itself holds open across cycles; they are
   *   allowed to stay pending instead of failing the check
   */
  function expectListenerLedger(label, owned = []) {
    const pending = ledgerAdds.slice();
    const settle = (entry) => {
      const index = pending.findIndex((add) => add.target === entry.target
        && add.type === entry.type
        && add.listener === entry.listener);
      if (index >= 0) {
        pending.splice(index, 1);
      }
    };
    for (const remove of ledgerRemoves) {
      settle(remove);
    }
    for (const entry of owned) {
      settle(entry);
    }
    expect(pending, `unremoved listeners after ${label}`).toEqual([]);
  }

  let counts;
  let originalAddEventListener;
  let originalRemoveEventListener;
  let originalSetTimeout;
  let originalClearTimeout;
  let originalRAF;
  let originalCAF;
  let OriginalResizeObserver;
  let OriginalIntersectionObserver;
  let originalGetContext;
  let originalAudioContext;

  beforeEach(() => {
    counts = { listeners: 0, timeouts: 0, raf: 0, resizeObservers: 0, intersectionObservers: 0 };
    ledgerAdds = [];
    ledgerRemoves = [];

    originalAddEventListener = EventTarget.prototype.addEventListener;
    originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, ...rest) {
      counts.listeners++;
      ledgerAdds.push({ target: this, type, listener });
      return originalAddEventListener.apply(this, [type, listener, ...rest]);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, ...rest) {
      counts.listeners--;
      ledgerRemoves.push({ target: this, type, listener });
      return originalRemoveEventListener.apply(this, [type, listener, ...rest]);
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

    originalGetContext = HTMLCanvasElement.prototype.getContext;
    originalAudioContext = globalThis.AudioContext;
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
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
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
    // The test holds registrations open for the whole run: the result
    // listener on the document and each cycle's game-ready resolver. The
    // ledger subtracts exactly these; everything the cartridge adds must
    // still find its own removal.
    const ownedReady = [];
    document.addEventListener('game-result', onResult);
    const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;

    try {
      for (let i = 1; i <= 50; i += 1) {
        const el = document.createElement('arcade-game');
        el.setAttribute('name', 'apogee');
        if (i % 2 === 0) {
          el.setAttribute('sound', 'true');
        }
        let onReady;
        const ready = new Promise((resolve) => {
          onReady = resolve;
          el.addEventListener('game-ready', resolve, { once: true });
        });
        ownedReady.push({ target: el, type: 'game-ready', listener: onReady });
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
        // Element teardown may land a microtask or timer later; let the real
        // clock run it before the ledger judges the cycle.
        await new Promise((resolve) => originalSetTimeout(resolve, 0));
        // --- every listener this cycle added finds its own removal again,
        // so a removal aimed at the wrong type, target or function cannot
        // cancel a leak out of the ledger
        expectListenerLedger(`cycle ${i}`, [
          { target: document, type: 'game-result', listener: onResult },
          ...ownedReady,
        ]);
      }

      // Let any late frame or timer reach the real clock without touching
      // the audit counters, and confirm nothing remounts itself.
      await new Promise((resolve) => originalSetTimeout(resolve, 0));
      await new Promise((resolve) => originalSetTimeout(resolve, 0));
      expectListenerLedger('audit end', [
        { target: document, type: 'game-result', listener: onResult },
        ...ownedReady,
      ]);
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

  it('mounts, winds up and disposes when the canvas hands back no context and AudioContext is unavailable', async () => {
    // --- the two degraded preconditions, stated literally ---
    HTMLCanvasElement.prototype.getContext = () => null;
    delete globalThis.AudioContext;
    expect(globalThis.AudioContext).toBeUndefined();

    const { create } = await import('../src/games/apogee/index.js');

    const element = document.createElement('div');
    element.tabIndex = 0;
    document.body.append(element);

    /** every game-state the host publishes during the degraded run */
    const states = [];
    const onState = (event) => {
      states.push(event.detail);
    };
    element.addEventListener('game-state', onState);

    // --- pump frames by hand for this scenario, the way the volley gate
    // does, so the wake frame lands deterministically
    const queued = [];
    let nextId = 1;
    globalThis.requestAnimationFrame = (callback) => {
      const id = nextId++;
      queued.push({ id, callback });
      counts.raf++;
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      const index = queued.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        queued.splice(index, 1);
        counts.raf--;
      }
    };

    // --- a ResizeObserver whose observed boxes the test fires by hand, so
    // the painter actually runs against the missing context
    const observed = [];
    globalThis.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback;
      }
      observe() {
        counts.resizeObservers++;
        observed.push(this);
      }
      unobserve() {}
      disconnect() {
        counts.resizeObservers--;
      }
    };

    const game = create({ container: element, params: { sound: true }, element });

    // --- the mount survives a canvas that hands back no context: the
    // canvas, the receipt line and the scoped style all land, and the
    // canvas itself reports no context
    const canvas = element.querySelector('canvas');
    expect(canvas).not.toBeNull();
    expect(canvas.getContext('2d')).toBeNull();
    expect(element.querySelector('.apogee-receipt')).not.toBeNull();
    expect(element.classList.contains('apogee-host')).toBe(true);

    // --- a real size arrives and the painter runs against the null
    // context without throwing: the draw guard swallows the frame
    expect(observed).toHaveLength(1);
    observed[0].callback([{ contentRect: { width: 600, height: 400 } }]);
    expect(canvas.style.width).toBe('600px');
    expect(canvas.style.height).toBe('400px');

    // --- a primary tap winds the shift up even though no frame can ever
    // be painted and the unlock factory meets the dead constructor
    const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;
    expect(() => canvas.dispatchEvent(new PointerEventCtor('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
      button: 0,
      isPrimary: true,
    }))).not.toThrow();

    // --- the hand-pumped wake frame spends the queued edge: the shift
    // reaches orbit and the host sees running
    const entry = queued.shift();
    expect(entry).toBeDefined();
    counts.raf--;
    entry.callback(performance.now());
    expect(states).toEqual([{ state: 'running' }]);
    expect(queued).toHaveLength(1);

    // --- a focused space keydown still reaches the surface: the capture
    // unlock listener the real sound mount added tries the dead
    // constructor and stays quiet
    element.focus();
    expect(() => element.dispatchEvent(new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    }))).not.toThrow();

    // --- dispose leaves the ledger balanced and the page clean
    expect(() => game.dispose()).not.toThrow();
    expect(element.childElementCount).toBe(0);
    expect(element.classList.contains('apogee-host')).toBe(false);
    expect(queued).toHaveLength(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);

    // --- late gestures find the guard closed and open no new listener
    const addsBefore = ledgerAdds.length;
    expect(() => {
      canvas.dispatchEvent(new PointerEventCtor('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerType: 'touch',
        button: 0,
        isPrimary: true,
      }));
      element.dispatchEvent(new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      }));
    }).not.toThrow();
    expect(ledgerAdds.length).toBe(addsBefore);

    element.removeEventListener('game-state', onState);
    element.remove();
    expectListenerLedger('degraded mount');
  });
});