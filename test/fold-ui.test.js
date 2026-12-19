import { afterEach, expect, it } from 'vitest';
import { create } from '../src/games/fold/index.js';
import { createView } from '../src/games/fold/view.js';
import { start, step } from '../src/games/fold/rules.js';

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