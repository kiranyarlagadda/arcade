import { afterEach, expect, it, vi } from 'vitest';
import { create } from '../src/games/fold/index.js';
import { createView } from '../src/games/fold/view.js';
import { start, step } from '../src/games/fold/rules.js';
import { mountSound } from '../src/audio/sound.js';

it('FOLD-07 separates live ink from the selected ghost', () => {
  // The fixture is a plain attached div and real runs — no custom element.
  const host = document.createElement('div');
  document.body.appendChild(host);
  const view = createView(host);

  try {
    // ---- Launch 1 V3: live ink at A3, the selected ghost at F3.
    view.render({ run: start(1), selected: 'V3', best: 0, paused: false });
    const root = host.querySelector('.fold-root');
    expect(root).toBeTruthy();
    expect(root.querySelector('style')).toBeTruthy();
    expect(root.querySelector('svg')).toBeTruthy();

    const solid = root.querySelector('[data-ink="solid"]');
    expect(solid).toBeTruthy();
    expect(solid.getAttribute('data-cell')).toBe('1,3');
    expect(solid.getAttribute('transform')).toBe('translate(100,300)');

    const ghost = root.querySelector('[data-ink="ghost"]');
    expect(ghost).toBeTruthy();
    expect(ghost.getAttribute('data-cell')).toBe('6,3');
    expect(ghost.getAttribute('transform')).toBe('translate(600,300)');

    const seam = root.querySelector('[data-seam]');
    expect(seam.getAttribute('data-seam')).toBe('V3');
    expect(seam.getAttribute('x1')).toBe('350');
    expect(seam.getAttribute('x2')).toBe('350');

    const status = root.querySelector('[role="status"]');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('Fold along the dots to print your boat at F3.');

    const fold = root.querySelector('[data-action="fold"]');
    const undo = root.querySelector('[data-action="undo"]');
    expect(fold.disabled).toBe(false);
    expect(undo.disabled).toBe(true); // disabled at launch
    expect(root.querySelector('[data-action="restart"]')).toBeTruthy();
    expect(root.querySelector('[data-crease="V3"]')).toBeTruthy();
    expect(root.querySelector('[data-action="next"]')).toBeNull();

    // ---- Controls stay stable across redraws: the same Fold node survives.
    view.render({ run: start(4), selected: 'V2', best: 0, paused: false });
    expect(root.querySelector('[data-action="fold"]')).toBe(fold);
    expect(root.querySelector('[data-action="undo"]')).toBe(undo);

    // ---- Launch 4 V2 carries the boat off the chart: Off sheet.
    expect(status.textContent).toBe('Off sheet');
    expect(root.querySelector('[data-ink="ghost"]')).toBeNull();
    expect(fold.disabled).toBe(true);

    // ---- Launch 4 H3 lands on reef F2: Reef.
    view.render({ run: start(4), selected: 'H3', best: 0, paused: false });
    expect(status.textContent).toBe('Reef');
    expect(root.querySelector('[data-ink="ghost"]')).toBeNull();
    expect(fold.disabled).toBe(true);

    // ---- Stage 2 after H3 V3 with H3 selected: docked, one punch missing.
    let elbow = start(2);
    elbow = step(elbow, 'H3');
    elbow = step(elbow, 'V3');
    expect(elbow.frames[2]).toEqual({ cell: [5, 5], punches: 0, via: 'V3' });

    view.render({ run: elbow, selected: 'H3', best: 0, paused: false });
    expect(status.textContent).toBe('Missing ① at E2');
    const lateGhost = root.querySelector('[data-ink="ghost"]');
    expect(lateGhost.getAttribute('data-cell')).toBe('5,2');
    expect(lateGhost.getAttribute('transform')).toBe('translate(500,200)');
    expect(root.querySelector('[data-action="next"]')).toBeNull();
    expect(fold.disabled).toBe(false);

    // ---- Dispose removes only owned content.
    const foreign = document.createElement('p');
    foreign.textContent = 'not mine';
    host.appendChild(foreign);
    view.dispose();
    expect(host.querySelector('.fold-root')).toBeNull();
    expect(host.querySelector('style')).toBeNull();
    expect(host.contains(foreign)).toBe(true);
    view.dispose(); // a second dispose stays safe
  } finally {
    host.remove();
  }
});

// ---- FOLD-08 helpers. mountDirect attaches a focusable host, subscribes
// to its events before create and disposes after each test.
const mounted = [];

/**
 * @param {number} stage
 */
function mountDirect(stage) {
  const host = document.createElement('div');
  host.tabIndex = 0; // focusable, so host focus exists for later tickets
  document.body.appendChild(host);
  const states = [];
  const results = [];
  host.addEventListener('game-state', (event) => states.push(event.detail));
  host.addEventListener('game-result', (event) => results.push(event.detail));
  const instance = create({ container: host, params: { stage, sound: false }, element: host });
  mounted.push({ host, instance });
  return { host, instance, states, results };
}

afterEach(() => {
  while (mounted.length > 0) {
    const { host, instance } = mounted.pop();
    instance.dispose();
    host.remove();
  }
});

it('FOLD-08 settles each arrival once and retains the better fare', () => {
  const first = mountDirect(2);

  // Click Fold on 2: B2 folds across V3 to E2 and punches ①.
  const root = first.host.querySelector('.fold-root');
  root.querySelector('[data-action="fold"]').click();
  expect(first.states).toEqual([{ state: 'running' }]);
  expect(first.results).toEqual([]);

  // Select H3, click Fold: E2 folds to E5, the dock, with every punch.
  root.querySelector('[data-crease="H3"]').click();
  root.querySelector('[data-action="fold"]').click();
  expect(first.states).toEqual([{ state: 'running' }, { state: 'results' }]);
  expect(first.results).toEqual([
    {
      name: 'fold',
      mode: 'stage',
      stats: { stage: 2, moves: 2, par: 2, score: 1000 },
      best: 1000,
    },
  ]);

  // Results hide Undo and Fold.
  expect(root.querySelector('[data-action="undo"]')).toBeNull();
  expect(root.querySelector('[data-action="fold"]')).toBeNull();

  // Replay, click through H3 V3 H3 H3: the longer route still docks.
  root.querySelector('[data-action="replay"]').click();
  expect(first.states).toEqual([
    { state: 'running' },
    { state: 'results' },
    { state: 'running' },
  ]);
  for (const crease of ['H3', 'V3', 'H3', 'H3']) {
    root.querySelector(`[data-crease="${crease}"]`).click();
    root.querySelector('[data-action="fold"]').click();
  }
  expect(first.states).toEqual([
    { state: 'running' },
    { state: 'results' },
    { state: 'running' },
    { state: 'results' },
  ]);
  // The second detail prices the four-fold route at 850; best stays 1000.
  expect(first.results).toHaveLength(2);
  expect(first.results[1]).toEqual({
    name: 'fold',
    mode: 'stage',
    stats: { stage: 2, moves: 4, par: 2, score: 850 },
    best: 1000,
  });

  // A second direct mount starts without that best: the same long route
  // prices at 850 and reports 850 as its own best, never the first
  // mount's 1000.
  const second = mountDirect(2);
  const secondRoot = second.host.querySelector('.fold-root');
  expect(second.states).toEqual([{ state: 'running' }]);
  for (const crease of ['H3', 'V3', 'H3', 'H3']) {
    secondRoot.querySelector(`[data-crease="${crease}"]`).click();
    secondRoot.querySelector('[data-action="fold"]').click();
  }
  expect(second.states).toEqual([{ state: 'running' }, { state: 'results' }]);
  expect(second.results).toEqual([
    {
      name: 'fold',
      mode: 'stage',
      stats: { stage: 2, moves: 4, par: 2, score: 850 },
      best: 850,
    },
  ]);
});

// ---- FOLD-09 helpers. The gate drives the keyboard path on a focused
// host and the native crease select, so its host box is stubbed narrow:
// happy-dom performs no layout and would otherwise report width 0 and
// keep the crease buttons.
/**
 * @param {number} stage
 */
function mountNarrow(stage) {
  const host = document.createElement('div');
  host.tabIndex = 0; // focusable, so host focus exists for the keys
  host.getBoundingClientRect = () => ({
    width: 480,
    height: 720,
    top: 0,
    left: 0,
    right: 480,
    bottom: 720,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  document.body.appendChild(host);
  const instance = create({ container: host, params: { stage, sound: false }, element: host });
  mounted.push({ host, instance });
  return { host, instance };
}

it('FOLD-09 routes one gesture to one fold and keeps selection on undo', () => {
  const { host } = mountNarrow(2);
  const root = host.querySelector('.fold-root');
  const select = root.querySelector('.fold-select');
  const solid = () => root.querySelector('[data-ink="solid"]').getAttribute('data-cell');
  const hud = () => root.querySelector('.fold-hud').textContent;
  const seam = () => root.querySelector('[data-seam]').getAttribute('data-seam');
  const key = (init) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    host.dispatchEvent(event);
    return event;
  };

  // The chooser labels every crease with its spoken axis and boundary.
  const labels = Array.from(root.querySelectorAll('option')).map((option) =>
    option.getAttribute('aria-label'),
  );
  expect(labels).toEqual(['Vertical between C and D', 'Horizontal between 3 and 4']);

  // Focus the stage 2 host: ArrowLeft wraps V3 around to H3, ghost B5.
  host.focus();
  expect(key({ key: 'ArrowLeft' }).defaultPrevented).toBe(true); // handled keys are prevented
  expect(seam()).toBe('H3');
  expect(root.querySelector('[data-ink="ghost"]').getAttribute('data-cell')).toBe('2,5');

  // Space commits that fold: B5, no punch, one move.
  key({ key: ' ' });
  expect(solid()).toBe('2,5');
  expect(hud()).toBe('1 fold · par 2');
  expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(0);

  // A repeated Space and a modified Ctrl+Z change nothing.
  key({ key: ' ', repeat: true });
  key({ key: 'z', ctrlKey: true });
  expect(solid()).toBe('2,5');
  expect(hud()).toBe('1 fold · par 2');

  // Plain z walks the fold back: B2, no punches, H3 still selected.
  key({ key: 'z' });
  expect(solid()).toBe('2,2');
  expect(hud()).toBe('0 folds · par 2');
  expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(0);
  expect(seam()).toBe('H3');

  // Selecting V3 through the native select changes the selection only;
  // pointerdown and pointerup on Fold commit nothing in happy-dom.
  select.value = 'V3';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  const fold = root.querySelector('[data-action="fold"]');
  fold.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  fold.dispatchEvent(new Event('pointerup', { bubbles: true }));
  expect(hud()).toBe('0 folds · par 2');
  expect(solid()).toBe('2,2');
  expect(seam()).toBe('V3');

  // One explicit click folds V3: E2 with punch ①, one move.
  fold.click();
  expect(solid()).toBe('5,2');
  expect(hud()).toBe('1 fold · par 2');
  expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(1);

  // A bubbling Enter from a native button stays unprevented and asks
  // the host for nothing.
  const undo = root.querySelector('[data-action="undo"]');
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  undo.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(false);
  expect(hud()).toBe('1 fold · par 2');
  expect(solid()).toBe('5,2');
});

// ---- FOLD-10. The gate tours the whole navigation surface on one
// mount: a delayed stage echo, the attribute each advance records and
// bests outliving every stage change. Manual delivery belongs only in
// these direct tests.
it('FOLD-10 survives a delayed stage echo after the next move', () => {
  const first = mountDirect(1);
  const root = first.host.querySelector('.fold-root');
  const solid = () => root.querySelector('[data-ink="solid"]').getAttribute('data-cell');
  const hud = () => root.querySelector('.fold-hud').textContent;
  const stageLine = () => root.querySelector('.fold-stage').textContent;
  const status = () => root.querySelector('[role="status"]').textContent;
  const key = (init) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    first.host.dispatchEvent(event);
    return event;
  };
  const fold = (crease) => {
    if (crease != null) {
      root.querySelector(`[data-crease="${crease}"]`).click();
    }
    root.querySelector('[data-action="fold"]').click();
  };

  // ---- Win stage 1, then leave the stamped ticket with Enter on the
  // focused host: the attribute records the next chart and the mount
  // launches stage 2 from B2 with exactly one new running transition.
  fold(); // V3 is the first listed crease at launch
  expect(first.results).toEqual([
    { name: 'fold', mode: 'stage', stats: { stage: 1, moves: 1, par: 1, score: 1000 }, best: 1000 },
  ]);
  first.host.focus();
  key({ key: 'Enter' });
  expect(first.host.getAttribute('stage')).toBe('2');
  expect(stageLine()).toBe('Stage 2');
  expect(solid()).toBe('2,2'); // B2
  expect(first.states).toEqual([
    { state: 'running' },
    { state: 'results' },
    { state: 'running' },
  ]);

  // ---- One fold in progress: B2 across V3 to E2 with punch ①.
  fold('V3');
  expect(solid()).toBe('5,2'); // E2
  expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(1);
  expect(hud()).toBe('1 fold · par 2');

  // ---- The delayed echo: the host rereads the attribute it was given
  // and redelivers stage 2 with sound on. The repeated stage value must
  // not erase the route in progress and must fire no transition.
  const delivered = first.states.length;
  first.instance.setParams({ stage: 2, sound: true });
  expect(solid()).toBe('5,2');
  expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(1);
  expect(hud()).toBe('1 fold · par 2');
  expect(first.states).toHaveLength(delivered);

  // ---- A real stage change: stage 3 launches at A1 with its first
  // listed crease selected; V2 lands on reef D1, so Fold stays disabled.
  first.instance.setParams({ stage: 3, sound: true });
  expect(stageLine()).toBe('Stage 3');
  expect(solid()).toBe('1,1'); // A1
  expect(hud()).toBe('0 folds · par 4');
  expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(0);
  expect(root.querySelector('[data-crease="V2"]').getAttribute('aria-pressed')).toBe('true');
  expect(root.querySelector('[data-action="fold"]').disabled).toBe(true);
  expect(status()).toBe('Reef');
  expect(first.states).toHaveLength(4); // the reset fired exactly once

  // ---- Restart clears the attempt but never the stage: still 3.
  key({ key: 'r' });
  expect(stageLine()).toBe('Stage 3');
  expect(solid()).toBe('1,1');
  expect(hud()).toBe('0 folds · par 4');

  // ---- The last collection: twelve printed inputs stamp all three
  // offices and dock at F6, then First Crossing wraps to the first chart.
  first.instance.setParams({ stage: 8 });
  expect(stageLine()).toBe('Stage 8');
  for (const crease of [
    'V2', 'V2', 'V1', 'H3', 'V2', 'V4', 'H5', 'H3', 'H2', 'H2', 'H3', 'H5',
  ]) {
    fold(crease);
  }
  expect(first.results).toHaveLength(2);
  expect(first.results[1]).toEqual({
    name: 'fold',
    mode: 'stage',
    stats: { stage: 8, moves: 12, par: 12, score: 1000 },
    best: 1000,
  });
  const crossing = root.querySelector('[data-action="next"]');
  expect(crossing.textContent).toBe('First Crossing');
  crossing.click();
  expect(first.host.getAttribute('stage')).toBe('1');
  expect(stageLine()).toBe('Stage 1');
  expect(solid()).toBe('1,3'); // A3

  // ---- Rewin the first chart at par: the better fare is kept.
  fold(); // V3 again
  expect(first.results).toHaveLength(3);
  expect(first.results[2]).toEqual({
    name: 'fold',
    mode: 'stage',
    stats: { stage: 1, moves: 1, par: 1, score: 1000 },
    best: 1000,
  });

  // ---- Back to Elbow: a par win, a visit to Return Mail, then the
  // longer route home — bests outlive every stage change.
  first.instance.setParams({ stage: 2 });
  fold('V3'); // B2 to E2 with punch ①
  fold('H3'); // E5 docked with every punch
  expect(first.results).toHaveLength(4);
  expect(first.results[3]).toEqual({
    name: 'fold',
    mode: 'stage',
    stats: { stage: 2, moves: 2, par: 2, score: 1000 },
    best: 1000,
  });

  first.instance.setParams({ stage: 3 }); // the visit to Return Mail
  expect(stageLine()).toBe('Stage 3');
  first.instance.setParams({ stage: 2 }); // and back to Elbow
  expect(stageLine()).toBe('Stage 2');
  expect(solid()).toBe('2,2'); // B2

  // ---- The four-fold route: dock closed at E5, punch ① at E2, home.
  for (const crease of ['H3', 'V3', 'H3', 'H3']) {
    fold(crease);
  }
  expect(first.results).toHaveLength(5);
  expect(first.results[4]).toEqual({
    name: 'fold',
    mode: 'stage',
    stats: { stage: 2, moves: 4, par: 2, score: 850 },
    best: 1000,
  });
  expect(root.querySelector('.fold-tally').textContent).toBe('850 points · best 1,000');
});

// ---- FOLD-11. The gate spies on the shared sound module's mountSound
// with fake methods and stubs animate with controllable finish callbacks,
// so the fold leaf can be interrupted mid-flight on demand.
vi.mock('../src/audio/sound.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mountSound: vi.fn(actual.mountSound) };
});
const mountSoundSpy = vi.mocked(mountSound);

it('FOLD-11 interrupts a moving leaf without rolling back ink or replaying sound', async () => {
  mountSoundSpy.mockClear();

  // A controllable animate stub: every call is recorded and its finish
  // callback fires only when the test forces it, never on its own.
  const animations = [];
  const originalAnimate = Element.prototype.animate;
  Element.prototype.animate = function stubAnimate(keyframes, options) {
    const animation = {
      keyframes,
      options,
      onfinish: null,
      cancel() {},
      finish() {
        if (typeof animation.onfinish === 'function') {
          animation.onfinish();
        }
      },
    };
    animations.push(animation);
    return animation;
  };

  // Reduced motion is off until the gate switches it on.
  const originalMatchMedia = globalThis.matchMedia;
  let reduceMotion = false;
  globalThis.matchMedia = (query) => ({
    media: String(query),
    matches: reduceMotion && String(query).includes('prefers-reduced-motion'),
  });

  // The sound handle of this mount: fake methods, real call recording.
  const handle = {
    play: vi.fn(),
    stop: vi.fn(),
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  };
  mountSoundSpy.mockImplementationOnce(() => handle);

  const host = document.createElement('div');
  host.tabIndex = 0;
  document.body.appendChild(host);
  const states = [];
  const results = [];
  host.addEventListener('game-state', (event) => states.push(event.detail));
  host.addEventListener('game-result', (event) => results.push(event.detail));
  const instance = create({ container: host, params: { stage: 3, sound: true }, element: host });
  mounted.push({ host, instance });

  try {
    const root = host.querySelector('.fold-root');
    const solid = () => root.querySelector('[data-ink="solid"]').getAttribute('data-cell');
    const hud = () => root.querySelector('.fold-hud').textContent;
    const leaves = () => root.querySelectorAll('.fold-leaf').length;
    const plays = () => handle.play.mock.calls.map(([event]) => event);
    const key = (init) => {
      host.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      );
    };
    const fold = () => root.querySelector('[data-action="fold"]').click();

    // ---- One mount, one sound handle: the host element, the fold game
    // and the enabled flag it was created with.
    expect(mountSoundSpy).toHaveBeenCalledTimes(1);
    expect(mountSoundSpy).toHaveBeenNthCalledWith(1, host, 'fold', true);

    // ---- Host Enter on V2: the landing is the D1 reef, so the fold is
    // refused with the blocked cue and the launch stays untouched.
    host.focus();
    key({ key: 'Enter' });
    expect(plays()).toEqual(['blocked']);
    expect(solid()).toBe('1,1');
    expect(hud()).toBe('0 folds · par 4');

    // ---- Select V3 and fold twice 70 ms apart: A1 crosses to the F1
    // office and back, punching ① on the way out.
    root.querySelector('[data-crease="V3"]').click();
    fold();
    await new Promise((resolve) => setTimeout(resolve, 70));
    fold();
    expect(solid()).toBe('1,1');
    expect(hud()).toBe('2 folds · par 4');
    expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(1);
    expect(plays()).toEqual(['blocked', 'fold', 'stamp', 'fold']);

    // ---- The first leaf is still moving when the second fold lands.
    // Forcing its finish late must not touch the newer overlay.
    expect(leaves()).toBe(1);
    animations[0].finish();
    expect(leaves()).toBe(1);

    // ---- Pause twice: the moving leaf is cancelled and the voices are
    // stopped exactly once; the second pause changes nothing.
    instance.pause();
    instance.pause();
    expect(leaves()).toBe(0);
    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(states).toContainEqual({ state: 'paused' });

    // ---- A stale finish after the pause resurrects nothing, and Enter
    // on the paused host is locked out: still two folds on the route.
    animations[1].finish();
    key({ key: 'Enter' });
    expect(leaves()).toBe(0);
    expect(solid()).toBe('1,1');
    expect(hud()).toBe('2 folds · par 4');
    expect(plays()).toHaveLength(4);

    // ---- Mute silences the handle, a restart while paused clears the
    // attempt without leaving the pause, and resume lands at A1/0.
    instance.setParams({ sound: false });
    expect(handle.setEnabled).toHaveBeenCalledWith(false);
    instance.restart();
    expect(solid()).toBe('1,1');
    expect(states).toEqual([{ state: 'running' }, { state: 'paused' }]);
    instance.resume();
    expect(solid()).toBe('1,1');
    expect(root.querySelectorAll('.fold-punch-done')).toHaveLength(0);
    expect(hud()).toBe('0 folds · par 4');

    // ---- Reduced motion skips the overlay entirely: stage 1 is won
    // with sound back on, paying the fold and the dock bell only.
    reduceMotion = true;
    instance.setParams({ stage: 1 });
    instance.setParams({ sound: true });
    const animatedBefore = animations.length;
    fold();
    expect(plays()).toEqual(['blocked', 'fold', 'stamp', 'fold', 'fold', 'dock']);
    expect(animations).toHaveLength(animatedBefore);
    expect(leaves()).toBe(0);
    expect(results).toEqual([
      { name: 'fold', mode: 'stage', stats: { stage: 1, moves: 1, par: 1, score: 1000 }, best: 1000 },
    ]);

    // ---- Pausing and resuming the stamped ticket replays nothing.
    instance.pause();
    instance.resume();
    expect(results).toHaveLength(1);

    // ---- Double disposal stops the sound once and locks the keys.
    instance.dispose();
    instance.dispose();
    expect(handle.dispose).toHaveBeenCalledTimes(1);
    key({ key: 'Enter' });
    key({ key: 'z' });
    expect(plays()).toHaveLength(6);
    expect(results).toHaveLength(1);
  } finally {
    host.remove();
    mountSoundSpy.mockRestore();
    if (originalAnimate === undefined) {
      delete Element.prototype.animate;
    } else {
      Element.prototype.animate = originalAnimate;
    }
    globalThis.matchMedia = originalMatchMedia;
  }
});