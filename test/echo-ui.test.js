import { afterEach, describe, expect, it, vi } from 'vitest';

import * as soundEngine from '../src/audio/sound.js';
import { createAudio } from '../src/games/echo/audio.js';
import { bindPads, eventMs } from '../src/games/echo/input.js';
import { createView } from '../src/games/echo/view.js';

const ORIGIN = 1700000000000;
const NOW = 7300;

// Synthetic events carry a test-only timestamp. The adapter reads the
// standard `timeStamp`; the value is injected here so the production
// module never grows a test hook.
function synthetic(type, stamp, init = {}) {
  const Ctor = type.startsWith('key')
    ? KeyboardEvent
    : typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  const event = new Ctor(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'timeStamp', { value: stamp, configurable: true });
  return event;
}

describe('echo ui', () => {
  let root;
  let pads;

  // A focusable host wrapping four pads, each holding a nested SVG mark,
  // mirroring the rendered orchard.
  function mount() {
    root = document.createElement('div');
    root.tabIndex = 0;
    document.body.append(root);
    pads = {};
    for (const key of ['A', 'S', 'D', 'F']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.pad = key;
      button.innerHTML =
        '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4"/></svg>';
      root.append(button);
      pads[key] = button;
    }
    root.focus();
  }

  afterEach(() => {
    vi.restoreAllMocks();
    root?.remove();
    root = undefined;
    pads = undefined;
  });

  it('ECHO-07 normalizes epoch taps and suppresses compatibility clicks', () => {
    mount();
    // The adapter takes the round origin from performance.now() at bind and
    // the clock at each handler entry; the test pins both values.
    vi.spyOn(performance, 'now').mockReturnValueOnce(ORIGIN).mockReturnValue(NOW);
    const onPad = vi.fn();
    const unbind = bindPads(root, onPad);

    // Pad A receives an epoch-stamped pointerdown, then the events a real
    // tap also produces that must not double-fire.
    pads.A.dispatchEvent(synthetic('pointerdown', ORIGIN + 7255.5, { button: 0 }));
    pads.A.dispatchEvent(synthetic('pointerup', ORIGIN + 7255.5, { button: 0 }));
    pads.A.dispatchEvent(synthetic('click', ORIGIN + 7255.5, { detail: 1 }));
    // Autorepeat and a modified shortcut are both rejected.
    root.dispatchEvent(synthetic('keydown', NOW, { code: 'KeyA', repeat: true }));
    root.dispatchEvent(synthetic('keydown', NOW, { code: 'KeyD', ctrlKey: true }));
    // A bare relative stamp is used directly.
    root.dispatchEvent(synthetic('keydown', 7260, { code: 'KeyS' }));
    // A zero-detail click is accessible activation, not compatibility.
    pads.F.dispatchEvent(synthetic('click', 0, { detail: 0 }));

    expect(onPad.mock.calls).toEqual([
      ['A', 7255.5, NOW],
      ['S', 7260, NOW],
      ['F', NOW, NOW],
    ]);

    // The first tap against a fractional origin leaves a fractional
    // elapsed that rounds to the nearest millisecond for the judge.
    const fractional = eventMs(ORIGIN + 7255.5, NOW, ORIGIN + 55.25);
    expect(fractional).toBe(7200.25);
    expect(Math.round(fractional)).toBe(7200);

    // A future stamp is clamped to now, never ahead of the clock.
    expect(eventMs(ORIGIN + 7310, NOW, ORIGIN)).toBe(NOW);

    // Unbind removes the listeners; D yields no fourth call.
    unbind();
    pads.D.dispatchEvent(synthetic('pointerdown', ORIGIN + 7261, { button: 0 }));
    expect(onPad).toHaveBeenCalledTimes(3);
  });

  it('ECHO-07 ignores pads outside the delegated root', () => {
    // The root sits inside an outer matching pad button. An ancestor lookup
    // from a non-pad child of the root would forward a tap belonging to a
    // pad outside the delegated scope, so containment decides the match.
    const outer = document.createElement('button');
    outer.type = 'button';
    outer.dataset.pad = 'D';
    root = document.createElement('div');
    root.tabIndex = 0;
    outer.append(root);
    document.body.append(outer);

    const plain = document.createElement('span');
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.dataset.pad = 'S';
    pad.innerHTML =
      '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4"/></svg>';
    root.append(plain, pad);
    root.focus();

    vi.spyOn(performance, 'now').mockReturnValueOnce(ORIGIN).mockReturnValue(NOW);
    const onPad = vi.fn();
    const unbind = bindPads(root, onPad);

    // Neither the tap nor the accessible activation on the plain child may
    // surface the outer D pad.
    plain.dispatchEvent(synthetic('pointerdown', ORIGIN + 7255, { button: 0 }));
    plain.dispatchEvent(synthetic('click', ORIGIN + 7256, { detail: 0 }));
    expect(onPad).not.toHaveBeenCalled();

    // A pad actually contained by the root still forwards.
    pad.dispatchEvent(synthetic('pointerdown', ORIGIN + 7257, { button: 0 }));
    expect(onPad.mock.calls).toEqual([['S', 7257, NOW]]);

    unbind();
    outer.remove();
  });

  it('ECHO-08 erases the call before the first early answer', () => {
    // The gate renders synthetic grove snapshots straight into the view,
    // so every expectation below is hardcoded against the ticket times.
    const host = document.createElement('div');
    document.body.append(host);

    // Reduced motion is a stated precondition: the view must observe it
    // through matchMedia and keep every timestamp identical.
    const reduceQuery = '(prefers-reduced-motion: reduce)';
    const realMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === reduceQuery,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });

    const onAction = vi.fn();
    const view = createView(host, onAction);
    try {
      const root = host.firstElementChild;
      expect(root).not.toBeNull();
      expect(root.getAttribute('data-reduced-motion')).toBe('true');

      // One grove round-one snapshot, re-stamped per checkpoint.
      const snap = (phase, elapsed, attempts = []) => ({
        mode: 'grove',
        offset: 0,
        origin: 0,
        round: 0,
        phase,
        elapsed,
        attempts,
        records: [],
        stats: {
          perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0,
          score: 0, apples: 0, crown: false,
        },
      });

      // The call reveals: bird A sings only inside [1200, 1360), the
      // pocket prefix grows to "A–" once the rest pulse begins at 1800.
      const singing = () =>
        ['A', 'S', 'D', 'F'].find(
          (key) => root.querySelector(`[data-bird="${key}"]`).dataset.singing === 'true',
        ) ?? null;
      const expectedMarks = () =>
        [...root.querySelectorAll('.echo-strip-expected .echo-cell-mark')].map(
          (cell) => cell.textContent,
        );
      const actualMarks = () =>
        [...root.querySelectorAll('.echo-strip-actual .echo-cell-mark')].map(
          (cell) => cell.textContent,
        );

      view.render(snap('call', 1200));
      const padNodes = [...root.querySelectorAll('button[data-pad]')];
      expect(padNodes).toHaveLength(4);
      expect(singing()).toBe('A');
      expect(expectedMarks().join('')).toBe('A');

      view.render(snap('call', 1359));
      expect(singing()).toBe('A');

      view.render(snap('call', 1360));
      expect(singing()).toBeNull();

      view.render(snap('call', 1800));
      expect(singing()).toBeNull();
      expect(expectedMarks().join('')).toBe('A–');

      // Handover erases the whole call before any early answer lands.
      view.render(snap('ready', 6000));
      expect(expectedMarks()).toEqual(['', '', '', '', '', '', '', '']);

      // The first early answer: D stamped at 7060, exactly −good against
      // pocket zero, shows in the actual strip alone.
      view.render(snap('answer', 7200, [['D', 7060]]));
      expect(actualMarks()).toEqual(['D', '', '', '', '', '', '', '']);
      expect(expectedMarks()).toEqual(['', '', '', '', '', '', '', '']);

      // Review compares both strips: the wrong D keeps its signed error,
      // untouched notes 2 and 4 become crosses, and nothing counted extra.
      view.render(snap('review', 12000, [['D', 7060]]));
      expect(expectedMarks().join('')).toBe('A–S–A–––');
      expect(actualMarks()).toEqual(['D', '–', '✕', '–', '✕', '–', '–', '–']);
      expect(
        root.querySelector('.echo-strip-actual .echo-cell[data-index="0"] .echo-cell-sub')
          .textContent,
      ).toBe('-140');
      expect(root.querySelector('.echo-extras').textContent).toBe('0');

      // The pad nodes survive every render above untouched.
      expect([...root.querySelectorAll('button[data-pad]')]).toEqual(padNodes);
    } finally {
      view.dispose();
      expect(host.children).toHaveLength(0);
      if (realMatchMedia === undefined) delete window.matchMedia;
      else window.matchMedia = realMatchMedia;
      host.remove();
    }
  });

  it('ECHO-09 consumes late pulses without a catch-up chord', () => {
    // A stand-in for the arcade element: the mount is spied in this test
    // only, so no real engine, audio context or unlock listener attaches.
    const element = document.createElement('div');
    document.body.append(element);

    // A fake handle records every play call and forwarded control, and
    // the spy hands this one handle back for the single mount.
    const handle = {
      play: vi.fn(),
      setEnabled: vi.fn(),
      unlock: vi.fn(),
      stop: vi.fn(),
      dispose: vi.fn(),
    };
    const mountSpy = vi.spyOn(soundEngine, 'mountSound').mockReturnValue(handle);

    try {
      // Grove params: the scheduler mounts the shared engine exactly once
      // around params.sound.
      const audio = createAudio(element, { mode: 'grove', sound: true });
      expect(mountSpy).toHaveBeenCalledTimes(1);
      expect(mountSpy.mock.calls[0]).toEqual([element, 'echo', true]);

      // The grove row one context with every identifier stated: the row
      // A.S.A..., a live run, a nonfinal row and no calibration.
      const ctx = { row: 'A.S.A...', run: true, final: false, calibrating: false };

      // The count-in frames: pump 0, 500, 1099 schedules the leading
      // ticks only, then the call history clears without the cursor
      // resetting.
      audio.pump(0, ctx);
      audio.pump(500, ctx);
      audio.pump(1099, ctx);
      handle.play.mockClear();

      // The late frames: 1100 catches pulse two inside the lookahead,
      // 1110 and 1200 miss it, 1801 arrives past pulse three's center and
      // consumes it silently, and 2300 catches pulse four with its S.
      audio.pump(1100, ctx);
      audio.pump(1110, ctx);
      audio.pump(1200, ctx);
      audio.pump(1801, ctx);
      audio.pump(2300, ctx);

      // Exactly the caught pulse-two tick with its A and the caught
      // pulse-four tick with its S — and no late 1800 tick anywhere.
      expect(handle.play.mock.calls).toEqual([
        ['tick', 1, 100],
        ['A', 1, 100],
        ['tick', 1, 100],
        ['S', 1, 100],
      ]);

      // Reset stops the queued voices and rewinds the cursor; the next
      // pump skips the expired beats instead of replaying them.
      handle.play.mockClear();
      audio.reset();
      expect(handle.stop).toHaveBeenCalledTimes(1);
      audio.pump(1201, ctx);
      expect(handle.play).not.toHaveBeenCalled();

      // A fresh nonfinal row: pump 13000 consumes the whole round
      // silently, the history clears after it, pump 13100 lands the next
      // count-in tick at 13200, the cursor rolls over, and pump 0 at the
      // new elapsed finds nothing to catch up on.
      audio.reset();
      handle.play.mockClear();
      audio.pump(13000, ctx);
      handle.play.mockClear();
      audio.pump(13100, ctx);
      audio.pump(0, ctx);
      expect(handle.play.mock.calls).toEqual([['tick', 1, 100]]);

      // Dispose once: the guard keeps a second dispose from reaching the
      // shared engine twice.
      audio.dispose();
      expect(handle.dispose).toHaveBeenCalledTimes(1);
    } finally {
      mountSpy.mockRestore();
      element.remove();
    }
  });

  it('ECHO-10 applies calibration to answers without moving the call', async () => {
    // Stated preconditions: a focusable div, sound false and no
    // AudioContext (happy-dom provides none, and the mount is never
    // unlocked because sound stays off).
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    host.focus();

    // The frame clock: one queued callback per requestAnimationFrame,
    // drained one frame per 20 ms. Every pulse offset from an origin is
    // a multiple of 20, so boundaries land exactly; the clock is only
    // moved directly while no frame is queued.
    let clock = 0;
    let frameCb = null;
    let pending = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      pending += 1;
      frameCb = cb;
      return pending;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {
      pending = 0;
      frameCb = null;
    });
    const drain = () => {
      clock += 20;
      const cb = frameCb;
      frameCb = null;
      if (cb) {
        pending -= 1;
        cb(clock);
      }
    };
    const drainTo = (target) => {
      while (clock < target) drain();
    };

    // Every lifecycle event the host would see, recorded for the
    // no-game-ready and game-state assertions below.
    const states = [];
    const ready = [];
    host.addEventListener('game-state', (event) => states.push(event.detail.state));
    host.addEventListener('game-ready', (event) => ready.push(event.detail));

    let game = null;
    try {
      const { create } = await import('../src/games/echo/index.js');
      game = create({ container: host, params: { mode: 'grove', sound: false }, element: host });

      // create mounts idle and emits no game-ready; the host owns that.
      expect(ready).toEqual([]);
      expect(states).toEqual(['idle']);
      const $ = (selector) => host.querySelector(selector);
      const click = (action) => $(`button[data-action="${action}"]`).click();
      // Every tap drains the queued frames up to its instant first, so
      // the frame clock never falls more than 20 ms behind the tap and
      // no input ever meets a recovery gap.
      const tap = (code, at) => {
        drainTo(at);
        host.dispatchEvent(synthetic('keydown', at, { code }));
      };

      // Calibration at 0: two lead beats, then taps 80 ms past each of
      // the first six flash centers.
      click('calibrate');
      expect(states.at(-1)).toBe('running');
      for (const at of [1280, 1880, 2480, 3080, 3680, 4280]) {
        tap('KeyA', at);
      }
      // At 6000 the candidate freezes and the frames stop.
      drainTo(6000);
      expect(pending).toBe(0);
      expect($('.echo-decision').textContent).toBe('Correction +80 ms');
      expect($('.echo-decision').hidden).toBe(false);

      // Use saves the correction in this instance; Play starts at 6100.
      click('use');
      expect(states.at(-1)).toBe('idle');
      clock = 6100;
      click('play');
      expect(document.activeElement).toBe(host);
      expect(states.at(-1)).toBe('countdown');

      // The call opens at 7300: bird A sings exactly at the boundary.
      drainTo(7280);
      expect($('[data-bird="A"]').dataset.singing).toBe('false');
      drain();
      expect(clock).toBe(7300);
      expect($('[data-bird="A"]').dataset.singing).toBe('true');

      // The answer taps, each 80 ms past its center with the correction
      // in force: three perfects and a clean apple. With no correction
      // these same stamps would earn 280, not 400.
      tap('KeyA', 13380);
      tap('KeyS', 14580);
      tap('KeyA', 15780);
      expect(states.at(-1)).toBe('running');

      // At 18100 the round commits: 400 points, three zero errors.
      drainTo(18100);
      expect($('.echo-score').textContent).toBe('Score 400 / 4800');
      expect($('.echo-stat[data-stat="wrong"]').textContent).toBe('0');
      expect($('.echo-stat[data-stat="missed"]').textContent).toBe('0');
      expect($('.echo-stat[data-stat="extras"]').textContent).toBe('0');
      // The three note error labels each read +0: the correction put every
      // tap exactly on its center, not merely a clean score.
      const errors = [...host.querySelectorAll('.echo-strip-actual .echo-cell-sub')]
        .map((sub) => sub.textContent)
        .filter((text) => text !== '');
      expect(errors).toEqual(['+0', '+0', '+0']);
      expect(pending).toBe(1);
      expect(ready).toEqual([]);

      // A 251 ms jump with no intermediate frames recovers: the review
      // replays at 400 without rescoring, then round 2 opens at 19551
      // with regular frames restored. drain advances the clock before it
      // fires the queued frame, so it parks one tick short of the target.
      clock = 18351 - 20;
      drain();
      expect(clock).toBe(18351);
      expect(states.at(-1)).toBe('running');
      expect($('.echo-score').textContent).toBe('Score 400 / 4800');
      expect(pending).toBe(1);
      drainTo(19551);
      expect($('.echo-round').textContent).toBe('Round 2 / 8');
      expect(pending).toBe(1);
      // Regular frames restored: the next pulse boundary still lands.
      drainTo(20751);
      expect($('[data-bird="D"]').dataset.singing).toBe('true');
    } finally {
      game?.dispose();
      vi.unstubAllGlobals();
      host.remove();
    }
  });

  it('ECHO-10 keeps retry and reset available when calibration samples fall short', () => {
    // The gate above covers the six-sample path; this guards the
    // insufficient one. At the 6000 ms cutoff a short session freezes no
    // candidate, yet Retry and Reset must stay reachable so the player can
    // still restart or save zero. Only Use waits on a valid correction.
    const host = document.createElement('div');
    document.body.append(host);
    const onAction = vi.fn();
    const view = createView(host, onAction);
    try {
      const root = host.firstElementChild;
      const calibration = (times) => ({
        mode: 'grove',
        offset: 0,
        origin: 0,
        round: 0,
        phase: 'calibrating',
        elapsed: 6000,
        attempts: [],
        records: [],
        stats: {
          perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0,
          score: 0, apples: 0, crown: false,
        },
        times,
      });
      const button = (action) => root.querySelector(`button[data-action="${action}"]`);

      // Three samples at the cutoff freeze no candidate: Use stays hidden
      // while Retry and Reset remain on screen.
      view.render(calibration([1280, 1880, 2480]));
      expect(button('retry').hidden).toBe(false);
      expect(button('reset').hidden).toBe(false);
      expect(button('use').hidden).toBe(true);

      // Both escapes still forward their actions to the host.
      button('retry').click();
      button('reset').click();
      expect(onAction.mock.calls).toEqual([['retry'], ['reset']]);

      // Six valid samples reveal Use beside the standing pair.
      view.render(calibration([1280, 1880, 2480, 3080, 3680, 4280]));
      expect(button('use').hidden).toBe(false);
      expect(button('retry').hidden).toBe(false);
      expect(button('reset').hidden).toBe(false);
    } finally {
      view.dispose();
      host.remove();
    }
  });
});