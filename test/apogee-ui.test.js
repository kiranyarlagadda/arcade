import { afterEach, describe, expect, it, vi } from 'vitest';
import { initial, step } from '../src/games/apogee/rules.js';
import { draw, layout, scene } from '../src/games/apogee/render.js';
import { createClock } from '../src/games/apogee/clock.js';
import { create, meta } from '../src/games/apogee/index.js';
import * as apogeeRender from '../src/games/apogee/render.js';

// Literal drivers, mirroring the rules test conventions: wait runs n
// unpressed steps; a release spends one separate step at f=0 and then the
// flight settles over sixty more unpressed steps.
const wait = (s, n) => {
  let out = s;
  for (let i = 0; i < n; i += 1) {
    out = step(out, false);
  }
  return out;
};

// A minimal recording canvas context: every operation draw may issue is a
// no-op, and fillText arguments are captured so the test can assert on the
// literal HUD strings the frame shows.
const recordingCtx = () => {
  const texts = [];
  return {
    texts,
    setTransform() {},
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    closePath() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    translate() {},
    rotate() {},
    scale() {},
    rect() {},
    clip() {},
    strokeRect() {},
    fillText(text) {
      texts.push(String(text));
    },
    strokeText() {},
    measureText() {
      return { width: 0 };
    },
  };
};

// Frame stubs for the clock gate: the real rAF pair is captured at load, the
// gate installs a queue of fake frames, and afterEach restores the originals
// so no later test ever observes a stub.
const realRequestAnimationFrame = globalThis.requestAnimationFrame;
const realCancelAnimationFrame = globalThis.cancelAnimationFrame;
let fakeFrames = [];
let nextFrameHandle = 0;

const installFrameStubs = () => {
  fakeFrames = [];
  nextFrameHandle = 0;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameHandle += 1;
    fakeFrames.push({ handle: nextFrameHandle, callback });
    return nextFrameHandle;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    const index = fakeFrames.findIndex((frame) => frame.handle === handle);
    if (index >= 0) {
      fakeFrames.splice(index, 1);
    }
  };
};

// Run every frame queued so far at the given timestamp; frames scheduled
// during the callback stay queued for the next delivery.
const deliverFrame = (timestamp) => {
  const due = fakeFrames.splice(0);
  for (const frame of due) {
    frame.callback(timestamp);
  }
};

describe('apogee ui', () => {
  it('letterboxes the loaded courier and renders results without a thirteenth leg', () => {
    // --- Letterbox geometry, stated literally. ---
    // layout(360,320,3): DPR caps at 2, so the backing store is 720x640;
    // scale is min(360/720, 320/480) = 0.5; the 720x480 logical frame fits
    // 360x240 CSS px and centres with offsets (0,40); 360 < 480 is compact.
    const box = layout(360, 320, 3);
    expect(box).not.toBeNull();
    expect(box.backing).toEqual({ width: 720, height: 640 });
    expect(box.scale).toBe(0.5);
    expect(box.offsetX).toBe(0);
    expect(box.offsetY).toBe(40);
    expect(box.compact).toBe(true);

    // Zero dimensions yield no layout at all.
    expect(layout(0, 320, 2)).toBeNull();
    expect(layout(360, 0, 2)).toBeNull();

    // --- West AB centre flight, f=30, loaded. ---
    // Start press winds leg 0 to age 0, ninety unpressed steps reach the
    // tangent (k = 0), the release consumes one step at f=0, and thirty more
    // steps sample the saddle at f=30.
    let flight = step(initial(), true);
    expect(flight.phase).toBe('orbit');
    expect(flight.leg).toBe(0);
    expect(flight.age).toBe(0);
    flight = wait(flight, 90);
    expect(flight.age).toBe(90);
    flight = step(flight, true);
    expect(flight.phase).toBe('flight');
    expect(flight.k).toBe(0);
    expect(flight.f).toBe(0);
    flight = wait(flight, 30);
    expect(flight.phase).toBe('flight');
    expect(flight.f).toBe(30);
    expect(flight.loaded).toBe(true);
    expect(flight.leg).toBe(0);

    // The loaded frame: courier at the saddle crest, logical (360,160).
    const loaded = scene(flight, false, true);
    expect(loaded.courier).not.toBeNull();
    expect(loaded.courier.x).toBeCloseTo(360, 6);
    expect(loaded.courier.y).toBeCloseTo(160, 6);
    // CSS (180,120) and backing (360,240) for the same logical point.
    const css = box.toCss(loaded.courier.x, loaded.courier.y);
    expect(css.x).toBeCloseTo(180, 6);
    expect(css.y).toBeCloseTo(120, 6);
    const backing = box.toBacking(loaded.courier.x, loaded.courier.y);
    expect(backing.x).toBeCloseTo(360, 6);
    expect(backing.y).toBeCloseTo(240, 6);
    // The tied parcel rides in the saddle now: zero loose parcels.
    expect(loaded.parcels).toEqual([]);
    // A moving courier leaves a trail; reduced motion strips it.
    expect(loaded.trail.length).toBeGreaterThan(0);

    // --- Toggle reduced motion: same coordinates, no trail. ---
    const calm = scene(flight, true, true);
    expect(calm.courier.x).toBeCloseTo(360, 6);
    expect(calm.courier.y).toBeCloseTo(160, 6);
    expect(calm.trail).toEqual([]);

    // --- Drawing twice cannot advance f. ---
    const ctx = recordingCtx();
    draw(ctx, box, loaded);
    draw(ctx, box, loaded);
    expect(flight.f).toBe(30);
    expect(flight.phase).toBe('flight');
    expect(flight.loaded).toBe(true);
    expect(flight.score).toBe(0);
    // A null context is harmless.
    expect(() => draw(null, box, loaded)).not.toThrow();

    // --- Leg 12 results: 12/12 and 2750, without a thirteenth leg. ---
    // The perfect shift: three laps of four transfers wound to each lap's
    // tangent (waits 90, 75, 60), each release followed by sixty settling
    // steps. Every launch freezes k at zero, so the shift banks the flat
    // fare plus the full precision tip twelve times over.
    let shift = step(initial(), true);
    const lapWaits = [90, 75, 60];
    for (let lap = 0; lap < 3; lap += 1) {
      for (let leg = 0; leg < 4; leg += 1) {
        shift = wait(shift, lapWaits[lap]);
        shift = step(shift, true);
        shift = wait(shift, 60);
      }
    }
    expect(shift.phase).toBe('results');
    expect(shift.leg).toBe(12);
    expect(shift.score).toBe(2750);
    expect(shift.chain).toBe(12);
    expect(shift.longest).toBe(12);
    expect(shift.misses).toBe(0);
    expect(shift.seals).toBe(3);
    expect(shift.receipt).toBe('PAID 250');

    // The results frame branches before any route lookup: leg 12 has no
    // geometry, and drawing must not throw or invent a thirteenth leg.
    const results = scene(shift, false, false);
    expect(results.legView).toBeNull();
    expect(results.hud.progress).toBe('12/12');
    expect(results.hud.score).toBe('2750');
    expect(results.courier).toBeNull();
    expect(results.parcels).toEqual([]);

    const resultsCtx = recordingCtx();
    expect(() => draw(resultsCtx, box, results)).not.toThrow();
    expect(resultsCtx.texts).toContain('12/12');
    expect(resultsCtx.texts).toContain('2750');
    // A second draw of the results frame is equally harmless.
    expect(() => draw(resultsCtx, box, results)).not.toThrow();
    expect(shift.f).toBe(0);
    expect(shift.score).toBe(2750);
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = realRequestAnimationFrame;
    globalThis.cancelAnimationFrame = realCancelAnimationFrame;
    fakeFrames = [];
  });

  it('spends one launch edge across six ticks and discards suspended time', () => {
    installFrameStubs();

    const steps = [];
    let draws = 0;
    const clock = createClock(
      (previous, current) => steps.push({ previous, current }),
      () => {
        draws += 1;
      },
    );

    // --- Start idle with no frame. ---
    expect(fakeFrames.length).toBe(0);
    expect(clock.read().phase).toBe('idle');

    // --- Queue twice before frame 0: one coalesced edge, one wake frame. ---
    clock.queue();
    clock.queue();
    expect(clock.read().pending).toBe(true);
    expect(fakeFrames.length).toBe(1);

    // Frame 0 is the wake frame: it spends start alone and sets the epoch.
    deliverFrame(0);
    let state = clock.read();
    expect(state.phase).toBe('orbit');
    expect(state.age).toBe(0);
    expect(state.pending).toBe(false);
    expect(steps.length).toBe(1);
    expect(draws).toBe(1);

    // --- Frame 50 folds three unpressed orbit ticks. ---
    deliverFrame(50);
    state = clock.read();
    expect(state.phase).toBe('orbit');
    expect(state.age).toBe(3);
    expect(steps.length).toBe(4);
    expect(draws).toBe(2);

    // --- Queue twice again: orbit accepts one coalesced edge. ---
    clock.queue();
    clock.queue();
    expect(clock.read().pending).toBe(true);

    // Frame 1050: the 1000 ms gap clamps to 100 ms, so exactly six ticks run
    // and the single edge launches on the first of them. Age 3 on the 360-tick
    // West leg freezes k = 3 - 90 = -87; five more ticks reach f = 5.
    deliverFrame(1050);
    state = clock.read();
    expect(state.phase).toBe('flight');
    expect(state.k).toBe(-87);
    expect(state.f).toBe(5);
    expect(state.age).toBe(3);
    expect(state.pending).toBe(false);
    expect(steps.length).toBe(10);
    expect(draws).toBe(3);

    // --- Pause, queue, resume: the suspended 7950 ms is discarded. ---
    clock.pause();
    clock.queue();
    // No queued press survives: flight and pause accept no edge.
    expect(clock.read().pending).toBe(false);
    clock.resume();

    // Frame 9000 is the baseline frame: zero elapsed time, no ticks at all.
    deliverFrame(9000);
    state = clock.read();
    expect(state.f).toBe(5);
    expect(steps.length).toBe(10);
    expect(draws).toBe(4);

    // --- Frame 9050 folds three more flight ticks. ---
    deliverFrame(9050);
    state = clock.read();
    expect(state.f).toBe(8);
    expect(state.phase).toBe('flight');
    expect(state.pending).toBe(false);
    expect(steps.length).toBe(13);
    expect(draws).toBe(5);

    // One frame was still outstanding; double disposal cancels it inertly.
    expect(fakeFrames.length).toBe(1);
    clock.dispose();
    clock.dispose();
    expect(fakeFrames.length).toBe(0);
  });
});

describe('apogee ui shell', () => {
  // APOGEE-09 fixtures: a fake ResizeObserver and the manual frame queue,
  // so each trial mounts a host directly and drives every frame and
  // timestamp itself.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnectCount = 0;
      // Register the instance so each trial can inspect the observer
      // the shell created for its container.
      observers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    unobserve() {}
    disconnect() {
      this.disconnectCount += 1;
      this.targets = [];
    }
  }

  const keyEvent = (init) =>
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;
  const pointerEvent = (init) =>
    new PointerEventCtor('pointerdown', { bubbles: true, cancelable: true, ...init });

  let sceneSpy = null;

  afterEach(() => {
    if (sceneSpy) {
      sceneSpy.mockRestore();
    }
    sceneSpy = null;
    globalThis.requestAnimationFrame = realRequestAnimationFrame;
    globalThis.cancelAnimationFrame = realCancelAnimationFrame;
    globalThis.ResizeObserver = realResizeObserver;
    fakeFrames = [];
  });

  // One complete first-mail trial on a freshly mounted focusable host. The
  // mode picks the input surface: focused Space for keyboard, a primary
  // pointer tap for touch. Returns the settled frame and the receipt line.
  const runFirstMail = (mode) => {
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);

    const game = create({ container: host, params: { sound: false }, element: host });
    const canvas = host.querySelector('canvas');
    const receipt = host.querySelector('.apogee-receipt');
    expect(canvas).not.toBeNull();
    expect(receipt).not.toBeNull();

    // The shell observes its container; a delivered box sizes the canvas.
    const observer = observers.at(-1);
    expect(observer.targets).toEqual([host]);
    expect(fakeFrames.length).toBe(0);
    observer.callback([{ contentRect: { width: 720, height: 480 } }]);
    expect(canvas.width).toBe(720);
    expect(canvas.height).toBe(480);

    // --- The five invalid inputs each schedule zero frames. ---
    host.dispatchEvent(keyEvent({ key: ' ' }));
    expect(fakeFrames.length).toBe(0);
    host.focus();
    expect(document.activeElement).toBe(host);
    host.dispatchEvent(keyEvent({ key: ' ', repeat: true }));
    expect(fakeFrames.length).toBe(0);
    host.dispatchEvent(keyEvent({ key: ' ', shiftKey: true }));
    expect(fakeFrames.length).toBe(0);
    canvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 2, isPrimary: false }));
    expect(fakeFrames.length).toBe(0);
    // A secondary pointer carrying button 0 is not the primary tap either.
    canvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 0, isPrimary: false }));
    expect(fakeFrames.length).toBe(0);

    // --- Start via the respective valid input at frame 0. ---
    let startEvent;
    if (mode === 'keyboard') {
      startEvent = keyEvent({ key: ' ' });
      host.dispatchEvent(startEvent);
    } else {
      startEvent = pointerEvent({ pointerType: 'touch', button: 0, isPrimary: true });
      canvas.dispatchEvent(startEvent);
    }
    expect(startEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(host);
    expect(fakeFrames.length).toBe(1);
    deliverFrame(0);
    const last = () => sceneSpy.mock.calls.at(-1)[0];
    expect(last().phase).toBe('orbit');
    expect(last().age).toBe(0);

    // --- Fifteen frames 100 ms apart: the arm winds to the tangent. ---
    for (let t = 100; t <= 1500; t += 100) {
      deliverFrame(t);
    }
    expect(last().phase).toBe('orbit');
    expect(last().age).toBe(90);

    // --- Release once; the frame at 1517 launches at f = 0. ---
    if (mode === 'keyboard') {
      host.dispatchEvent(keyEvent({ key: ' ' }));
    } else {
      canvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 0, isPrimary: true }));
    }
    deliverFrame(1517);
    expect(last().phase).toBe('flight');
    expect(last().f).toBe(0);
    expect(last().k).toBe(0);

    // --- A stray pointer and a click mid-flight change nothing. ---
    canvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 0, isPrimary: true }));
    canvas.dispatchEvent(new Event('click', { bubbles: true }));
    expect(fakeFrames.length).toBe(1);

    // --- Ten more 100 ms frames settle the first mail. ---
    for (let t = 1617; t <= 2517; t += 100) {
      deliverFrame(t);
    }
    const settled = last();
    expect(settled.phase).toBe('orbit');
    expect(settled.leg).toBe(1);
    expect(settled.age).toBe(0);
    expect(settled.f).toBe(0);
    expect(settled.score).toBe(150);
    expect(settled.chain).toBe(1);
    expect(settled.longest).toBe(1);
    expect(settled.misses).toBe(0);
    expect(settled.seals).toBe(3);
    expect(settled.receipt).toBe('PAID 150');
    expect(receipt.textContent).toBe('PAID 150');

    const result = {
      frame: {
        phase: settled.phase,
        leg: settled.leg,
        age: settled.age,
        f: settled.f,
        score: settled.score,
        chain: settled.chain,
        longest: settled.longest,
        misses: settled.misses,
        seals: settled.seals,
        receipt: settled.receipt,
      },
      receiptText: receipt.textContent,
    };

    // --- Disposal is idempotent and leaves nothing owned behind. ---
    game.dispose();
    game.dispose();
    expect(observer.disconnectCount).toBe(1);
    expect(fakeFrames.length).toBe(0);
    expect(host.querySelector('canvas')).toBeNull();
    expect(host.querySelector('.apogee-receipt')).toBeNull();
    expect(host.querySelector('style')).toBeNull();
    host.focus();
    host.dispatchEvent(keyEvent({ key: ' ' }));
    expect(fakeFrames.length).toBe(0);
    host.remove();

    return result;
  };

  it('delivers identical first mail by focused Space and primary touch', () => {
    installFrameStubs();
    globalThis.ResizeObserver = FakeResizeObserver;
    observers.length = 0;
    sceneSpy = vi.spyOn(apogeeRender, 'scene');

    // The cartridge declares its selector copy and its one boolean param.
    expect(meta.title).toBe('Apogee');
    expect(meta.blurb).toBe('Time your release to scoop up orbital mail and stick the landing.');
    expect(meta.tags).toEqual(['reflex', 'canvas']);
    expect(meta.params.sound).toEqual({ type: 'boolean', label: 'Sound', default: false });

    // The trials run serially so only one host ever owns focus.
    const keyboardRun = runFirstMail('keyboard');
    const touchRun = runFirstMail('touch');

    expect(keyboardRun.receiptText).toBe('PAID 150');
    expect(touchRun.receiptText).toBe('PAID 150');
    expect(touchRun.frame).toEqual(keyboardRun.frame);
  });

  it('reports one paid shift and keeps best through a zero score retry', () => {
    installFrameStubs();
    globalThis.ResizeObserver = FakeResizeObserver;
    observers.length = 0;
    sceneSpy = vi.spyOn(apogeeRender, 'scene');

    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    const game = create({ container: host, params: { sound: false }, element: host });
    const canvas = host.querySelector('canvas');
    expect(canvas).not.toBeNull();

    // Capture every lifecycle dispatch: the state details in order, the
    // result details in order, and the game-ready count. The cartridge
    // never dispatches game-ready; the host owns that flag.
    const stateEvents = [];
    const resultEvents = [];
    let readyCount = 0;
    host.addEventListener('game-state', (event) => stateEvents.push(event));
    host.addEventListener('game-result', (event) => resultEvents.push(event));
    host.addEventListener('game-ready', () => {
      readyCount += 1;
    });

    const observer = observers.at(-1);
    expect(observer.targets).toEqual([host]);
    observer.callback([{ contentRect: { width: 720, height: 480 } }]);

    const last = () => sceneSpy.mock.calls.at(-1)[0];
    const states = () => stateEvents.map((event) => event.detail);
    // One tick per frame: 1000/60 ms folds exactly one simulation tick.
    const FRAME_MS = 1000 / 60;
    let time = 0;
    const tick = () => {
      time += FRAME_MS;
      deliverFrame(time);
    };

    // --- The mount stays silently idle: no event before any input. ---
    expect(states()).toEqual([]);
    expect(fakeFrames.length).toBe(0);

    // --- Start: the focused host's Space winds the first arm. ---
    host.focus();
    expect(document.activeElement).toBe(host);
    host.dispatchEvent(keyEvent({ key: ' ' }));
    expect(fakeFrames.length).toBe(1);
    deliverFrame(0);
    expect(last().phase).toBe('orbit');
    expect(last().age).toBe(0);
    expect(states()).toEqual([{ state: 'running' }]);

    // --- Wind to the tangent: ninety unpressed ticks reach age 90. ---
    for (let i = 0; i < 90; i += 1) {
      tick();
    }
    expect(last().phase).toBe('orbit');
    expect(last().age).toBe(90);

    // --- Launch at age 90: one focused Space freezes k = 0 at f = 0. ---
    host.dispatchEvent(keyEvent({ key: ' ' }));
    tick();
    expect(last().phase).toBe('flight');
    expect(last().f).toBe(0);
    expect(last().k).toBe(0);
    // orbit and flight are both running: the release adds no duplicate.
    expect(states()).toEqual([{ state: 'running' }]);

    // --- Twenty-nine unpressed flight ticks reach f = 29 unloaded. ---
    for (let i = 0; i < 29; i += 1) {
      tick();
    }
    expect(last().f).toBe(29);
    expect(last().loaded).toBe(false);

    // --- Pause twice at f = 29: one paused event; the second dedupes. ---
    game.pause();
    game.pause();
    expect(states()).toEqual([{ state: 'running' }, { state: 'paused' }]);
    // The pause cancels the outstanding frame and clears input.
    expect(fakeFrames.length).toBe(0);
    host.dispatchEvent(keyEvent({ key: ' ' }));
    expect(fakeFrames.length).toBe(0);
    expect(states().length).toBe(2);

    // --- Resume twice: one running event; the second dedupes. ---
    game.resume();
    game.resume();
    expect(states()).toEqual([
      { state: 'running' },
      { state: 'paused' },
      { state: 'running' },
    ]);

    // --- Advance one tick: the wake frame is the baseline (suspended time
    // is discarded, so f stays 29), and the next frame folds exactly one
    // tick, snagging the saddle at f = 30. ---
    tick();
    expect(last().f).toBe(29);
    expect(last().phase).toBe('flight');
    tick();
    expect(last().f).toBe(30);
    expect(last().loaded).toBe(true);

    // --- Finish the flight: thirty more unpressed ticks bank the delivery. ---
    for (let i = 0; i < 30; i += 1) {
      tick();
    }
    expect(last().phase).toBe('orbit');
    expect(last().leg).toBe(1);
    expect(last().age).toBe(0);
    expect(last().score).toBe(150);
    expect(last().chain).toBe(1);
    expect(last().longest).toBe(1);

    // --- Wait 2160 unpressed ticks: legs 1-3 are West Loop (P = 360), so
    // each arm expires LATE at 2P = 720 ticks and the third expiry with its
    // spent third seal ends the shift. ---
    const live = host.querySelector('[aria-live="polite"]');
    const announcements = new Set();
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 720; j++) tick();
      expect(live.textContent).toBe('LATE');
      announcements.add(live.firstChild);
    }
    expect(announcements.size).toBe(3);
    expect(last().phase).toBe('results');
    expect(last().score).toBe(150);
    expect(last().leg).toBe(1);
    expect(last().longest).toBe(1);
    expect(last().misses).toBe(3);
    expect(last().seals).toBe(0);

    // The full published sequence and the single result of the run.
    expect(states()).toEqual([
      { state: 'running' },
      { state: 'paused' },
      { state: 'running' },
      { state: 'results' },
    ]);
    expect(resultEvents.length).toBe(1);
    expect(resultEvents[0].detail).toEqual({
      name: 'apogee',
      mode: 'route',
      stats: { score: 150, delivered: 1, longest: 1, misses: 3 },
      best: 150,
    });
    // Both event flags on every dispatch, and never a game-ready.
    for (const event of [...stateEvents, ...resultEvents]) {
      expect(event.bubbles).toBe(true);
      expect(event.composed).toBe(true);
    }
    expect(readyCount).toBe(0);
    // Results stay quiescent: no frame is scheduled.
    expect(fakeFrames.length).toBe(0);

    // --- Resize on results repaints but never duplicates the result. ---
    observer.callback([{ contentRect: { width: 640, height: 480 } }]);
    expect(resultEvents.length).toBe(1);
    expect(states().length).toBe(4);
    expect(fakeFrames.length).toBe(0);

    // --- Retry once: a primary tap on the canvas wakes a fresh shift. ---
    canvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 0, isPrimary: true }));
    expect(fakeFrames.length).toBe(1);
    tick();
    expect(last().phase).toBe('orbit');
    expect(last().leg).toBe(0);
    expect(last().age).toBe(0);
    expect(last().score).toBe(0);
    expect(states().at(-1)).toEqual({ state: 'running' });
    // The next orbit frame stays queued as the stale callback below.
    const staleFrame = fakeFrames[0].callback;

    // --- 2160 unpressed ticks expire legs 0-2 (all West, 2P = 720 each). ---
    for (let i = 0; i < 2160; i += 1) {
      tick();
    }
    expect(last().phase).toBe('results');
    expect(resultEvents.length).toBe(2);
    // The zero-score retry keeps the session best from the first run.
    expect(resultEvents[1].detail).toEqual({
      name: 'apogee',
      mode: 'route',
      stats: { score: 0, delivered: 0, longest: 0, misses: 3 },
      best: 150,
    });
    expect(states().length).toBe(6);
    expect(states().at(-1)).toEqual({ state: 'results' });
    expect(fakeFrames.length).toBe(0);

    // --- Restart clears to idle; disposal guards the stale frame. ---
    game.restart();
    expect(states().at(-1)).toEqual({ state: 'idle' });
    expect(states().length).toBe(7);
    expect(fakeFrames.length).toBe(0);
    const stateCountAfterRestart = states().length;
    game.dispose();
    game.dispose();
    staleFrame(time + FRAME_MS);
    expect(states().length).toBe(stateCountAfterRestart);
    expect(resultEvents.length).toBe(2);
    expect(readyCount).toBe(0);
    expect(fakeFrames.length).toBe(0);
    host.remove();

    // --- A listener that restarts from inside the results dispatch: the
    // restarted shift owes no result, so the ended run announces none. ---
    const restartHost = document.createElement('div');
    restartHost.tabIndex = 0;
    document.body.append(restartHost);
    const restartGame = create({ container: restartHost, params: { sound: false }, element: restartHost });
    const restartCanvas = restartHost.querySelector('canvas');
    const restartStates = [];
    let restartResults = 0;
    let restarted = false;
    restartHost.addEventListener('game-state', (event) => {
      restartStates.push(event.detail);
      if (!restarted && event.detail.state === 'results') {
        restarted = true;
        restartGame.restart();
      }
    });
    restartHost.addEventListener('game-result', () => {
      restartResults += 1;
    });
    observers.at(-1).callback([{ contentRect: { width: 720, height: 480 } }]);
    restartCanvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 0, isPrimary: true }));
    tick();
    expect(last().phase).toBe('orbit');
    // Three West expiries (2P = 720 ticks each) end the shift.
    for (let i = 0; i < 2160; i += 1) {
      tick();
    }
    // The results state published, the listener restarted the shift to
    // idle from inside that dispatch, and no result followed.
    expect(restartStates).toEqual([
      { state: 'running' },
      { state: 'results' },
      { state: 'idle' },
    ]);
    expect(restartResults).toBe(0);
    expect(last().phase).toBe('idle');
    expect(fakeFrames.length).toBe(0);
    restartGame.dispose();
    restartHost.remove();

    // --- A listener that disposes from inside the results dispatch: the
    // mount is gone before the run's result can be announced. ---
    const disposeHost = document.createElement('div');
    disposeHost.tabIndex = 0;
    document.body.append(disposeHost);
    const disposeGame = create({ container: disposeHost, params: { sound: false }, element: disposeHost });
    const disposeCanvas = disposeHost.querySelector('canvas');
    const disposeStates = [];
    let disposeResults = 0;
    let disposedOnce = false;
    disposeHost.addEventListener('game-state', (event) => {
      disposeStates.push(event.detail);
      if (!disposedOnce && event.detail.state === 'results') {
        disposedOnce = true;
        disposeGame.dispose();
      }
    });
    disposeHost.addEventListener('game-result', () => {
      disposeResults += 1;
    });
    observers.at(-1).callback([{ contentRect: { width: 720, height: 480 } }]);
    disposeCanvas.dispatchEvent(pointerEvent({ pointerType: 'touch', button: 0, isPrimary: true }));
    tick();
    expect(last().phase).toBe('orbit');
    for (let i = 0; i < 2160; i += 1) {
      tick();
    }
    // The results state published, the listener disposed the mount from
    // inside that dispatch, and no result followed.
    expect(disposeStates).toEqual([
      { state: 'running' },
      { state: 'results' },
    ]);
    expect(disposeResults).toBe(0);
    expect(fakeFrames.length).toBe(0);
    disposeHost.remove();
  });

  it('clears to idle on restart while paused and blocks input until resume', () => {
    installFrameStubs();
    globalThis.ResizeObserver = FakeResizeObserver;
    observers.length = 0;
    sceneSpy = vi.spyOn(apogeeRender, 'scene');

    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    const game = create({ container: host, params: { sound: false }, element: host });

    const states = [];
    host.addEventListener('game-state', (event) => states.push(event.detail));

    const observer = observers.at(-1);
    observer.callback([{ contentRect: { width: 720, height: 480 } }]);
    const last = () => sceneSpy.mock.calls.at(-1)[0];
    const FRAME_MS = 1000 / 60;
    let time = 0;
    const tick = () => {
      time += FRAME_MS;
      deliverFrame(time);
    };

    // Start a shift, wind a few ticks, then pause it.
    host.focus();
    host.dispatchEvent(keyEvent({ key: ' ' }));
    deliverFrame(0);
    for (let i = 0; i < 10; i += 1) {
      tick();
    }
    expect(last().phase).toBe('orbit');
    expect(last().age).toBe(10);
    game.pause();
    expect(states).toEqual([{ state: 'running' }, { state: 'paused' }]);

    // --- Restart while paused clears to idle and keeps input blocked. ---
    game.restart();
    expect(states).toEqual([{ state: 'running' }, { state: 'paused' }, { state: 'idle' }]);
    expect(fakeFrames.length).toBe(0);
    host.dispatchEvent(keyEvent({ key: ' ' }));
    expect(fakeFrames.length).toBe(0);
    expect(states.length).toBe(3);

    // --- Resume unblocks input; idle stays quiescent with no duplicate. ---
    game.resume();
    expect(states.length).toBe(3);
    // The wake frame folds zero elapsed time and idle schedules no frame.
    tick();
    expect(last().phase).toBe('idle');
    expect(fakeFrames.length).toBe(0);

    // --- The next press starts a fresh shift. ---
    host.dispatchEvent(keyEvent({ key: ' ' }));
    expect(fakeFrames.length).toBe(1);
    tick();
    expect(last().phase).toBe('orbit');
    expect(last().leg).toBe(0);
    expect(last().age).toBe(0);
    expect(states.at(-1)).toEqual({ state: 'running' });

    game.dispose();
    host.remove();
  });
});

describe('apogee ui sound', () => {
  // APOGEE-10 fixtures: the real mountSound adapter driven through the
  // shell, paired with a test-only AudioContext stub in the shape of
  // test/audio.test.js. Every frequency setValueAtTime is recorded in
  // order and every scheduled oscillator start/stop pair is captured, so
  // the gate asserts the literal note sequence and the literal 80 ms
  // envelope. sound.stop() cancels live voices with no argument, so only
  // a scheduled stop completes a note.
  const PointerEventCtor = globalThis.PointerEvent ?? MouseEvent;
  const realAudioContext = globalThis.AudioContext;
  const tap = () =>
    new PointerEventCtor('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
      button: 0,
      isPrimary: true,
    });

  const installAudioStub = () => {
    const notes = [];
    let contexts = 0;
    let closes = 0;
    const factory = vi.fn(() => {
      contexts += 1;
      return {
        currentTime: 0,
        state: 'running',
        resume: vi.fn(async () => {}),
        close: vi.fn(async () => {
          closes += 1;
        }),
        createGain: () => ({
          gain: {
            setValueAtTime() {},
            linearRampToValueAtTime() {},
          },
          connect() {},
          disconnect() {},
        }),
        createOscillator: () => {
          let hz = 0;
          let startAt = 0;
          return {
            frequency: {
              setValueAtTime(value) {
                hz = value;
              },
              exponentialRampToValueAtTime() {},
            },
            connect() {},
            start(at) {
              startAt = at;
            },
            stop(at) {
              if (at !== undefined) {
                notes.push({ hz, ms: (at - startAt) * 1000 });
              }
            },
          };
        },
      };
    });
    // The shared adapter news up the global AudioContext by default, so
    // the stub has to be installed there for mountSound to construct it.
    globalThis.AudioContext = function AudioContextStub() {
      return factory();
    };
    return {
      notes,
      factory,
      contextCount: () => contexts,
      closeCount: () => closes,
    };
  };

  let sceneSpy = null;

  afterEach(() => {
    if (sceneSpy) {
      sceneSpy.mockRestore();
    }
    sceneSpy = null;
    globalThis.requestAnimationFrame = realRequestAnimationFrame;
    globalThis.cancelAnimationFrame = realCancelAnimationFrame;
    globalThis.AudioContext = realAudioContext;
    fakeFrames = [];
  });

  it('plays release pickup delivery then release fail across a live sound toggle', () => {
    installFrameStubs();
    const audio = installAudioStub();
    sceneSpy = vi.spyOn(apogeeRender, 'scene');

    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    const game = create({ container: host, params: { sound: false }, element: host });
    const canvas = host.querySelector('canvas');
    expect(canvas).not.toBeNull();

    // One tick per frame: 1000/60 ms folds exactly one simulation tick.
    const FRAME_MS = 1000 / 60;
    let time = 0;
    const tick = () => {
      time += FRAME_MS;
      deliverFrame(time);
    };
    const last = () => sceneSpy.mock.calls.at(-1)[0];
    const drawn = () => sceneSpy.mock.results.at(-1).value;
    const frequencies = () => audio.notes.map((note) => note.hz);

    // --- Start disabled: a gesture unlocks nothing, zero contexts. ---
    expect(audio.contextCount()).toBe(0);
    canvas.dispatchEvent(tap());
    expect(audio.contextCount()).toBe(0);

    // The start press winds the first arm; frame 0 is the wake frame and
    // ninety unpressed ticks bring the courier to the tangent (k = 0).
    deliverFrame(0);
    for (let i = 0; i < 90; i += 1) {
      tick();
    }
    expect(last().phase).toBe('orbit');
    expect(last().age).toBe(90);

    // --- Enable live; the center release gesture unlocks one context. ---
    game.setParams({ sound: true });
    canvas.dispatchEvent(tap());
    expect(audio.contextCount()).toBe(1);

    // The queued edge launches on the next tick: age 90 freezes k = 0 and
    // the release note sounds. The run continues, so setParams never
    // restarted the shift.
    tick();
    expect(last().phase).toBe('flight');
    expect(last().f).toBe(0);
    expect(last().k).toBe(0);
    expect(last().age).toBe(90);
    expect(frequencies()).toEqual([330]);

    // --- No pickup for proximity at f=29: the courier is already inside
    // the 24-unit saddle ring centred at (360, 160), but loaded is only
    // sampled at f=30, so no pickup note has sounded yet. ---
    for (let i = 0; i < 29; i += 1) {
      tick();
    }
    expect(last().f).toBe(29);
    expect(last().loaded).toBe(false);
    const courier = drawn().courier;
    expect(courier).not.toBeNull();
    const dx = courier.x - 360;
    const dy = courier.y - 160;
    expect(dx * dx + dy * dy).toBeLessThan(576);
    expect(frequencies()).toEqual([330]);

    // f=30 snags the parcel; f=60 banks the delivery on leg 1.
    tick();
    expect(last().f).toBe(30);
    expect(last().loaded).toBe(true);
    expect(frequencies()).toEqual([330, 660]);
    for (let i = 0; i < 30; i += 1) {
      tick();
    }
    expect(last().phase).toBe('orbit');
    expect(last().leg).toBe(1);
    expect(last().age).toBe(0);
    expect(frequencies()).toEqual([330, 660, 990]);

    // --- The new age-zero orbit on BC: wait 103 (k = 13, just outside the
    // ±12 short window), launch, and finish empty. ---
    for (let i = 0; i < 103; i += 1) {
      tick();
    }
    expect(last().age).toBe(103);
    canvas.dispatchEvent(tap());
    tick();
    expect(last().phase).toBe('flight');
    expect(last().f).toBe(0);
    expect(last().k).toBe(13);
    expect(frequencies()).toEqual([330, 660, 990, 330]);
    for (let i = 0; i < 60; i += 1) {
      tick();
    }
    expect(last().phase).toBe('orbit');
    expect(last().misses).toBe(1);
    expect(last().seals).toBe(2);
    expect(frequencies()).toEqual([330, 660, 990, 330, 165]);
    for (const note of audio.notes) {
      expect(note.ms).toBeCloseTo(80, 6);
    }

    // --- Disable, then a full 720-tick LATE orbit adds no voice. ---
    game.setParams({ sound: false });
    for (let i = 0; i < 720; i += 1) {
      tick();
    }
    expect(last().misses).toBe(2);
    expect(last().seals).toBe(1);
    expect(frequencies()).toEqual([330, 660, 990, 330, 165]);

    // --- Repaint twice, then dispose twice: exactly one close. ---
    tick();
    tick();
    game.dispose();
    game.dispose();
    expect(audio.closeCount()).toBe(1);

    host.remove();
  });
});
describe('postal artwork and timing', () => {
  const box = layout(360, 240, 1);
  const orbit = step(initial(), true);
  const flight = step(wait(orbit, 90), true);

  it('keeps Return AB clear and paints the loaded envelope above the HUD', () => {
    for (const age of [71, 75]) {
      const s = wait(step({ ...orbit, leg: 4, age }, true), 30);
      const ctx = recordingCtx();
      const order = [];
      ctx.fillText = (text, x) => {
        if (text === '4/12') {
          expect(x).toBeLessThan(300);
          order.push('progress');
        }
      };
      ctx.rect = (x, y, w, h) => { if (w === 22 && h === 16) order.push('envelope'); };
      draw(ctx, box, scene(s, false, true));
      expect(order).toEqual(['progress', 'envelope']);
    }
  });

  it('includes longest chain and retry in a compact final receipt', () => {
    const ctx = recordingCtx();
    draw(ctx, box, scene({ ...initial(), phase: 'results', leg: 12, score: 2750,
      longest: 12, receipt: 'PAID 250' }, false, true));
    expect(ctx.texts).toEqual(expect.arrayContaining(['12/12', '2750', expect.stringMatching(/LONGEST ×12.*RETRY/)]));
  });

  it('draws the connected idle mark and serrated seals even on phones', () => {
    const ctx = recordingCtx();
    ctx.quadraticCurveTo = vi.fn();
    ctx.arc = vi.fn();
    ctx.lineTo = vi.fn();
    draw(ctx, box, scene(initial(), false, true));
    expect(ctx.arc).toHaveBeenCalledWith(8, 16, 5, expect.any(Number), expect.any(Number));
    expect(ctx.quadraticCurveTo).toHaveBeenCalled();
    expect(ctx.arc.mock.calls.some(([x]) => x >= 648)).toBe(false);
    expect(ctx.lineTo.mock.calls.filter(([x]) => x > 630).length).toBeGreaterThan(20);
  });

  it('peels, rewinds and stamps without moving the reduced-motion cues', () => {
    const failed = { ...orbit, receipt: 'EMPTY', misses: 1 };
    expect(scene(wait(orbit, 4)).strip).toBeTruthy();
    expect(scene(wait(orbit, 4), true).strip).toBeNull();
    expect(scene(wait(failed, 4)).rewind).not.toEqual(scene(wait(failed, 8)).rewind);
    expect(scene(wait(failed, 4), true).rewind).toBeNull();
    expect(scene(failed).hud.receiptOffset).toBeGreaterThan(0);
    expect(scene(failed, true).hud.receiptOffset).toBe(0);
    expect(scene(orbit).legView.comb).not.toEqual(scene(wait(orbit, 90)).legView.comb);
    expect(scene(orbit).legView.comb).toEqual(scene(orbit, true).legView.comb);
  });

  it('retracts the tether, keeps the ideal guide and carries the pickup', () => {
    expect(scene(flight).tether).toBeTruthy();
    expect(scene(wait(flight, 15)).tether).toBeNull();
    expect(scene({ ...flight, k: 20 }).legView.path).toEqual(scene(orbit).legView.path);
    for (const reduced of [true, false]) {
      const ctx = recordingCtx();
      ctx.fillRect = vi.fn();
      draw(ctx, box, scene(wait(flight, 36), reduced, true));
      expect(ctx.fillRect).toHaveBeenCalledWith(-8, -8, 16, 16);
    }
  });
});
