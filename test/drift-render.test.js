// Dusk Drift cockpit: one recording canvas double per draw, driven the way
// the host will drive the real view. The doubles record every context call
// and property write so projection, ghost layering and the reduced-motion
// omissions are observable without a real canvas — happy-dom provides none.
//
// The physics claims ride on the real rules: the tick-145 run is produced by
// stepping newRun() straight east 145 times, and the matching best record is
// the needle replay's split line with a spawn-seeded pose path, so the ghost
// is tick-matched by construction rather than by fixture.

import { afterEach, expect, it } from 'vitest';

import { COURSES } from '../src/games/drift/course.js';
import { newRun, step } from '../src/games/drift/rules.js';
import { createView, drawScene, layout } from '../src/games/drift/render.js';

/** Nothing held: the straight-east run the ticket describes. */
const IDLE_INPUT = { left: false, right: false, slide: false, recover: false };

/** The eight needle-replay splits; gate one lands on tick 145 like the run. */
const BEST_SPLITS = [145, 325, 545, 748, 991, 1211, 1396, 1638];

/** Spawn, the eight gate centres and the finish pose, in order. */
const WAYPOINTS = [
  [0, 0],
  [60, 0],
  [150, 0],
  [185, 100],
  [120, 175],
  [0, 175],
  [-50, 80],
  [-120, 20],
  [-240, 20],
];

/**
 * The matching best record: the needle split line with poses interpolated
 * waypoint to waypoint, spawn-seeded at [0, 0, 0] like every stored record.
 *
 * @returns {import('../src/games/drift/records.js').Record}
 */
function matchingBest() {
  const last = BEST_SPLITS[BEST_SPLITS.length - 1];
  const poses = [];
  let cursor = 0;
  for (let tick = 0; tick <= last; tick += 1) {
    while (cursor < BEST_SPLITS.length - 1 && tick > BEST_SPLITS[cursor]) cursor += 1;
    const start = cursor === 0 ? 0 : BEST_SPLITS[cursor - 1];
    const span = BEST_SPLITS[cursor] - start;
    const from = WAYPOINTS[cursor];
    const to = WAYPOINTS[cursor + 1];
    const t = span === 0 ? 1 : (tick - start) / span;
    poses.push([
      Math.round((from[0] + (to[0] - from[0]) * t) * 100),
      Math.round((from[1] + (to[1] - from[1]) * t) * 100),
      0,
    ]);
  }
  return { ticks: last, splits: BEST_SPLITS.slice(), poses };
}

/**
 * The ticket's tick-145 run: straight east from the line, gate one swept at
 * tick 145 exactly, 50 cm per tick at the end of the climb.
 *
 * @returns {import('../src/games/drift/rules.js').Run}
 */
function tickRun() {
  let run = newRun();
  for (let tick = 0; tick < 145; tick += 1) run = step(run, IDLE_INPUT, COURSES.wide);
  return run;
}

/**
 * One scene model. The wake is four straight-east positions so the wake
 * lines are observable; everything else rides on the real run and best.
 *
 * @param {Partial<import('../src/games/drift/render.js').SceneModel>} [overrides]
 */
function model(overrides = {}) {
  return {
    phase: 'running',
    run: tickRun(),
    best: matchingBest(),
    sessionOnly: false,
    params: { course: 'wide', ghost: true, sound: false },
    reducedMotion: false,
    wake: [
      [0, 0],
      [0.5, 0],
      [1, 0],
      [1.5, 0],
    ],
    ...overrides,
  };
}

/**
 * A recording canvas double: every method call and property write lands in
 * one ordered list, so layering order and styles are observable.
 */
function recording() {
  const ops = [];
  const methods = Object.create(null);
  const ctx = new Proxy({}, {
    get(_, name) {
      if (typeof name !== 'string') return undefined;
      if (methods[name] === undefined) {
        methods[name] = (...args) => {
          ops.push({ method: name, args });
        };
      }
      return methods[name];
    },
    set(_, name, value) {
      ops.push({ property: name, value });
      return true;
    },
  });
  return { ctx, ops };
}

/**
 * Indices of the strokes drawn with one exact style, each carrying the dash
 * pattern that was active when it fired.
 *
 * @param {{ method: string, args: unknown[], property?: string, value?: unknown }[]} ops
 * @param {string} style
 */
function strokesWith(ops, style) {
  let current = null;
  let dash = [];
  const found = [];
  ops.forEach((op, index) => {
    if (op.property === 'strokeStyle') current = op.value;
    if (op.method === 'setLineDash') dash = op.args[0];
    if (op.method === 'stroke' && current === style) found.push({ index, dash });
  });
  return found;
}

/**
 * Indices of the paints drawn with one exact style, counting path fills and
 * rectangle fills alike: the salt field is a rect, the coupe a path.
 *
 * @param {{ method: string, args: unknown[], property?: string, value?: unknown }[]} ops
 * @param {string} string
 */
function fillIndices(ops, style) {
  let current = null;
  const found = [];
  ops.forEach((op, index) => {
    if (op.property === 'fillStyle') current = op.value;
    const painted = op.method === 'fill' || op.method === 'fillRect';
    if (painted && current === style) found.push(index);
  });
  return found;
}

/**
 * Every coordinate a path or arc op carries, flattened.
 *
 * @param {{ method: string, args: unknown[] }[]} ops
 */
function coordinates(ops) {
  const points = [];
  for (const op of ops) {
    if (op.method === 'moveTo' || op.method === 'lineTo') points.push(op.args);
    if (op.method === 'arc') points.push(op.args.slice(0, 2));
  }
  return points;
}

let viewRecording = null;
let realGetContext = null;

afterEach(() => {
  if (realGetContext !== null) {
    HTMLCanvasElement.prototype.getContext = realGetContext;
    realGetContext = null;
  }
  viewRecording = null;
  document.body.innerHTML = '';
});

it('projects the salt field and layers a tick-matched ghost', () => {
  // --- both reserved layouts: 44 px HUD, 64 px controls, 120 px narrow ---
  const wide = layout(800, 608, 3);
  expect(wide).not.toBeNull();
  expect([wide.fieldWidth, wide.fieldHeight]).toEqual([800, 500]);
  expect([wide.canvasWidth, wide.canvasHeight]).toEqual([1600, 1000]);
  expect(wide.dpr).toBe(2);
  expect(wide.scale).toBe(4);
  expect([wide.centreX, wide.centreY]).toEqual([400, 250]);
  expect([wide.hudHeight, wide.controlsHeight]).toEqual([44, 64]);

  const narrow = layout(360, 664, 1);
  expect(narrow).not.toBeNull();
  expect([narrow.fieldWidth, narrow.fieldHeight]).toEqual([360, 500]);
  expect(narrow.controlsHeight).toBe(120);
  expect(narrow.scale).toBeCloseTo(2.88, 8);

  // --- zero-size safety: nonpositive fields and zero DPR read as null ---
  expect(layout(800, 100, 2)).toBeNull();
  expect(layout(0, 608, 2)).toBeNull();
  expect(layout(800, 608, 0)).not.toBeNull();

  const skipped = recording();
  expect(() => drawScene(skipped.ctx, model(), null)).not.toThrow();
  expect(skipped.ops).toEqual([]);

  // --- spawn projection: gate 1 rings the field-local centre (640, 250),
  // its wide-course poles landing twelve metres either side at scale four ---
  const spawn = recording();
  drawScene(spawn.ctx, model({ run: newRun(), best: null, wake: [] }), wide);
  const ring = coordinates(spawn.ops).filter(([x]) => x === 640);
  expect(ring.some(([, y]) => y === 194)).toBe(true);
  expect(ring.some(([, y]) => y === 306)).toBe(true);

  // --- tick 145 with the matching best: the ghost layers before the coupe ---
  const racing = recording();
  drawScene(racing.ctx, model(), wide);
  const teal = strokesWith(racing.ops, '#5eead4');
  const coupe = fillIndices(racing.ops, '#eef1f8');
  expect(teal.length).toBeGreaterThan(0);
  expect(coupe.length).toBeGreaterThan(0);
  expect(Math.min(...teal.map((entry) => entry.index))).toBeLessThan(Math.min(...coupe));
  // The ghost is a dashed outline, never a solid one.
  expect(teal.every((entry) => entry.dash.length > 0)).toBe(true);

  // --- toggling the ghost off removes it and keeps the split comparison ---
  const ghostOff = recording();
  drawScene(
    ghostOff.ctx,
    model({ params: { course: 'wide', ghost: false, sound: false } }),
    wide,
  );
  expect(strokesWith(ghostOff.ops, '#5eead4')).toEqual([]);

  // --- reduced motion strips wakes, particles and pole folding ---
  const still = recording();
  drawScene(still.ctx, model({ reducedMotion: true }), wide);
  expect(strokesWith(still.ops, 'rgba(238, 241, 248, 0.25)').length).toBe(0);
  expect(fillIndices(still.ops, 'rgba(238, 241, 248, 0.45)').length).toBe(0);
  expect(still.ops.some((op) => op.method === 'rotate')).toBe(false);
  // The same model with motion keeps all three.
  expect(strokesWith(racing.ops, 'rgba(238, 241, 248, 0.25)').length).toBeGreaterThan(0);
  expect(fillIndices(racing.ops, 'rgba(238, 241, 248, 0.45)').length).toBeGreaterThan(0);
  expect(racing.ops.some((op) => op.method === 'rotate')).toBe(true);

  // --- the metres label rides inside the field next to the overview ---
  expect(
    racing.ops.some((op) => op.method === 'fillText' && op.args[0] === '90 m'),
  ).toBe(true);

  // --- the cockpit view: scoped root, canvas, labelled controls, HUD ---
  const container = document.createElement('div');
  document.body.appendChild(container);
  Object.defineProperty(container, 'clientWidth', { value: 800, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: 608, configurable: true });
  viewRecording = recording();
  realGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = () => viewRecording.ctx;

  const view = createView(container);
  expect(container.contains(view.root)).toBe(true);
  expect(view.canvas instanceof HTMLCanvasElement).toBe(true);
  // The idle scene is painted on first mount, before any model arrives.
  expect(fillIndices(viewRecording.ops, '#342747').length).toBeGreaterThan(0);

  for (const action of ['left', 'right', 'slide', 'recover', 'pause']) {
    const button = view.root.querySelector(`[data-action="${action}"]`);
    expect(button).not.toBeNull();
    expect(button.tagName).toBe('BUTTON');
    const label = (button.textContent || '').trim() || button.getAttribute('aria-label') || '';
    expect(label.length).toBeGreaterThan(0);
  }

  view.resize(800, 608);
  view.render(model());
  const hud = view.root.querySelector('.drift-hud');
  expect(hud.textContent).toContain('0:02.417');
  expect(hud.textContent).toContain('1/8');
  expect(hud.textContent).toContain('0 ms');
  expect(view.root.querySelector('.drift-speed').textContent).toBe('108 km/h');

  // Ghost off through the view: the split comparison stays available.
  view.render(model({ params: { course: 'wide', ghost: false, sound: false } }));
  expect(view.root.querySelector('.drift-split').textContent).toBe('0 ms');
  expect(view.root.querySelector('.drift-split').textContent).not.toBe('');

  // --- the view survives a zero size and disposes cleanly ---
  expect(() => view.resize(0, 0)).not.toThrow();
  view.dispose();
  view.dispose();
  expect(container.contains(view.root)).toBe(false);
});
it('keeps painted overview, metres and target inside short cabinet fields', () => {
  for (const [w,h] of [[295,196],[320,213],[365,242],[390,260],[910,606]]) {
    const {ctx,ops} = recording();
    const box = layout(w,h,2);
    drawScene(ctx, model({run: {...tickRun(), x: 999}}), box);
    const map = ops.find(o => o.method === 'fillRect' && o.args[0] > 0).args;
    const [x,y,width,height] = map;
    expect(y + height).toBeLessThanOrEqual(box.fieldHeight);
    expect(x + width).toBeLessThan(w / 2);
    const texts = ops.filter(o => o.method === 'fillText');
    for (const label of [/ m$/, /^2$/]) {
      const [,left,base] = texts.find(o => label.test(o.args[0])).args;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + 6).toBeLessThan(w);
      expect(base).toBeGreaterThanOrEqual(9);
      expect(base + 2).toBeLessThanOrEqual(box.fieldHeight);
    }
  }
});

it('breaks both painted wakes at recovery and marks splits and the striped finish', () => {
  const {ctx,ops} = recording();
  drawScene(ctx, model({wake:[[0,0],[0.5,0],[60,0],[60.25,0]]}), layout(800,608,1));
  const wakes = strokesWith(ops, 'rgba(238, 241, 248, 0.25)');
  expect(wakes).toHaveLength(2);
  for (const {index} of wakes) {
    expect(ops.slice(index-4,index).map(o => o.method)).toEqual(['moveTo','lineTo','moveTo','lineTo']);
  }
  expect(ops.some(o => o.method === 'fillText' && o.args[0].includes('0:02.417'))).toBe(true);
  const finish = recording();
  drawScene(finish.ctx, model({run:{...tickRun(),x:-220,y:20,next:7,splits:BEST_SPLITS.slice(0,7)}}), layout(800,608,1));
  expect(finish.ops.filter(o => o.method === 'fillRect' && o.args[0] === 320).length).toBeGreaterThan(5);
});
