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
    vi.unstubAllGlobals();
    root?.remove();
    root = undefined;
    pads = undefined;
  });

  it('ECHO-07 normalizes epoch taps and suppresses compatibility clicks', () => {
    mount();
    vi.stubGlobal('performance', { timeOrigin: ORIGIN, now: () => NOW });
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

    vi.stubGlobal('performance', { timeOrigin: ORIGIN, now: () => NOW });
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

  it.each(['pad', 'sound', 'outside'])('SW-014 preserves keyboard scope across review with focus on %s', (target) => {
    root = document.createElement('div');
    document.body.append(root);
    const host = document.createElement('div');
    host.tabIndex = 0;
    const outside = document.createElement('button');
    root.append(host, outside);
    const view = createView(host, vi.fn());
    const onPad = vi.fn();
    const unbind = bindPads(host, onPad);
    const render = (phase, round, elapsed) => view.render({
      mode: 'grove', phase, round, elapsed, attempts: [], offset: 0,
      stats: { score: 0, apples: 0, missed: 0 },
    });
    try {
      render('answer', 0, 7200);
      const pad = host.querySelector('[data-pad="A"]');
      const sound = host.querySelector('[data-action="sound"]');
      const focused = { pad, sound, outside }[target];
      focused.focus();
      expect(document.activeElement).toBe(focused);
      render('review', 0, 12000);
      expect(pad.disabled).toBe(true);
      expect(document.activeElement).toBe(target === 'pad' ? host : focused);

      render('answer', 1, 7200);
      document.activeElement.dispatchEvent(synthetic('keydown', NOW, { code: 'KeyD' }));
      expect(onPad.mock.calls.map(([key]) => key)).toEqual(target === 'outside' ? [] : ['D']);
    } finally {
      unbind();
      view.dispose();
    }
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
      for (const t of [13100, 13116, 13132, 13199]) audio.pump(t, ctx);
      audio.pump(0, ctx);
      expect(handle.play.mock.calls).toEqual([['tick', 1, 100]]);

      audio.reset();
      handle.play.mockClear();
      audio.pump(13000, ctx);
      audio.pump(9, ctx);
      audio.pump(500, ctx);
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

  it('routes timed keyboard taps to the host after Calibrate and Retry', async () => {
    const { create } = await import('../src/games/echo/index.js');
    root = document.createElement('div');
    root.tabIndex = 0;
    document.body.append(root);
    let now = 1000;
    let frame;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', cb => { frame = cb; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
    const game = create({ container: root, element: root, params: { sound: false } });
    try {
      for (const action of ['calibrate', 'retry']) {
        const button = root.querySelector('[data-action=' + action + ']');
        button.focus();
        button.click();
        expect(document.activeElement).toBe(root);
        for (let elapsed = 100; elapsed <= 6000; elapsed += 100) {
          now += 100;
          const next = frame;
          frame = null;
          next(now);
          if (elapsed >= 1200 && elapsed < 6000 && elapsed % 600 === 0) {
            document.activeElement.dispatchEvent(synthetic('keydown', now, { code: 'KeyA' }));
          }
        }
        expect(root.querySelector('.echo-decision').textContent).toBe('Correction +0 ms');
        expect(root.querySelector('[data-action=use]').disabled).toBe(false);
      }
    } finally {
      game.dispose();
    }
  });

  it('waits for an in-game gesture after external sound enable', async () => {
    const { create } = await import('../src/games/echo/index.js');
    root = document.createElement('div');
    document.body.append(root);
    // Count unlock attempts even when the browser denies the context.
    const context = vi.fn(function () { throw new Error('Audio denied'); });
    vi.stubGlobal('AudioContext', context);
    const game = create({ container: root, element: root, params: { sound: false } });
    try {
      const sound = root.querySelector('[data-action=sound]');
      game.setParams({ sound: true });
      expect(sound.getAttribute('aria-pressed')).toBe('true');
      expect(context).not.toHaveBeenCalled();
      root.dispatchEvent(synthetic('keydown', 1, { code: 'KeyA' }));
      expect(context).toHaveBeenCalledTimes(1);
      game.setParams({ sound: false });
      sound.click();
      expect(context).toHaveBeenCalledTimes(2);
      game.setParams({ sound: true });
      expect(context).toHaveBeenCalledTimes(2);
    } finally {
      game.dispose();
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
      expect($('[data-action="use"]').hidden).toBe(true);
      expect($('[data-action="retry"]').hidden).toBe(true);
      // At 6000 the candidate freezes and the frames stop.
      drainTo(6000);
      expect(pending).toBe(0);
      expect($('.echo-decision').textContent).toBe('Correction +80 ms');
      expect($('.echo-decision').hidden).toBe(false);

      game.pause();
      game.resume();
      expect(states.at(-1)).toBe('idle');
      expect(pending).toBe(0);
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
        phase: 'decision',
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

      // Three samples at the cutoff freeze no candidate: Use stays disabled
      // while Retry and Reset remain on screen.
      view.render(calibration([1280, 1880, 2480]));
      expect(button('retry').hidden).toBe(false);
      expect(button('reset').hidden).toBe(false);
      expect(button('use').disabled).toBe(true);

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

  it('ECHO-11 resumes reviews without harvesting twice', async () => {
    // Stated preconditions, as in ticket 10: a focusable host, grove
    // params and the frame clock drained one queued callback per 20 ms.
    // Every instant below is a multiple of 20, so boundaries land
    // exactly, and the clock is only moved directly while no frame is
    // queued. The shared engine is stubbed through mountSound in this
    // test only, so no real engine, audio context or unlock listener
    // attaches and exactly one disposal stays observable.
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    host.focus();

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

    const handle = {
      play: vi.fn(),
      setEnabled: vi.fn(),
      unlock: vi.fn(),
      stop: vi.fn(),
      dispose: vi.fn(),
    };
    const mountSpy = vi.spyOn(soundEngine, 'mountSound').mockReturnValue(handle);

    // Every lifecycle event the host would see, recorded for the
    // state-sequence and single-result assertions below.
    const states = [];
    const results = [];
    host.addEventListener('game-state', (event) => states.push(event.detail.state));
    host.addEventListener('game-result', (event) => results.push(event.detail));

    let game = null;
    try {
      const { create } = await import('../src/games/echo/index.js');
      game = create({
        container: host,
        params: { mode: 'grove', sound: true },
        element: host,
      });
      expect(states).toEqual(['idle']);

      const $ = (selector) => host.querySelector(selector);
      // Every tap drains the queued frames up to its instant first, so
      // the frame clock never falls more than 20 ms behind the tap.
      const tap = (code, at) => {
        drainTo(at);
        host.dispatchEvent(synthetic('keydown', at, { code }));
      };

      // Play at 0.
      $('button[data-action="play"]').click();
      expect(document.activeElement).toBe(host);
      expect(states.at(-1)).toBe('countdown');

      // Pause at 1500, inside the call.
      drainTo(1500);
      expect(states.at(-1)).toBe('running');
      game.pause();
      expect(states.at(-1)).toBe('paused');
      // A second pause is redundant and ignored.
      game.pause();
      expect(states.at(-1)).toBe('paused');
      // Gameplay input stays blocked while paused: the tap never
      // reaches the scheduler, so no tap voice leaves the engine.
      handle.play.mockClear();
      host.dispatchEvent(synthetic('keydown', 1500, { code: 'KeyA' }));
      expect(handle.play).not.toHaveBeenCalled();

      // Resume twice at 5000: the count-in replays once from the
      // resume instant, and the second call is redundant.
      clock = 5000;
      game.resume();
      expect(states.at(-1)).toBe('countdown');
      // The callback the resume queued; every later pause, reset or
      // teardown retires it for good.
      const staleFrame = frameCb;
      game.resume();
      expect(states.at(-1)).toBe('countdown');
      expect(pending).toBe(1);

      // The recovered count-in holds until 6200, where bird A first
      // sings the call.
      drainTo(6180);
      expect(states.at(-1)).toBe('countdown');
      drainTo(6200);
      expect($('[data-bird="A"]').dataset.singing).toBe('true');
      expect(states.at(-1)).toBe('running');

      // Hit A, S and A exactly on their centers: 7200, 8400 and 9600
      // elapsed from the recovered origin of 5000.
      tap('KeyA', 12200);
      tap('KeyS', 13400);
      tap('KeyA', 14600);

      // The review commits 400 at 17000; the pause lands at 17100
      // inside the review.
      drainTo(17000);
      expect($('.echo-score').textContent).toBe('Score 400 / 4800');
      drainTo(17100);
      game.pause();
      expect(states.at(-1)).toBe('paused');

      // Resume at 30000: the review's two pulses replay from the
      // resume instant without harvesting again, so the score holds
      // 400 through 31199 — the last frame on the grid is 31180.
      clock = 30000;
      game.resume();
      expect(states.at(-1)).toBe('running');
      expect($('.echo-score').textContent).toBe('Score 400 / 4800');
      drainTo(31180);
      expect($('.echo-score').textContent).toBe('Score 400 / 4800');

      // Round 2 opens at 31200.
      drainTo(31200);
      expect($('.echo-round').textContent).toBe('Round 2 / 8');

      // Muting at 31300 preserves the round. Round 2 opened at 31200
      // and its count-in holds the host on countdown until the call at
      // 32400; only a tempo change resets to idle.
      drainTo(31300);
      game.setParams({ sound: false });
      expect(states.at(-1)).toBe('countdown');
      expect($('.echo-round').textContent).toBe('Round 2 / 8');
      expect(handle.setEnabled).toHaveBeenCalledWith(false);

      // A tempo change at 31400 resets to idle mid-round, clearing the
      // score.
      drainTo(31400);
      game.setParams({ mode: 'dusk' });
      expect(states.at(-1)).toBe('idle');
      expect($('.echo-score').textContent).toBe('Score 0 / 4800');

      // The retired frame callback stays retired; disposing twice keeps
      // exactly one disposal, no surviving frames, no children and no
      // result for the abandoned run.
      staleFrame();
      game.dispose();
      game.dispose();
      expect(pending).toBe(0);
      expect(host.children).toHaveLength(0);
      expect(handle.dispose).toHaveBeenCalledTimes(1);
      expect(results).toEqual([]);
    } finally {
      game?.dispose();
      mountSpy.mockRestore();
      vi.unstubAllGlobals();
      host.remove();
    }
  });

  it('ECHO-11 keeps one result when a listener restarts during results', async () => {
    // Stated preconditions, as in the gate above: a focusable host,
    // grove params with sound on, the frame clock drained one queued
    // callback per 20 ms and the shared engine stubbed through
    // mountSound, so no real engine, audio context or unlock listener
    // attaches. Every instant below is a multiple of 20, so boundaries
    // land exactly, and the clock is only moved directly while no
    // frame is queued.
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    host.focus();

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

    const handle = {
      play: vi.fn(),
      setEnabled: vi.fn(),
      unlock: vi.fn(),
      stop: vi.fn(),
      dispose: vi.fn(),
    };
    const mountSpy = vi.spyOn(soundEngine, 'mountSound').mockReturnValue(handle);

    // Every lifecycle event the host would see, recorded for the
    // state-sequence and single-result assertions below. The listener
    // under test restarts the game the moment a results transition
    // publishes, once armed.
    const states = [];
    const results = [];
    let restartOnResults = false;
    let game = null;
    host.addEventListener('game-state', (event) => {
      states.push(event.detail.state);
      if (event.detail.state === 'results' && restartOnResults) game.restart();
    });
    host.addEventListener('game-result', (event) => results.push(event.detail));

    try {
      const { create } = await import('../src/games/echo/index.js');
      game = create({
        container: host,
        params: { mode: 'grove', sound: true },
        element: host,
      });

      const $ = (selector) => host.querySelector(selector);
      // Every tap drains the queued frames up to its instant first, so
      // the frame clock never falls more than 20 ms behind the tap.
      const tap = (code, at) => {
        drainTo(at);
        host.dispatchEvent(synthetic('keydown', at, { code }));
      };

      // Run one finishes unopposed: play at 0, round one's three notes
      // hit exactly on their centers — 7200, 8400 and 9600 elapsed —
      // for a clean 400, and the remaining seven rows run their fixed
      // course untouched. The run reaches results at 105600 and owes
      // exactly one result carrying the run's stats and the new best.
      $('button[data-action="play"]').click();
      expect(states.at(-1)).toBe('countdown');
      tap('KeyA', 7200);
      tap('KeyS', 8400);
      tap('KeyA', 9600);
      drainTo(105600);
      expect(states.at(-1)).toBe('results');
      expect(states.filter((state) => state === 'results')).toHaveLength(1);
      expect(pending).toBe(0);
      expect(results).toHaveLength(1);
      expect(results[0]).toEqual({
        name: 'echo',
        mode: 'grove',
        stats: {
          perfect: 3, good: 0, wrong: 0, missed: 37, extras: 0,
          score: 400, apples: 1, crown: false,
        },
        best: 400,
      });

      // Run two re-opens at 105600 and runs the same eight rows
      // untouched. This time the armed listener restarts the game
      // inside the results dispatch: the transition still publishes,
      // the latched report still leaves the host exactly once with the
      // best run one earned, and the restart retires the chain for
      // good — no frame is rescheduled.
      game.restart();
      expect(states.at(-1)).toBe('idle');
      restartOnResults = true;
      $('button[data-action="play"]').click();
      expect(states.at(-1)).toBe('countdown');
      drainTo(211200);
      expect(states.at(-2)).toBe('results');
      expect(states.at(-1)).toBe('idle');
      expect(states.filter((state) => state === 'results')).toHaveLength(2);
      expect(pending).toBe(0);
      expect(results).toHaveLength(2);
      expect(results[1]).toEqual({
        name: 'echo',
        mode: 'grove',
        stats: {
          perfect: 0, good: 0, wrong: 0, missed: 40, extras: 0,
          score: 0, apples: 0, crown: false,
        },
        best: 400,
      });
    } finally {
      game?.dispose();
      mountSpy.mockRestore();
      vi.unstubAllGlobals();
      host.remove();
    }
  });

  it('ECHO-12 mounts through the registry and reports one harvest', async () => {
    // Stated preconditions, as in tickets 10 and 11: the frame clock
    // drained one queued callback per 20 ms, the clock moved directly
    // only while no frame is queued, and both observers stay stubbed as
    // chess-ui's dispose audit does. Every stubbed global is restored
    // before the next test runs.
    vi.restoreAllMocks();
    const registry = await import('../src/index.js');
    expect(registry.GAME_NAMES.filter((name) => name === 'echo')).toHaveLength(1);
    expect(typeof registry.GAMES.echo).toBe('function');
    const loaded = await registry.GAMES.echo();
    expect(Object.keys(loaded).sort()).toEqual(['create', 'meta']);
    expect(registry.GAME_INFO.echo.title).toBe('Echo Orchard');
    expect(registry.GAME_INFO.echo.tag).toBe('rhythm');
    expect(registry.GAME_INFO.echo.blurb).toBe(loaded.meta.blurb);

    // The frame clock: one queued callback per requestAnimationFrame.
    // The drain steps at most 20 ms so pulse boundaries land exactly,
    // and lands exactly on off-grid instants like 105599.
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
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const drain = (step = 20) => {
      clock += step;
      const cb = frameCb;
      frameCb = null;
      if (cb) {
        pending -= 1;
        cb(clock);
      }
    };
    const drainTo = (target) => {
      while (clock < target) drain(Math.min(20, target - clock));
    };
    // Uncaptured macrotask turns let the host's mutation observer
    // deliver an attribute change to the mount.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    // The real host element, configured before it ever touches the page:
    // name echo and a stringified sound are both attribute values the
    // host coerces through the schema before the mount is built.
    const el = document.createElement('arcade-game');
    el.setAttribute('name', 'echo');
    el.setAttribute('sound', 'false');
    expect(el.game).toBe(null);

    const results = [];
    el.addEventListener('game-result', (event) => results.push(event));
    const ready = new Promise((resolve) => {
      el.addEventListener('game-ready', () => resolve(), { once: true });
    });

    try {
      document.body.append(el);
      await ready;

      // The mount reads the muted sound off its attributes: the toggle
      // renders unpressed, proving the string coerced to boolean false.
      expect(
        el.querySelector('[data-action="sound"]').getAttribute('aria-pressed'),
      ).toBe('false');

      // The idle scene carries the cartridge emblem the registry cannot:
      // the spec's forked twig with two facing teardrop birds and a
      // hollow apple between their beaks, seed marks cut into it.
      const emblem = el.querySelector('.echo-emblem');
      expect(emblem).not.toBeNull();
      expect(emblem.getAttribute('viewBox')).toBe('0 0 32 32');
      expect(emblem.getAttribute('aria-label')).toBe(
        'Forked twig with two facing birds and a hollow apple',
      );

      // Tempo to dusk through the attribute: the host's mutation
      // observer delivers it and the mount resets to idle; idle over
      // idle publishes no state of its own.
      el.setAttribute('mode', 'dusk');
      await settle();
      await settle();
      expect(el.querySelector('[data-action="play"]').hidden).toBe(false);
      expect(el.querySelector('.echo-score').textContent).toBe('Score 0 / 4800');

      // Play opens the dusk run; the first call lands at pulse two,
      // 840 ms after the run origin, and the count-in holds until then.
      el.querySelector('[data-action="play"]').click();
      drainTo(820);
      expect(el.querySelector('[data-bird="A"]').dataset.singing).toBe('false');
      drainTo(840);
      expect(el.querySelector('[data-bird="A"]').dataset.singing).toBe('true');

      // Restart clears the dusk run, removing the mode attribute
      // returns the mount to the grove default, and the grove run
      // re-anchors at a fresh run-relative zero.
      el.game.restart();
      el.removeAttribute('mode');
      await settle();
      await settle();
      expect(el.querySelector('.echo-score').textContent).toBe('Score 0 / 4800');
      clock = 0;
      el.querySelector('[data-action="play"]').click();

      // The grove answers: A at 7200 arrives by pointerdown plus the
      // compatibility click that must not double-fire, S at 8400 and A
      // at 9600 by scoped keyboard, each drained to its instant first
      // so the stamp never runs ahead of the clock. Then silence for
      // the remaining seven rows.
      const padA = el.querySelector('[data-pad="A"]');
      drainTo(7200);
      padA.dispatchEvent(synthetic('pointerdown', 7200, { button: 0 }));
      padA.dispatchEvent(synthetic('click', 7200, { detail: 1 }));
      drainTo(8400);
      el.dispatchEvent(synthetic('keydown', 8400, { code: 'KeyS' }));
      drainTo(9600);
      el.dispatchEvent(synthetic('keydown', 9600, { code: 'KeyA' }));

      // One millisecond short of the end nothing reports; on the
      // instant the eighth review closes, exactly one bubbling composed
      // report carries the run's stats and the best this mount earned.
      drainTo(105599);
      expect(results).toHaveLength(0);
      drainTo(105600);
      expect(results).toHaveLength(1);
      expect(results[0].bubbles).toBe(true);
      expect(results[0].composed).toBe(true);
      expect(results[0].detail).toEqual({
        name: 'echo',
        mode: 'grove',
        stats: {
          perfect: 3, good: 0, wrong: 0, missed: 37, extras: 0,
          score: 400, apples: 1, crown: false,
        },
        best: 400,
      });

      // A redundant resume after the finish resurrects nothing, the
      // clock runs past the end, and removing the element twice leaves
      // exactly one result, no frames and no children behind.
      el.game.resume();
      drainTo(106000);
      el.remove();
      el.remove();
      expect(results).toHaveLength(1);
      expect(pending).toBe(0);
      expect(el.childNodes).toHaveLength(0);
      expect(el.game).toBe(null);
    } finally {
      el.remove();
    }
  });
});