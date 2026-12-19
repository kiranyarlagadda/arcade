import { expect, it, vi } from 'vitest';
import { bindInput } from '../src/games/undertow/input.js';
import { layout, mountView, viewModel } from '../src/games/undertow/render.js';
import { createSession } from '../src/games/undertow/session.js';
import { score } from '../src/audio/cues.js';
import * as soundEngine from '../src/audio/sound.js';
import { bindAudio, cueNames } from '../src/games/undertow/audio.js';
import { create } from '../src/games/undertow/index.js';

it('UNDERTOW-07 transfers the launch hold and restores older directions', () => {
  // A focusable test host and an empty pad: the binder installs the four
  // real buttons and their scoped styling, with no clock anywhere.
  const host = document.createElement('div');
  host.tabIndex = 0;
  const pad = document.createElement('div');
  document.body.append(host, pad);

  // Action spies: pressDown attempts the launch and reports success from
  // deck and receipt but never from wet; canSwim reports the wet phase.
  const phase = { name: 'deck' };
  const actions = {
    pressDown: vi.fn(() => phase.name !== 'wet'),
    canSwim: vi.fn(() => phase.name === 'wet'),
  };

  const input = bindInput(host, pad, actions);

  const keys = [...pad.querySelectorAll('button')];
  expect(keys.length).toBe(4);
  expect(pad.classList.contains('undertow-pad')).toBe(true);
  expect(keys.map((b) => b.getAttribute('aria-label'))).toEqual(['Up', 'Down', 'Left', 'Right']);
  expect(keys.map((b) => b.dataset.dir)).toEqual(['U', 'D', 'L', 'R']);

  const left = pad.querySelector('button[data-dir="L"]');
  const right = pad.querySelector('button[data-dir="R"]');
  for (const b of keys) {
    b.setPointerCapture = vi.fn();
    b.releasePointerCapture = vi.fn();
  }

  const pointer = (type, target, id) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    e.pointerId = id;
    target.dispatchEvent(e);
  };
  const key = (type, code, repeat = false) => {
    host.dispatchEvent(new KeyboardEvent(type, { code, repeat, bubbles: true, cancelable: true }));
  };

  // Focused-host precondition for every keyboard stroke below.
  host.focus();

  // Down held from deck launches exactly once; the auto-repeat is ignored
  // and the forced tick one commits the launch stroke without a take.
  key('keydown', 'ArrowDown');
  expect(actions.pressDown).toHaveBeenCalledTimes(1);
  key('keydown', 'ArrowDown', true);
  expect(input.take()).toBe('D');
  expect(actions.pressDown).toHaveBeenCalledTimes(1);

  phase.name = 'wet';

  // Pointer 7 holds Left; pointer 8 taps Right and releases while the
  // newest press stays buffered. Consecutive takes yield R then L.
  const focusSpy = vi.spyOn(host, 'focus');
  pointer('pointerdown', left, 7);
  expect(focusSpy).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(host);
  expect(left.setPointerCapture).toHaveBeenCalledWith(7);
  pointer('pointerdown', right, 8);
  expect(right.setPointerCapture).toHaveBeenCalledWith(8);
  pointer('pointerup', right, 8);
  expect(right.releasePointerCapture).toHaveBeenCalledWith(8);
  expect(input.take()).toBe('R');
  expect(input.take()).toBe('L');

  // Cancelling pointer 7 drops its Left; the still-held Down restores.
  pointer('pointercancel', left, 7);
  expect(left.releasePointerCapture).toHaveBeenCalledWith(7);
  expect(input.take()).toBe('D');

  // Releasing Down leaves a wait.
  key('keyup', 'ArrowDown');
  expect(input.take()).toBe('.');

  // Relaunch from receipt: pointer 7 is still depressed when a fresh Down
  // launches, so the transition clears the older sources and the buffered
  // Left before installing the hold. The release before forced tick one
  // removes the hold but cannot undo the launch: forced D, then wait.
  pointer('pointerdown', left, 7);
  phase.name = 'receipt';
  key('keydown', 'ArrowDown');
  expect(actions.pressDown).toHaveBeenCalledTimes(2);
  expect(input.take()).toBe('D');
  pointer('pointerup', left, 7);
  key('keyup', 'ArrowDown');
  expect(input.take()).toBe('.');

  // A repeat alone never advances the receipt.
  key('keydown', 'ArrowDown', true);
  expect(actions.pressDown).toHaveBeenCalledTimes(2);
  expect(input.take()).toBe('.');

  // Keyboard button activation lands one synthetic tap.
  phase.name = 'wet';
  right.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
  expect(input.take()).toBe('R');
  expect(input.take()).toBe('.');

  // A compatibility click is not a duplicate stroke.
  left.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  expect(input.take()).toBe('.');

  // WASD maps on the focused host.
  key('keydown', 'KeyD');
  expect(input.take()).toBe('R');
  key('keyup', 'KeyD');
  expect(input.take()).toBe('.');

  // Only handled keys suppress their default.
  const pauseKey = new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true, cancelable: true });
  host.dispatchEvent(pauseKey);
  expect(pauseKey.defaultPrevented).toBe(false);
  const leftKey = new KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true, cancelable: true });
  host.dispatchEvent(leftKey);
  expect(leftKey.defaultPrevented).toBe(true);
  key('keyup', 'ArrowLeft');

  // Blur and an explicit clear both drop held and buffered strokes.
  key('keydown', 'ArrowLeft');
  host.dispatchEvent(new Event('blur'));
  expect(input.take()).toBe('.');
  key('keydown', 'ArrowRight');
  input.clear();
  expect(input.take()).toBe('.');

  // An unexpected lost capture cancels only while held.
  pointer('pointerdown', right, 10);
  const lost = new Event('lostpointercapture', { bubbles: true });
  lost.pointerId = 10;
  right.dispatchEvent(lost);
  expect(input.take()).toBe('.');
  pointer('pointerup', right, 10);

  // Dispose releases the live capture, removes the listeners and the
  // owned buttons.
  pointer('pointerdown', left, 9);
  expect(left.setPointerCapture).toHaveBeenCalledWith(9);
  input.dispose();
  expect(left.releasePointerCapture).toHaveBeenCalledWith(9);
  key('keydown', 'ArrowDown');
  expect(actions.pressDown).toHaveBeenCalledTimes(2);
  expect(pad.querySelectorAll('button').length).toBe(0);
});

it('UNDERTOW-09 forecasts the next reversal and inclusive return warning', () => {
  // The narrow layout at 320x213 with a device pixel ratio of 3: the
  // chart square takes the 162 px side, an 18 px cell and, with the
  // ratio capped at 2, a 324x324 backing store.
  const lay = layout(320, 213, 3);
  expect(lay.side).toBe(162);
  expect(lay.cell).toBe(18);
  expect(lay.width).toBe(324);
  expect(lay.height).toBe(324);

  // A frozen Glass snapshot six strokes into dive one: cell 46 with
  // 42, 53 and 46 held, six strokes completed and air 23.
  const sixDown = Object.freeze({
    phase: 'wet',
    dive: 1,
    x: 4,
    y: 6,
    tick: 6,
    air: 23,
    taken: 7,
    bank: 0,
    landed: 0,
    returns: 0,
    lastAward: 0,
  });

  const seen = viewModel(sixDown);
  expect(seen.cargo).toBe(200);
  expect(seen.remaining).toBe(4);
  expect(seen.minUp).toBe(6);
  expect(seen.forecast).toEqual({ inTicks: 3, upper: -1, deep: 1 });
  expect(seen.warning).toBe(false);
  expect(seen.drain).toBe(true);

  // The return warning is inclusive: air 10 against MIN UP 6 warns,
  // air 11 clears it.
  expect(viewModel({ ...sixDown, air: 10 }).warning).toBe(true);
  expect(viewModel({ ...sixDown, air: 11 }).warning).toBe(false);

  // A stand-in 2d context so the canvas spy records the paint without
  // a real canvas backend.
  const ctx = new Proxy(
    {},
    {
      get(target, prop) {
        if (typeof prop !== 'string') return undefined;
        if (!(prop in target)) target[prop] = () => {};
        return target[prop];
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    },
  );
  const contextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);

  const container = document.createElement('div');
  document.body.append(container);
  try {
    const view = mountView(container);
    view.resize(320, 213, 3);

    // The square canvas backs at twice the 162 px side under the
    // capped DPR.
    const canvas = container.querySelector('canvas');
    expect(canvas.width).toBe(324);
    expect(canvas.height).toBe(324);

    // Rendering the same record twice announces the catch exactly once.
    view.render(sixDown);
    view.render(sixDown);
    const live = container.querySelector('.undertow-live');
    expect(live.children.length).toBe(1);
    expect(live.children[0].textContent).toBe('Caught 42, 53, 46');

    // The instruments read the snapshot: cargo 200, four animals
    // left, the pressurize marker from two chambers held and MIN UP 6
    // with no return warning.
    expect(container.querySelector('.undertow-cargo').textContent).toBe('Cargo 200');
    expect(container.querySelector('.undertow-remaining').textContent).toBe('4 left');
    expect(container.querySelector('.undertow-marker').textContent).toBe('−3 AIR');
    expect(container.querySelector('.undertow-hatch').textContent).toBe('MIN UP 6');

    // Air 10 hatches the gauge with RETURN; air 11 clears it.
    view.render({ ...sixDown, air: 10 });
    expect(container.querySelector('.undertow-hatch').textContent).toBe('MIN UP 6 · RETURN');
    view.render({ ...sixDown, air: 11 });
    expect(container.querySelector('.undertow-hatch').textContent).toBe('MIN UP 6');

    view.dispose();
    expect(container.querySelector('.undertow-view')).toBe(null);
  } finally {
    contextSpy.mockRestore();
    container.remove();
  }
});

it('UNDERTOW-08 preserves partial beats through overlapping pauses', () => {
  // A fake clock and frame pump stand in for the browser: performance.now
  // reads the stubbed clock, rAF queues each callback by handle and the
  // test delivers frames itself, so a stale callback can be invoked by
  // hand after a restart.
  let clock = 0;
  let handles = 0;
  const queue = new Map();
  const realNow = globalThis.performance.now;
  const realRaf = globalThis.requestAnimationFrame;
  const realCancel = globalThis.cancelAnimationFrame;
  globalThis.performance.now = () => clock;
  globalThis.requestAnimationFrame = (callback) => {
    handles += 1;
    queue.set(handles, callback);
    return handles;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    queue.delete(handle);
  };
  const deliver = () => {
    const due = [...queue.values()];
    queue.clear();
    for (const callback of due) callback(clock);
  };
  const advance = (ms) => {
    clock += ms;
    deliver();
  };

  try {
    const read = vi.fn(() => 'R');
    const clear = vi.fn();
    const publish = vi.fn();
    const session = createSession({ read, clear, publish });

    // Launch at 0 with read returning R: the deck record yields to a wet
    // one, the clock seeds at zero, controls clear once and exactly one
    // frame is pending. A wet session refuses a second launch.
    expect(session.pressDown()).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].phase).toBe('deck');
    expect(publish.mock.calls[0][1].phase).toBe('wet');
    expect(publish.mock.calls[0][2]).toBe('running');
    expect(session.getState().phase).toBe('wet');
    expect(session.getState().tick).toBe(0);
    expect(session.getState().air).toBe(32);
    expect(session.status()).toBe('running');
    expect(session.canSwim()).toBe(true);
    expect(session.pressDown()).toBe(false);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(queue.size).toBe(1);

    // Frame at 2000, then four 100 ms increments: every delta clamps to
    // 100 ms, so the accumulator holds 500 ms and no tick is due yet. The
    // 500 ms remainder is inferred below, where the first frame after the
    // pauses is exactly the one that completes the tick.
    clock = 2000;
    deliver();
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    expect(session.getState().tick).toBe(0);
    expect(session.getState().air).toBe(32);
    expect(queue.size).toBe(1);

    // Toggle manual, pause the host, resume the host: the flags stack, the
    // frozen session stays paused, the pending frame is cancelled and only
    // the status change publishes. A suspended session refuses pressDown.
    session.togglePause();
    expect(session.status()).toBe('paused');
    expect(session.canSwim()).toBe(false);
    expect(queue.size).toBe(0);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][2]).toBe('paused');
    session.pause();
    expect(session.status()).toBe('paused');
    expect(session.pressDown()).toBe(false);
    session.resume();
    expect(session.status()).toBe('paused');
    expect(publish).toHaveBeenCalledTimes(2);

    // Advance 5000 ms while frozen: zero frames run and nothing moves.
    advance(5000);
    expect(session.status()).toBe('paused');
    expect(queue.size).toBe(0);
    expect(session.getState().tick).toBe(0);
    expect(session.getState().air).toBe(32);

    // Unpause and advance 100: the preserved 500 ms completes the first
    // tick at cell 41 with air 31, and the forced launch stroke commits
    // without read ever being called.
    session.togglePause();
    expect(session.status()).toBe('running');
    expect(session.canSwim()).toBe(true);
    expect(publish).toHaveBeenCalledTimes(3);
    expect(publish.mock.calls[2][2]).toBe('running');
    advance(100);
    expect(session.getState().x).toBe(4);
    expect(session.getState().y).toBe(1);
    expect(session.getState().tick).toBe(1);
    expect(session.getState().air).toBe(31);
    expect(read).toHaveBeenCalledTimes(0);
    expect(publish).toHaveBeenCalledTimes(4);
    expect(publish.mock.calls[3][2]).toBe('running');
    expect(publish.mock.calls[3][3]).toBe('D');

    // Six more 100 ms frames: the second tick comes due on the sixth and
    // takes the scripted R to cell 51 with air 30; read ran exactly once.
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    expect(session.getState().x).toBe(5);
    expect(session.getState().y).toBe(1);
    expect(session.getState().tick).toBe(2);
    expect(session.getState().air).toBe(30);
    expect(read).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(5);
    expect(publish.mock.calls[4][3]).toBe('R');

    // A duplicate resume leaves the one pending frame in place and adds
    // nothing else.
    session.resume();
    expect(queue.size).toBe(1);
    expect(publish).toHaveBeenCalledTimes(5);

    // Restart clears the manual flag and the record back to the deck at a
    // full tank; the stale frame callback from before the restart is inert
    // and schedules nothing.
    const [stale] = queue.values();
    session.restart();
    expect(session.getState().phase).toBe('deck');
    expect(session.getState().air).toBe(32);
    expect(session.status()).toBe('idle');
    expect(queue.size).toBe(0);
    expect(clear).toHaveBeenCalledTimes(4);
    expect(publish).toHaveBeenCalledTimes(6);
    expect(publish.mock.calls[5][0].phase).toBe('wet');
    expect(publish.mock.calls[5][1].phase).toBe('deck');
    expect(publish.mock.calls[5][2]).toBe('idle');
    stale(clock);
    expect(session.getState().phase).toBe('deck');
    expect(session.getState().air).toBe(32);
    expect(queue.size).toBe(0);
  } finally {
    globalThis.performance.now = realNow;
    globalThis.requestAnimationFrame = realRaf;
    globalThis.cancelAnimationFrame = realCancel;
  }
});

it('UNDERTOW-10 orders shared pulse catch and terminal cues once', () => {
  // A detached stand-in for the arcade element: the mount is spied, so no
  // real engine, audio context or unlock listener ever attaches here.
  const element = document.createElement('div');
  document.body.append(element);

  // A fake handle stands in for the shared engine: it records every play
  // call and every forwarded control, and mountSound is spied so this one
  // handle is what the bound instance receives.
  const handle = {
    play: vi.fn(),
    setEnabled: vi.fn(),
    unlock: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  const mountSpy = vi.spyOn(soundEngine, 'mountSound').mockReturnValue(handle);

  // Frozen Glass records stating every identifier the scenarios name: the
  // deck record and its launch, the six strokes of D⁶ with the drifted
  // columns, the pulse ticks and the third catch's surcharge baked in, the
  // tick-5 fork that drowns, that same fork with one extra air mark that
  // survives its surcharge, and the DU that settles the first receipt.
  const deck = Object.freeze({ phase: 'deck', dive: 1, x: 4, y: 0, tick: 0, air: 32, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const launched = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 0, tick: 0, air: 32, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const down1 = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 1, tick: 1, air: 31, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const down2 = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 2, tick: 2, air: 30, taken: 1, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const down3 = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 3, tick: 3, air: 29, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const down4 = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 4, tick: 4, air: 28, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const down5 = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 27, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const down6 = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 6, tick: 6, air: 23, taken: 7, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const fork = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 4, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const drowned = Object.freeze({ phase: 'lost', dive: 1, x: 4, y: 6, tick: 6, air: 0, taken: 7, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const forkFive = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 5, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const survived = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 6, tick: 6, air: 1, taken: 7, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const receipt = Object.freeze({ phase: 'receipt', dive: 1, x: 4, y: 0, tick: 2, air: 30, taken: 0, bank: 0, landed: 0, returns: 1, lastAward: 0 });

  try {
    // The adapter mounts the shared engine once for the instance and
    // starts disabled because the params carry sound false.
    const audio = bindAudio(element, { sound: false });
    expect(mountSpy).toHaveBeenCalledTimes(1);
    expect(mountSpy.mock.calls[0]).toEqual([element, 'undertow', false]);

    // The sound toggle enables the engine, then the gesture unlocks it.
    audio.setEnabled(true);
    expect(handle.setEnabled).toHaveBeenCalledWith(true);
    audio.unlock();
    expect(handle.unlock).toHaveBeenCalledTimes(1);

    // The launch earns nothing.
    expect(cueNames(deck, launched)).toEqual([]);

    // Driving Glass D⁶ through the adapter orders the cues exactly once:
    // pearl, pulse, fan, pulse, eel.
    const drive = [launched, down1, down2, down3, down4, down5, down6];
    for (let i = 0; i < drive.length - 1; i += 1) audio.transition(drive[i], drive[i + 1]);
    expect(handle.play.mock.calls.map(([name]) => name)).toEqual(['pearl', 'pulse', 'fan', 'pulse', 'eel']);

    // The pulse leads the species cue on the drifted tick.
    expect(cueNames(down2, down3)).toEqual(['pulse', 'fan']);

    // The fork drowns after the surcharge: pulse, eel, loss.
    handle.play.mockClear();
    audio.transition(fork, drowned);
    expect(handle.play.mock.calls.map(([name]) => name)).toEqual(['pulse', 'eel', 'loss']);

    // Loss stays reserved for drowning: the same fork with air five
    // survives its surcharge and earns no loss.
    expect(cueNames(forkFive, survived)).toEqual(['pulse', 'eel']);

    // A separate DU banks exactly once: the five receipt redraws are inert.
    handle.play.mockClear();
    audio.transition(launched, down1);
    audio.transition(down1, receipt);
    for (let i = 0; i < 5; i += 1) audio.transition(receipt, receipt);
    expect(handle.play.mock.calls.map(([name]) => name)).toEqual(['bank']);

    // The shared score already carries the bank triad: pitches 330, 415
    // and 494 at 0, 100 and 200 milliseconds.
    const bank = score('undertow', 'bank');
    expect(bank.map((note) => note.hz)).toEqual([330, 415, 494]);
    expect(bank.map((note) => note.delay)).toEqual([0, 100, 200]);

    // Disabled audio may still receive play calls; the shared engine
    // keeps them silent.
    handle.play.mockClear();
    audio.setEnabled(false);
    expect(handle.setEnabled).toHaveBeenLastCalledWith(false);
    audio.transition(fork, drowned);
    expect(handle.play.mock.calls.map(([name]) => name)).toEqual(['pulse', 'eel', 'loss']);

    // Stop, then dispose twice through the guarded wrapper: exactly one
    // underlying dispose.
    audio.stop();
    expect(handle.stop).toHaveBeenCalledTimes(1);
    audio.dispose();
    audio.dispose();
    expect(handle.dispose).toHaveBeenCalledTimes(1);
  } finally {
    mountSpy.mockRestore();
    element.remove();
  }
});

it('UNDERTOW-11 emits one loss after a stationary receipt and blocked storage', () => {
  // A fake clock and frame pump stand in for the browser: performance.now
  // reads the stubbed clock, rAF queues each callback by handle and the
  // test delivers frames itself, so six 100 ms frames credit exactly one
  // 600 ms tick and a stale callback can be invoked by hand.
  let clock = 0;
  let handles = 0;
  const queue = new Map();
  const realNow = globalThis.performance.now;
  const realRaf = globalThis.requestAnimationFrame;
  const realCancel = globalThis.cancelAnimationFrame;
  globalThis.performance.now = () => clock;
  globalThis.requestAnimationFrame = (callback) => {
    handles += 1;
    queue.set(handles, callback);
    return handles;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    queue.delete(handle);
  };
  const deliver = () => {
    const due = [...queue.values()];
    queue.clear();
    for (const callback of due) callback(clock);
  };
  const advance = (ms) => {
    clock += ms;
    deliver();
  };

  // The host blocks storage outright: every read and write throws, and
  // the cartridge must fall back to its private memory record starting
  // from a fresh zero.
  const getItem = vi.fn(() => {
    throw new Error('storage blocked');
  });
  const setItem = vi.fn(() => {
    throw new Error('storage blocked');
  });
  const storage = { getItem, setItem, removeItem: vi.fn() };
  const realWindowStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const realGlobalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

  // One fake ResizeObserver stands in for the browser's: the cartridge
  // owns exactly one, measures the container and disconnects on dispose.
  let observers = 0;
  let disconnects = 0;
  let observedTarget = null;
  let deliverResize = null;
  class FakeResizeObserver {
    constructor(callback) {
      observers += 1;
      deliverResize = callback;
    }
    observe(target) {
      observedTarget = target;
    }
    disconnect() {
      disconnects += 1;
    }
  }
  const realObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: FakeResizeObserver,
  });

  const element = document.createElement('div');
  element.tabIndex = 0;
  const container = document.createElement('div');
  element.append(container);
  document.body.append(element);

  const states = [];
  const results = [];
  element.addEventListener('game-state', (event) => states.push(event.detail.state));
  element.addEventListener('game-result', (event) => results.push(event.detail));

  const key = (type, code, repeat = false) => {
    element.dispatchEvent(
      new KeyboardEvent(type, { code, repeat, bubbles: true, cancelable: true }),
    );
  };
  const bankText = () => container.querySelector('.undertow-bank').textContent;

  // happy-dom ships no canvas backend: a null 2d context keeps the
  // view's paint deterministic while this gate drives events.
  const contextSpy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(null);

  try {
    // Focus the host before any stroke: the binder reads keys on the
    // focused host only.
    element.focus();

    const game = create({ container, params: { sound: false }, element });

    // The mount announces itself idle before anything else happens, and
    // the cartridge observes the container through its one observer.
    expect(states).toEqual(['idle']);
    expect(observers).toBe(1);
    expect(observedTarget).toBe(container);

    // DDDUUULU with real key edges: every stroke is a keydown/keyup pair
    // followed by six 100 ms frames, so the eight strokes commit eight
    // ticks and the eighth lands the first haul through the slit.
    const stroke = (code) => {
      key('keydown', code);
      key('keyup', code);
      for (let i = 0; i < 6; i += 1) advance(100);
    };
    for (const code of [
      'ArrowDown',
      'ArrowDown',
      'ArrowDown',
      'ArrowUp',
      'ArrowUp',
      'ArrowUp',
      'ArrowLeft',
      'ArrowUp',
    ]) {
      stroke(code);
    }
    expect(states).toEqual(['idle', 'running', 'idle']);
    expect(bankText()).toBe('Bank 128');

    // The receipt stays up: twenty repeated Down keydowns while held and
    // a resize through the observer leave the haul and the status alone.
    for (let i = 0; i < 20; i += 1) key('keydown', 'ArrowDown', true);
    deliverResize([{ contentRect: { width: 320, height: 213 } }]);
    expect(states).toEqual(['idle', 'running', 'idle']);
    expect(bankText()).toBe('Bank 128');

    // A fresh Down tap launches the second dive from the receipt; with no
    // further input the diver waits below the slit and drowns on tick 29,
    // the Mirror tank exactly empty, and the expedition reports once.
    key('keydown', 'ArrowDown');
    key('keyup', 'ArrowDown');
    for (let i = 0; i < 29 * 6; i += 1) advance(100);
    expect(states).toEqual(['idle', 'running', 'idle', 'running', 'results']);
    expect(results).toEqual([
      {
        name: 'undertow',
        mode: 'expedition',
        stats: { score: 128, landed: 2, returns: 1, outcome: 'lost' },
        best: 128,
      },
    ]);
    expect(getItem).toHaveBeenCalled();
    expect(setItem).toHaveBeenCalled();

    // Resuming the finished expedition and resizing again cannot repeat
    // the result.
    game.resume();
    deliverResize([{ contentRect: { width: 320, height: 213 } }]);
    expect(states).toEqual(['idle', 'running', 'idle', 'running', 'results']);
    expect(results).toHaveLength(1);

    // A native button owns its keys: an Enter that lands on the pad is
    // not a host shortcut, so the finished expedition stays finished.
    const padButton = element.querySelector('button[data-dir="D"]');
    padButton.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(states).toHaveLength(5);

    // Replay returns to the deck with the bank emptied and the replay
    // control tucked away until the next ending.
    const replay = element.querySelector('.undertow-replay');
    expect(replay.hidden).toBe(false);
    replay.click();
    expect(states).toEqual(['idle', 'running', 'idle', 'running', 'results', 'idle']);
    expect(bankText()).toBe('Bank 0');
    expect(replay.hidden).toBe(true);

    expect.soft(container.querySelector('.undertow-live').childElementCount).toBe(0);
    // Reads recover, but writes remain denied. Neither a missing key nor
    // a malformed prefix can replace the earned in-memory maximum.
    for (const saved of [null, '999junk']) {
      getItem.mockReturnValue(saved);
      stroke('ArrowDown');
      for (let i = 0; i < 31 * 6; i++) advance(100);
      expect.soft(results.at(-1).stats.score).toBe(0);
      expect.soft(results.at(-1).best).toBe(128);
      game.restart();
    }

    // Double dispose retires every owned node and the one observer, and
    // the second call is inert.
    game.dispose();
    game.dispose();
    expect(container.children.length).toBe(0);
    expect(element.querySelectorAll('button').length).toBe(0);
    expect(
      [...document.head.querySelectorAll('style')].filter((s) =>
        s.textContent.includes('undertow'),
      ).length,
    ).toBe(0);
    expect(disconnects).toBe(1);
  } finally {
    contextSpy.mockRestore();
    globalThis.performance.now = realNow;
    globalThis.requestAnimationFrame = realRaf;
    globalThis.cancelAnimationFrame = realCancel;
    if (realWindowStorage) Object.defineProperty(window, 'localStorage', realWindowStorage);
    else delete window.localStorage;
    if (realGlobalStorage) Object.defineProperty(globalThis, 'localStorage', realGlobalStorage);
    else delete globalThis.localStorage;
    if (realObserver) Object.defineProperty(globalThis, 'ResizeObserver', realObserver);
    else delete globalThis.ResizeObserver;
    element.remove();
  }
});

it('UNDERTOW-12 releases all resources across 50 registered wet mounts', async () => {
  // The registry is imported before any instrumentation goes in, so the
  // element registration and the roster itself stay outside the audit.
  const registry = await import('../src/arcade-game.js');
  expect(registry.GAME_NAMES.filter((name) => name === 'undertow').length).toBe(1);
  expect(typeof registry.GAMES.undertow).toBe('function');

  // Earlier gates restore their spies and stubs in finally blocks; any
  // stray mock state is cleared so the real module imports and the shared
  // audio engine are what mount here.
  vi.restoreAllMocks();

  // Track actual identities so an unmatched removal cannot mask a leak.
  const listeners = [];
  const timers = new Set();
  const observers = new Set();
  const contexts = new Set();
  const identity = (target, [type, callback, options]) => {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    return listeners.findIndex(item => item.target === target && item.type === type &&
      item.callback === callback && item.capture === capture);
  };
  // Vitest may expose Node.js EventTarget globally. Instrument the DOM realm.
  const targetPrototype = Object.getPrototypeOf(Node.prototype);
  const originalAddEventListener = targetPrototype.addEventListener;
  const originalRemoveEventListener = targetPrototype.removeEventListener;
  targetPrototype.addEventListener = function (...args) {
    const [type, callback, options] = args;
    if (identity(this, args) < 0) {
      listeners.push({ target: this, type, callback,
        capture: typeof options === 'boolean' ? options : !!options?.capture });
    }
    return originalAddEventListener.apply(this, args);
  };
  targetPrototype.removeEventListener = function (...args) {
    const index = identity(this, args);
    if (index >= 0) listeners.splice(index, 1);
    return originalRemoveEventListener.apply(this, args);
  };

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (callback, ...args) => {
    const id = originalSetTimeout((...values) => {
      timers.delete(id);
      callback(...values);
    }, ...args);
    timers.add(id);
    return id;
  };
  globalThis.clearTimeout = id => {
    timers.delete(id);
    originalClearTimeout(id);
  };

  const originalRAF = globalThis.requestAnimationFrame;
  const originalCAF = globalThis.cancelAnimationFrame;
  let nextId = 1;
  const pending = new Map();
  globalThis.requestAnimationFrame = function (cb) {
    const id = nextId++;
    const timer = originalSetTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      cb(originalNow());
    }, 0);
    pending.set(id, timer);
    return id;
  };
  globalThis.cancelAnimationFrame = function (id) {
    if (!pending.has(id)) return;
    originalClearTimeout(pending.get(id));
    pending.delete(id);
  };
  function originalNow() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  const OriginalResizeObserver = globalThis.ResizeObserver;
  const OriginalIntersectionObserver = globalThis.IntersectionObserver;
  class Observer {
    targets = new Set();
    observe(target) { this.targets.add(target); observers.add(this); }
    unobserve(target) {
      this.targets.delete(target);
      if (!this.targets.size) observers.delete(this);
    }
    disconnect() { this.targets.clear(); observers.delete(this); }
  }
  globalThis.ResizeObserver = globalThis.IntersectionObserver = Observer;
  let opened = 0;
  vi.stubGlobal('AudioContext', class {
    constructor() { contexts.add(this); opened++; }
    async close() { contexts.delete(this); }
  });

  // One uncaptured macrotask turn per flush: it lets the mutation
  // observer deliver an attribute change without a counted timer, and
  // lets the frame shim's uncaptured delivery run between turns.
  const flush = () => new Promise((resolve) => { originalSetTimeout(resolve, 0); });

  // happy-dom ships no canvas backend: a null 2d context keeps the
  // view's paint deterministic while this audit drives the real mounts.
  const contextSpy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(null);

  let readyEvents = 0;
  let resultEvents = 0;
  const onResult = () => {
    resultEvents += 1;
  };
  document.addEventListener('game-result', onResult);

  try {
    for (let i = 0; i < 50; i += 1) {
      const el = document.createElement('arcade-game');
      el.setAttribute('name', 'undertow');
      const ready = new Promise((resolve) => {
        el.addEventListener(
          'game-ready',
          () => {
            readyEvents += 1;
            resolve();
          },
          { once: true },
        );
      });
      document.body.appendChild(el);
      await ready;

      // The sound flag rides the live parameter path twice, each set
      // delivered through its own separate mutation flush.
      expect(listeners.some(item => item.target === el && item.type === 'keydown' && item.capture)).toBe(true);
      el.setAttribute('sound', 'true');
      await flush();
      el.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' }));
      expect(contexts.size).toBe(1);
      el.setAttribute('sound', 'false');
      await flush();

      // Focus the host, start the dive with Down, and lift the element
      // out of the page while the expedition is still wet.
      el.focus();
      const states = [];
      const onState = (event) => states.push(event.detail.state);
      el.addEventListener('game-state', onState);
      el.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'ArrowDown', bubbles: true, cancelable: true }),
      );
      el.removeEventListener('game-state', onState);
      expect(states).toEqual(['running']);
      el.remove();
      expect(listeners.map(item => item.type)).toEqual(['game-result']);
      expect([contexts.size, timers.size, pending.size, observers.size, el.children.length]).toEqual([0, 0, 0, 0, 0]);
    }
  } finally {
    vi.unstubAllGlobals();
    contextSpy.mockRestore();
    document.removeEventListener('game-result', onResult);
    targetPrototype.addEventListener = originalAddEventListener;
    targetPrototype.removeEventListener = originalRemoveEventListener;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    globalThis.requestAnimationFrame = originalRAF;
    globalThis.cancelAnimationFrame = originalCAF;
    globalThis.ResizeObserver = OriginalResizeObserver;
    globalThis.IntersectionObserver = OriginalIntersectionObserver;
  }

  expect(readyEvents).toBe(50);
  expect(resultEvents).toBe(0);
  expect(listeners).toHaveLength(0);
  expect(opened).toBe(50);
  expect(document.querySelectorAll('canvas').length).toBe(0);
});

it('retains launch capture through clear and rejects frozen or modified strokes', () => {
  const el = document.createElement('div');
  const pad = el.appendChild(document.createElement('div'));
  let wet = false;
  const input = bindInput(el, pad, {
    pressDown: () => { input.clear(); return true; },
    canSwim: () => wet,
  });
  try {
    const down = pad.querySelector('[data-dir=D]');
    down.setPointerCapture = vi.fn();
    down.releasePointerCapture = vi.fn();
    down.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }));
    expect.soft(down.releasePointerCapture).not.toHaveBeenCalled();
    input.clear();
    expect(down.releasePointerCapture).toHaveBeenCalledTimes(1);
    for (const dir of ['L', 'R', 'U']) {
      pad.querySelector('[data-dir=' + dir + ']').click();
      expect.soft(input.take()).toBe('.');
    }
    wet = true;
    const chord = new KeyboardEvent('keydown', { code: 'ArrowLeft', shiftKey: true, cancelable: true });
    el.dispatchEvent(chord);
    expect.soft(chord.defaultPrevented).toBe(false);
    expect.soft(input.take()).toBe('.');
  } finally {
    input.dispose();
  }
});

it('SW-012 keeps launch and pause available after pointer clicks on Sound', () => {
  const element = document.createElement('div');
  element.tabIndex = 0;
  document.body.append(element);
  const states = [];
  element.addEventListener('game-state', event => states.push(event.detail.state));
  const game = create({ element, container: element, params: { sound: false } });
  const speaker = element.querySelector('.undertow-speaker');
  const clickSound = () => {
    speaker.focus();
    speaker.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  };
  const tap = code => {
    for (const type of ['keydown', 'keyup']) {
      document.activeElement.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
    }
  };
  try {
    clickSound();
    expect(speaker.getAttribute('aria-pressed')).toBe('true');
    tap('ArrowDown');
    expect(states).toEqual(['idle', 'running']);
    clickSound();
    expect(speaker.getAttribute('aria-pressed')).toBe('false');
    tap('KeyP');
    expect(states).toEqual(['idle', 'running', 'paused']);

    tap('KeyP');
    speaker.focus();
    speaker.click();
    expect(document.activeElement).toBe(speaker);
  } finally {
    game.dispose();
    element.remove();
  }
});

it('silences host and manual freezes, including receipt tails and overlapping pauses', () => {
  const sound = { stop: vi.fn(), unlock: vi.fn(), play: vi.fn(), setEnabled: vi.fn(), dispose: vi.fn() };
  const spy = vi.spyOn(soundEngine, 'mountSound').mockReturnValue(sound);
  const element = document.createElement('div');
  const game = create({ element, container: element, params: { sound: true } });
  const key = code => element.dispatchEvent(new KeyboardEvent('keydown', { code }));
  try {
    game.pause();
    expect.soft(sound.stop).toHaveBeenCalled();
    key('ArrowDown');
    expect.soft(element.querySelector('.undertow-pulse').textContent).toBe('');
    game.resume();
    key('ArrowDown');
    key('KeyP');
    game.pause();
    game.resume();
    expect.soft(sound.setEnabled).toHaveBeenLastCalledWith(false);
    key('KeyM');
    expect.soft(element.dataset.sound).toBe('true');
    key('KeyP');
    expect.soft(sound.setEnabled).toHaveBeenLastCalledWith(true);
    expect(sound.play).not.toHaveBeenCalled();
  } finally {
    game.dispose();
    spy.mockRestore();
  }
});
