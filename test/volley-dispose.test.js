import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountSound } from '../src/audio/sound.js';
import { create, meta } from '../src/games/volley/index.js';
import { createView } from '../src/games/volley/render.js';

// The disposal audit drives the controller directly under happy-dom and
// counts every resource it touches, following the aim audit: the wrapper,
// the input adapter and the view must leave nothing behind. The controller's
// two seams are wrapped the same way the ui gate wraps them — the view keeps
// painting through a draw spy that records the production state each frame,
// and the shared sound mount is swapped for a recording handle — while the
// rules stay the real factory.
vi.mock('../src/games/volley/render.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createView: vi.fn((container) => {
      const view = actual.createView(container);
      return { ...view, draw: vi.fn(view.draw) };
    }),
  };
});

vi.mock('../src/audio/sound.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mountSound: vi.fn(actual.mountSound) };
});

const createViewSpy = vi.mocked(createView);
const mountSoundSpy = vi.mocked(mountSound);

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

/** The schema defaults the mounts start from, templated from meta.params. */
const PARAMS = {
  mode: meta.params.mode.default,
  level: meta.params.level.default,
  target: meta.params.target.default,
  sound: meta.params.sound.default,
};

/** A keydown carrying the repeat flag the adapter reads. */
function key(type, value, repeat = false) {
  const event = new KeyboardEvent(type, { key: value, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'repeat', { value: repeat });
  return event;
}

/** A pointer event carrying the id and client position the adapter reads. */
function pointer(type, id, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'clientY', { value: y });
  return event;
}

describe('volley disposal', () => {
  let counts;
  let originalAddEventListener;
  let originalRemoveEventListener;
  let originalSetTimeout;
  let originalClearTimeout;
  let originalRAF;
  let originalCAF;
  let OriginalResizeObserver;
  /** @type {Array<{ id: number, callback: (now: number) => void }>} */
  let queued;
  let nextId;
  let soundDisposals;
  let originalGetContext;
  let originalAudioContext;

  beforeEach(() => {
    counts = { listeners: 0, timeouts: 0, raf: 0, resizeObservers: 0 };
    soundDisposals = 0;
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

    originalGetContext = HTMLCanvasElement.prototype.getContext;
    originalAudioContext = globalThis.AudioContext;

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

    // One fake rAF queue stands in for the display: the gate pumps it by
    // hand at the timestamps it names, so every frame is driven explicitly.
    originalRAF = window.requestAnimationFrame;
    originalCAF = window.cancelAnimationFrame;
    queued = [];
    nextId = 1;
    window.requestAnimationFrame = (callback) => {
      const id = nextId++;
      queued.push({ id, callback });
      counts.raf++;
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      const index = queued.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        queued.splice(index, 1);
        counts.raf--;
      }
    };

    OriginalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe() {
        counts.resizeObservers++;
      }
      unobserve() {}
      disconnect() {
        counts.resizeObservers--;
      }
    };

    document.body.replaceChildren();
  });

  afterEach(() => {
    EventTarget.prototype.addEventListener = originalAddEventListener;
    EventTarget.prototype.removeEventListener = originalRemoveEventListener;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    window.requestAnimationFrame = originalRAF;
    window.cancelAnimationFrame = originalCAF;
    globalThis.ResizeObserver = OriginalResizeObserver;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    if (originalAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalAudioContext;
    }
    createViewSpy.mockRestore();
    mountSoundSpy.mockRestore();
    document.body.replaceChildren();
  });

  it('balances fifty mounts across overlapping pause reasons', () => {
    for (let cycle = 0; cycle < 50; cycle++) {
      // --- one container that already holds a sibling the mount must not
      // touch, and one focusable host that receives keys, pointers and events
      const container = document.createElement('div');
      const sibling = document.createElement('p');
      sibling.textContent = `sibling ${cycle}`;
      container.append(sibling);
      const element = document.createElement('div');
      element.tabIndex = 0;
      document.body.append(container, element);

      const captured = new Set();
      element.setPointerCapture = (id) => {
        captured.add(id);
      };
      element.releasePointerCapture = (id) => {
        captured.delete(id);
      };

      /** @type {Array<Record<string, unknown>>} */
      const states = [];
      const onState = (event) => {
        states.push(event.detail);
      };
      element.addEventListener('game-state', onState);

      // --- one recording handle per mount: the gate counts the disposals
      mountSoundSpy.mockImplementationOnce(() => ({
        unlock: () => {},
        play: () => {},
        drive: () => {},
        stop: () => {},
        setEnabled: () => {},
        dispose: () => {
          soundDisposals++;
        },
      }));

      const game = create({ container, params: PARAMS, element });
      const drawSpy = createViewSpy.mock.results.at(-1).value.draw;
      const canvas = container.querySelector('canvas');
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 400 });
      game.resize();

      // --- start: the serve chains one frame onto the fresh countdown
      container.querySelector('[data-action="serve"]').click();
      expect(queued).toHaveLength(1);

      // --- drive 0 then 50 ms: the first callback only anchors, then three
      // ticks land the countdown at 57
      const pump = (at) => {
        const entry = queued.shift();
        expect(entry).toBeDefined();
        counts.raf--;
        entry.callback(at);
      };
      pump(0);
      pump(50);
      expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(57);

      // --- capture pointer 9 on the court half
      element.dispatchEvent(pointer('pointerdown', 9, 300, 200));
      expect(captured.size).toBe(1);

      // --- press P, then call pause and resume: the manual pause stands, so
      // the phase the host sees is paused with no frames and no captures
      element.dispatchEvent(key('keydown', 'p'));
      game.pause();
      game.resume();
      expect([states.at(-1).state, queued.length, captured.size]).toEqual(['paused', 0, 0]);
      expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(57);

      // --- press P again: with both flags clear the next callback only
      // anchors, and the one after it lands three more ticks at countdown 54
      element.dispatchEvent(key('keydown', 'p'));
      const anchored = drawSpy.mock.calls.length;
      pump(5000);
      expect(drawSpy.mock.calls.length).toBe(anchored);
      pump(5050);
      expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(54);

      // --- dispose twice, then the saved callback finds the guard closed
      const stale = queued.at(-1);
      game.dispose();
      game.dispose();
      stale.callback(5100);
      expect(queued).toHaveLength(0);

      // --- only the sibling survives the mount, and the test's own listener
      // leaves the ledger behind too
      expect(container.firstElementChild).toBe(sibling);
      expect(sibling.textContent).toBe(`sibling ${cycle}`);
      expect(container.querySelector('canvas')).toBeNull();
      element.removeEventListener('game-state', onState);
      element.remove();
      container.remove();

      // --- every listener this cycle added finds its own removal again, so
      // a removal aimed at the wrong type, target or function cannot cancel
      // a leak out of the ledger
      expectListenerLedger(`cycle ${cycle}`);
    }

    expect(counts.listeners).toBe(0);
    expect(counts.timeouts).toBe(0);
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);
    expect(document.querySelectorAll('canvas').length).toBe(0);
    expect(soundDisposals).toBe(50);
  });

  it('mounts, plays and disposes when the canvas hands back no context and AudioContext is unavailable', () => {
    // --- the canvas context is missing and the audio constructor is gone
    HTMLCanvasElement.prototype.getContext = () => null;
    delete globalThis.AudioContext;

    const container = document.createElement('div');
    const element = document.createElement('div');
    element.tabIndex = 0;
    document.body.append(container, element);

    /** @type {Array<Record<string, unknown>>} */
    const states = [];
    const onState = (event) => {
      states.push(event.detail);
    };
    element.addEventListener('game-state', onState);

    const game = create({ container, params: PARAMS, element });
    const drawSpy = createViewSpy.mock.results.at(-1).value.draw;
    const canvas = container.querySelector('canvas');
    const soundButton = container.querySelector('[data-action="sound"]');
    const serveButton = container.querySelector('[data-action="serve"]');
    expect(canvas).not.toBeNull();
    expect(states.map((entry) => entry.state)).toEqual(['idle']);
    expect(soundButton.textContent).toBe('Off');
    expect(soundButton.getAttribute('aria-pressed')).toBe('false');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 400 });
    game.resize();

    // --- serve counts down even though no frame can ever be painted: the
    // lazy context lookup lands on null and the painter skips the frame
    serveButton.click();
    expect(queued).toHaveLength(1);
    const pump = (at) => {
      const entry = queued.shift();
      expect(entry).toBeDefined();
      counts.raf--;
      entry.callback(at);
    };
    pump(0);
    pump(50);
    expect(states.map((entry) => entry.state)).toEqual(['idle', 'countdown']);
    expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(57);

    // --- the sound button enables with the audio constructor gone: the
    // unlock factory throws into its own catch and the mount carries on
    expect(() => soundButton.click()).not.toThrow();
    expect(soundButton.textContent).toBe('On');
    expect(soundButton.getAttribute('aria-pressed')).toBe('true');

    // --- a keydown still reaches the surface: the capture unlock listener
    // the real sound mount added tries the dead constructor and stays quiet
    expect(() => element.dispatchEvent(key('keydown', 'p'))).not.toThrow();
    expect([states.at(-1).state, queued.length]).toEqual(['paused', 0]);

    // --- dispose leaves the ledger balanced and the page clean
    game.dispose();
    expect(queued).toHaveLength(0);
    expect(container.firstElementChild).toBeNull();
    expect(counts.raf).toBe(0);
    expect(counts.resizeObservers).toBe(0);

    // --- late gestures find the guard closed and open no new listener
    const addsBefore = ledgerAdds.length;
    expect(() => {
      serveButton.click();
      soundButton.click();
      element.dispatchEvent(key('keydown', 'p'));
    }).not.toThrow();
    expect(ledgerAdds.length).toBe(addsBefore);

    element.removeEventListener('game-state', onState);
    element.remove();
    container.remove();
    expectListenerLedger('degraded mount');
  });
});