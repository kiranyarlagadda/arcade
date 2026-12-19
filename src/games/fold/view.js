/**
 * Fold Ferry chart view. Scoped light-DOM rendering for one mounted
 * instance: an inline SVG chart, a ticket panel and a polite status
 * line. The view owns no rules and no host state — every prediction,
 * count and price is derived from rules.js and the model handed to
 * render(model).
 *
 * Actions reach the host through bind(dispatch, signal): delegated
 * native listeners on the action row and the crease chooser call
 * dispatch with {action} ('fold', 'undo', 'restart', 'replay', 'next')
 * or {action: 'select', crease}, and the signal releases them.
 */

import { level } from './levels.js';
import { moves, preview, score, won } from './rules.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

let viewCount = 0;

const REASONS = Object.freeze({
  edge: 'Off sheet',
  reef: 'Reef',
  unknown: 'Unknown crease',
  finished: 'Ticket already stamped',
});

/**
 * @typedef {Object} FoldViewModel
 * @property {import('./rules.js').Run} run
 * @property {string} selected
 * @property {number} best
 * @property {boolean} paused
 */

/**
 * One dispatched intent from a control: which action fired and, for a
 * crease choice, which crease.
 * @typedef {Object} Action
 * @property {'select' | 'fold' | 'undo' | 'restart' | 'replay' | 'next'} action
 * @property {string} [crease]
 */

/**
 * Print one chart cell as its label, A is 65 and 1 is 49.
 * @param {import('./levels.js').Cell} cell
 * @returns {string}
 */
function cellLabel(cell) {
  return `${String.fromCharCode(64 + cell[0])}${cell[1]}`;
}

/**
 * The chart is a 700-unit square with 50-unit gutters: cell (x, y) is
 * centered at [100x, 100y] and a crease between n and n+1 sits at
 * 100n + 50.
 * @param {import('./levels.js').Cell} cell
 * @returns {[number, number]}
 */
function cellCenter(cell) {
  return [100 * cell[0], 100 * cell[1]];
}

/**
 * @param {string} crease
 * @returns {number}
 */
function seamOffset(crease) {
  return 100 * Number(crease[1]) + 50;
}

/**
 * @param {number} index
 * @returns {string}
 */
function circled(index) {
  return String.fromCodePoint(0x2460 + index);
}

/**
 * @param {number} value
 * @returns {string}
 */
function points(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * @param {string} name
 * @param {Record<string, unknown>} [attrs]
 * @returns {SVGElement}
 */
function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const key of Object.keys(attrs)) {
    el.setAttribute(key, String(attrs[key]));
  }
  return el;
}

/**
 * @param {string} name
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function htmlEl(name, className, text) {
  const el = document.createElement(name);
  if (className) {
    el.className = className;
  }
  if (text != null) {
    el.textContent = text;
  }
  return el;
}

/**
 * A scalloped stamp edge around one office: `bumps` outward arcs whose
 * chord length fixes the arc radius.
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius
 * @returns {string}
 */
function scallopPath(cx, cy, radius) {
  const bumps = 12;
  const pointsOnRing = [];
  for (let i = 0; i < bumps; i += 1) {
    const angle = (Math.PI * 2 * i) / bumps;
    pointsOnRing.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
  }
  const arc = (Math.PI * radius * Math.sin(Math.PI / bumps)) / bumps + 1.5;
  let d = `M ${pointsOnRing[0][0].toFixed(2)} ${pointsOnRing[0][1].toFixed(2)}`;
  for (let i = 0; i < bumps; i += 1) {
    const next = pointsOnRing[(i + 1) % bumps];
    d += ` A ${arc.toFixed(2)} ${arc.toFixed(2)} 0 0 1 ${next[0].toFixed(2)} ${next[1].toFixed(2)}`;
  }
  return `${d} Z`;
}

/**
 * A jagged reef: alternating outer and inner spikes with a deterministic
 * wobble, never random.
 * @param {number} cx
 * @param {number} cy
 * @returns {string}
 */
function jaggedPath(cx, cy) {
  const spikes = 9;
  const corners = [];
  for (let i = 0; i < spikes * 2; i += 1) {
    const base = i % 2 === 0 ? 40 : 24;
    const radius = base * (1 + 0.1 * Math.sin(i * 2.399));
    const angle = (Math.PI * i) / spikes - Math.PI / 2;
    corners.push(
      `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`,
    );
  }
  return `M ${corners.join(' L ')} Z`;
}

/**
 * One cream envelope boat: hull, envelope body, flap and the vermilion
 * stamp on the bow. The solid ink is filled; the ghost is a dry hollow
 * outline that never reads as position.
 * @param {'solid' | 'ghost'} ink
 * @returns {{ node: SVGGElement, stamp: SVGGElement }}
 */
function buildBoat(ink) {
  const node = svgEl('g', { class: `fold-boat fold-boat-${ink}`, 'data-ink': ink });
  node.appendChild(
    svgEl('path', { class: 'fold-hull', d: 'M -34 6 L 34 6 L 24 24 L -24 24 Z' }),
  );
  node.appendChild(svgEl('rect', { class: 'fold-envelope', x: -28, y: -26, width: 56, height: 32 }));
  node.appendChild(svgEl('path', { class: 'fold-flap', d: 'M -28 -26 L 0 -8 L 28 -26' }));
  const stamp = svgEl('g', { class: 'fold-stamp' });
  stamp.appendChild(svgEl('rect', { class: 'fold-stampface', x: 8, y: -22, width: 15, height: 15 }));
  stamp.appendChild(
    svgEl('path', { class: 'fold-stampmark', d: 'M 11 -18 L 20 -11 M 20 -18 L 11 -11' }),
  );
  node.appendChild(stamp);
  if (ink === 'solid') {
    node.appendChild(svgEl('path', {
      class: 'fold-bead', d: 'M-24 26 Q-36 41 -24 43 Q-12 41 -24 26', fill: 'var(--fold-vermilion)',
    }));
  }
  return { node, stamp };
}

/**
 * The 24x24 envelope boat for the ticket header: cream stock, a dashed
 * vertical crease and a vermilion stamp on the reflected bow, legible
 * at 16 px.
 * @returns {SVGSVGElement}
 */
function buildIcon() {
  const icon = svgEl('svg', {
    class: 'fold-icon',
    viewBox: '0 0 24 24',
    width: 24,
    height: 24,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  icon.appendChild(svgEl('path', { class: 'fold-icon-hull', d: 'M4 17 L20 17 L17 21.5 L7 21.5 Z' }));
  icon.appendChild(svgEl('rect', { class: 'fold-icon-body', x: 3.5, y: 7.5, width: 17, height: 9.5, rx: 1 }));
  icon.appendChild(svgEl('path', { class: 'fold-icon-flap', d: 'M3.5 7.5 L12 13.5 L20.5 7.5' }));
  icon.appendChild(svgEl('line', { class: 'fold-icon-crease', x1: 12, y1: 3, x2: 12, y2: 21 }));
  icon.appendChild(svgEl('rect', { class: 'fold-icon-stamp', x: 14.5, y: 9.5, width: 5, height: 5 }));
  return icon;
}

const CSS = `
.fold-root {
  --fold-cream: #FFF1CF;
  --fold-petrol: #123D46;
  --fold-wash: #A7DCD2;
  --fold-vermilion: #BE392A;
  --fold-gold: #EDB748;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  aspect-ratio: 3 / 2;
  container-type: size;
  display: grid;
  grid-template-columns: minmax(0, 540px) minmax(0, min(300px, 39%));
  grid-template-rows: minmax(0, 1fr);
  justify-content: center;
  align-items: center;
  gap: 2%;
  padding: min(1.33%, 12px);
  background: var(--fold-cream);
  color: var(--fold-petrol);
  font-family: ui-sans-serif, system-ui, 'Segoe UI', sans-serif;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
}
.fold-root *, .fold-root *::before, .fold-root *::after { box-sizing: border-box; }
.fold-root .fold-chart { width: min(100%, 100cqh); height: auto; aspect-ratio: 1; justify-self: center; }
.fold-root .fold-sheet { fill: var(--fold-cream); stroke: var(--fold-petrol); stroke-width: 2.5; }
.fold-root .fold-gridline { stroke: var(--fold-petrol); stroke-width: 1.5; opacity: 0.28; }
.fold-root .fold-coord { fill: var(--fold-petrol); opacity: 0.65; font-size: 22px; }
.fold-root .fold-pier { stroke: var(--fold-petrol); stroke-width: 2.5; }
.fold-root .fold-pierbg { fill: var(--fold-wash); }
.fold-root .fold-pierplank { fill: var(--fold-petrol); opacity: 0.4; }
.fold-root .fold-post { fill: var(--fold-petrol); }
.fold-root .fold-reef { stroke: var(--fold-petrol); stroke-width: 2.5; stroke-linejoin: round; }
.fold-root .fold-reefhatch { stroke: var(--fold-petrol); stroke-width: 2; opacity: 0.5; fill: none; }
.fold-root .fold-office { fill: var(--fold-cream); stroke: var(--fold-petrol); stroke-width: 2.5; }
.fold-root .fold-office-done { fill: var(--fold-wash); }
.fold-root .fold-hole { fill: var(--fold-petrol); }
.fold-root .fold-check { fill: none; stroke: var(--fold-gold); stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }
.fold-root .fold-officenumber { fill: var(--fold-petrol); font-size: 20px; font-weight: 600; }
.fold-root .fold-officenumber-done { fill: var(--fold-cream); }
.fold-root .fold-dry { fill: none; stroke: var(--fold-vermilion); stroke-width: 2.5; stroke-dasharray: 9 7; opacity: 0.8; }
.fold-root .fold-seamline { stroke: var(--fold-petrol); stroke-width: 3; stroke-dasharray: 10 8; stroke-linecap: round; }
.fold-root .fold-arrow { fill: var(--fold-vermilion); }
.fold-root .fold-hull, .fold-root .fold-envelope { fill: var(--fold-cream); stroke: var(--fold-petrol); stroke-width: 4; stroke-linejoin: round; }
.fold-root .fold-flap { fill: none; stroke: var(--fold-petrol); stroke-width: 3; stroke-linecap: round; }
.fold-root .fold-boat-ghost .fold-hull, .fold-root .fold-boat-ghost .fold-envelope { fill: none; stroke-width: 3; stroke-dasharray: 8 6; }
.fold-root .fold-boat-ghost .fold-flap { stroke-dasharray: 8 6; }
.fold-root .fold-boat-solid .fold-stampface { fill: var(--fold-vermilion); stroke: none; }
.fold-root .fold-boat-ghost .fold-stampface { fill: none; stroke: var(--fold-vermilion); stroke-width: 2.5; stroke-dasharray: 4 3; }
.fold-root .fold-boat-solid .fold-stampmark { stroke: var(--fold-cream); stroke-width: 2; fill: none; }
.fold-root .fold-boat-ghost .fold-stampmark { stroke: var(--fold-vermilion); stroke-width: 2; stroke-dasharray: 3 3; fill: none; }
.fold-root .fold-panel { min-width: 0; max-height: 100%; overflow: auto; display: grid; gap: 12px; padding: 5px; }
.fold-root .fold-ticket-hole { margin-left: auto; flex: none; width: 16px; height: 16px; border-radius: 50%; background: var(--fold-petrol); box-shadow: inset 0 3px #0004, 0 2px white; }
.fold-root .fold-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; justify-content: space-between; }
.fold-root .fold-announcement { position: absolute; width: 1px; height: 1px; clip-path: inset(100%); overflow: hidden; }
.fold-root .fold-head { display: flex; align-items: center; gap: 10px; }
.fold-root .fold-icon { flex: 0 0 auto; }
.fold-root .fold-icon-hull, .fold-root .fold-icon-body { fill: var(--fold-cream); stroke: var(--fold-petrol); stroke-width: 1.4; }
.fold-root .fold-icon-flap { fill: none; stroke: var(--fold-petrol); stroke-width: 1.4; }
.fold-root .fold-icon-crease { stroke: var(--fold-petrol); stroke-width: 1.2; stroke-dasharray: 2 2; }
.fold-root .fold-icon-stamp { fill: var(--fold-vermilion); }
.fold-root .fold-stage { display: block; font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.75; }
.fold-root .fold-title { display: block; font-family: Georgia, 'Times New Roman', serif; font-size: 24px; line-height: 1.15; }
.fold-root .fold-hud { margin: 0; font-size: 15px; }
.fold-root .fold-strips { display: flex; gap: 8px; }
.fold-root .fold-punch { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border: 2px solid var(--fold-petrol); border-radius: 50%; font-size: 16px; }
.fold-root .fold-punch-done { background: var(--fold-wash); }
.fold-root .fold-status { margin: 0; min-height: 44px; font-size: 16px; line-height: 1.35; }
.fold-root .fold-chooser { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.fold-root .fold-selectwrap { display: flex; flex-direction: column; gap: 4px; flex: 1 1 100%; font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; }
.fold-root button, .fold-root select { min-width: 44px; min-height: 44px; border: 2px solid var(--fold-petrol); border-radius: 10px; background: var(--fold-cream); color: var(--fold-petrol); font: inherit; font-weight: 600; padding: 8px 14px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
.fold-root button:disabled, .fold-root select:disabled { opacity: 0.45; cursor: default; }
.fold-root .fold-crease-on { background: var(--fold-wash); }
.fold-root .fold-fold { flex: 1 1 auto; background: var(--fold-vermilion); border-color: var(--fold-vermilion); color: var(--fold-cream); }
.fold-root .fold-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.fold-root .fold-tally { margin: 0; flex: 1 1 100%; font-size: 15px; }
.fold-root :focus-visible { outline: 3px solid var(--fold-vermilion); outline-offset: 2px; }
.fold-root .fold-glyph { display: none; }
.fold-root.fold-narrow { padding-block: 1px; grid-template-columns: minmax(0, 1fr) minmax(0, 49%); }
.fold-root:where(.fold-narrow) .fold-panel { gap: 6px; padding: 4px; font-size: 14px; }
.fold-root:where(.fold-narrow) .fold-title { font-size: 19px; }
.fold-root:where(.fold-narrow) .fold-status { font-size: 14px; min-height: 0; }
.fold-root:where(.fold-narrow) .fold-actions { gap: 5px; }
.fold-root.fold-narrow button { padding: 6px; }
.fold-root.fold-narrow .fold-punch { width: 17px; height: 17px; font-size: 12px; border-width: 1px; }
.fold-root.fold-narrow .fold-strips { gap: 2px; }
.fold-root.fold-narrow .fold-selectwrap { font-size: 0; gap: 0; }
.fold-root.fold-narrow select { font-size: 16px; }
@container (max-height: 300px) {
  .fold-root .fold-panel { padding: 2px; gap: 2px; }
  .fold-root .fold-head { gap: 4px; }
  .fold-root .fold-stage { font-size: 10px; line-height: 1.1; }
  .fold-root .fold-title { font-size: 15px; }
  .fold-root .fold-summary { gap: 2px; }
  .fold-root .fold-hud { font-size: 12px; line-height: 1.2; }
  .fold-root .fold-status { font-size: 12px; line-height: 1.15; }
  .fold-root .fold-actions { gap: 3px; }
  .fold-root.fold-narrow .fold-panel { padding: 1px; gap: 1px; }
  .fold-root.fold-narrow .fold-head { gap: 3px; }
  .fold-root.fold-narrow .fold-title { font-size: 14px; }
  .fold-root.fold-narrow .fold-status { line-height: 1.1; }
  .fold-root :focus-visible { outline-offset: -3px; }
}
/* Narrow panels pair the crease select with Fold and Undo with Restart
   so the action row never falls below the scroll fold. Chooser and
   actions hand their children to the panel grid via display: contents;
   the [hidden] rule still owns the chooser once the ticket is stamped. */
.fold-root.fold-narrow .fold-panel { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.fold-root.fold-narrow .fold-head, .fold-root.fold-narrow .fold-summary, .fold-root.fold-narrow .fold-status { grid-column: 1 / -1; }
.fold-root.fold-narrow .fold-chooser:not([hidden]), .fold-root.fold-narrow .fold-actions:not([hidden]) { display: contents; }
.fold-root.fold-narrow .fold-tally { grid-column: 1 / -1; }
.fold-root.fold-narrow .fold-glyph { display: inline; }
.fold-root.fold-narrow .fold-label { display: none; }
.fold-root [hidden] { display: none; }
`;

/**
 * Mount one Fold Ferry chart into `container`. The returned render
 * repaints a stationary chart from a model; bind wires the delegated
 * native controls to a dispatch under an abort signal; cancelFold drops
 * any running fold visual; dispose removes only the owned root, style
 * and listeners and stays safe when called twice.
 * @param {HTMLElement} container
 * @returns {{ render: (model: FoldViewModel) => void, bind: (dispatch: (action: Action) => void, signal: AbortSignal) => void, cancelFold: () => void, dispose: () => void }}
 */
export function createView(container) {
  const uid = `fold-view-${(viewCount += 1)}`;
  let disposed = false;
  let lastModel = null;
  let landmarkKey = '';
  let chooserMode = '';
  let chooserStageId = 0;
  let winShown = false;
  let prevRun = null;
  let ghostNode = null;
  let overlay = null;

  // ---- Owned root, style and chart skeleton.
  const root = document.createElement('div');
  root.className = 'fold-root';
  const style = document.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);

  const chart = svgEl('svg', {
    class: 'fold-chart',
    viewBox: '0 0 700 700',
    role: 'img',
    'aria-label': 'Fold Ferry chart',
  });
  const defs = svgEl('defs');
  const pier = svgEl('pattern', { id: `${uid}-pier`, width: 20, height: 20, patternUnits: 'userSpaceOnUse' });
  pier.appendChild(svgEl('rect', { width: 20, height: 20, class: 'fold-pierbg' }));
  pier.appendChild(svgEl('rect', { y: 13, width: 20, height: 5, class: 'fold-pierplank' }));
  defs.appendChild(pier);
  const reefHatch = svgEl('pattern', { id: `${uid}-reef`, width: 10, height: 10, patternUnits: 'userSpaceOnUse' });
  reefHatch.appendChild(svgEl('path', { d: 'M-2 2 L2 -2 M0 10 L10 0 M8 12 L12 8', class: 'fold-reefhatch' }));
  defs.appendChild(reefHatch);
  chart.appendChild(defs);

  const grid = svgEl('g', { class: 'fold-grid' });
  grid.appendChild(svgEl('rect', { x: 50, y: 50, width: 600, height: 600, class: 'fold-sheet' }));
  for (let i = 0; i <= 6; i += 1) {
    const edge = 50 + 100 * i;
    grid.appendChild(svgEl('line', { x1: edge, y1: 50, x2: edge, y2: 650, class: 'fold-gridline' }));
    grid.appendChild(svgEl('line', { x1: 50, y1: edge, x2: 650, y2: edge, class: 'fold-gridline' }));
  }
  for (let c = 1; c <= 6; c += 1) {
    const column = svgEl('text', {
      x: 100 * c,
      y: 30,
      class: 'fold-coord',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    column.textContent = String.fromCharCode(64 + c);
    grid.appendChild(column);
    const row = svgEl('text', {
      x: 25,
      y: 100 * c,
      class: 'fold-coord',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    row.textContent = String(c);
    grid.appendChild(row);
  }
  chart.appendChild(grid);

  const landmarks = svgEl('g', { class: 'fold-landmarks' });
  const trails = svgEl('g', { class: 'fold-trails' });
  const seamLayer = svgEl('g', { class: 'fold-seams' });
  const boats = svgEl('g', { class: 'fold-boats' });
  const fx = svgEl('g', { class: 'fold-fx' });
  chart.append(landmarks, trails, seamLayer, boats, fx);

  // The solid boat is one stable node; the ghost is rebuilt per preview.
  const solidBoat = buildBoat('solid');
  boats.appendChild(solidBoat.node);

  // ---- Ticket panel.
  const panel = document.createElement('div');
  panel.className = 'fold-panel';

  const head = document.createElement('header');
  head.className = 'fold-head';
  head.appendChild(buildIcon());
  const headText = document.createElement('div');
  const stageLine = htmlEl('span', 'fold-stage');
  const titleLine = htmlEl('strong', 'fold-title');
  headText.append(stageLine, titleLine);
  const ticketHole = htmlEl('span', 'fold-ticket-hole');
  ticketHole.setAttribute('aria-hidden', 'true');
  head.append(headText, ticketHole);

  const hud = htmlEl('p', 'fold-hud');
  const strips = htmlEl('div', 'fold-strips');
  const status = htmlEl('div', 'fold-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const chooser = htmlEl('div', 'fold-chooser');
  const actions = htmlEl('div', 'fold-actions');
  const summary = htmlEl('div', 'fold-summary');
  summary.append(hud, strips);
  const announcement = htmlEl('div', 'fold-announcement');
  announcement.setAttribute('aria-live', 'polite');
  announcement.setAttribute('aria-atomic', 'true');
  panel.append(head, summary, status, chooser, actions, announcement);
  root.append(chart, panel);
  container.appendChild(root);

  // ---- Stable action controls.
  const foldButton = htmlEl('button', 'fold-fold', 'Fold');
  foldButton.type = 'button';
  foldButton.dataset.action = 'fold';

  const undoButton = document.createElement('button');
  undoButton.type = 'button';
  undoButton.dataset.action = 'undo';
  undoButton.setAttribute('aria-label', 'Undo');
  const undoGlyph = htmlEl('span', 'fold-glyph', '↶');
  undoGlyph.setAttribute('aria-hidden', 'true');
  undoButton.append(undoGlyph, htmlEl('span', 'fold-label', 'Undo'));

  const restartButton = document.createElement('button');
  restartButton.type = 'button';
  restartButton.dataset.action = 'restart';
  restartButton.setAttribute('aria-label', 'Restart');
  const restartGlyph = htmlEl('span', 'fold-glyph', '⟳');
  restartGlyph.setAttribute('aria-hidden', 'true');
  restartButton.append(restartGlyph, htmlEl('span', 'fold-label', 'Restart'));

  const tally = htmlEl('p', 'fold-tally');
  const replayButton = htmlEl('button', 'fold-replay', 'Replay');
  replayButton.type = 'button';
  replayButton.dataset.action = 'replay';
  const nextButton = htmlEl('button', 'fold-next', 'Next');
  nextButton.type = 'button';
  nextButton.dataset.action = 'next';

  actions.append(foldButton, undoButton, restartButton);

  // ---- Action plumbing: every control is a native element; bind wires
  // the delegated listeners to the host dispatch and the signal releases
  // them with the instance.
  /**
   * @param {(action: Action) => void} dispatch
   * @param {AbortSignal} signal
   */
  function bind(dispatch, signal) {
    const bound = [];
    function listen(target, type, handler) {
      target.addEventListener(type, handler);
      bound.push([target, type, handler]);
    }
    function release() {
      for (const [target, type, handler] of bound.splice(0)) {
        target.removeEventListener(type, handler);
      }
    }

    listen(actions, 'click', (event) => {
      const target = event.target;
      const button = target instanceof Element ? target.closest('[data-action]') : null;
      if (button && actions.contains(button)) {
        dispatch({ action: button.dataset.action });
      }
    });

    listen(chooser, 'click', (event) => {
      const target = event.target;
      const button = target instanceof Element ? target.closest('[data-crease]') : null;
      if (button) {
        dispatch({ action: 'select', crease: button.dataset.crease });
      }
    });

    listen(chooser, 'change', (event) => {
      const target = event.target;
      if (target instanceof Element && target.matches('select') && target.value) {
        dispatch({ action: 'select', crease: target.value });
      }
    });

    if (signal.aborted) {
      release();
    } else {
      signal.addEventListener('abort', release, { once: true });
    }
  }

  // ---- Narrow hosts swap the crease buttons for a labeled native
  // select. An unmeasurable container (width 0) stays in button mode.
  function isNarrow() {
    const rect =
      typeof container.getBoundingClientRect === 'function' ? container.getBoundingClientRect() : null;
    const width = rect ? rect.width : 0;
    return width > 0 && width < 600;
  }

  /**
   * The spoken name of one crease: its axis and the boundary it runs
   * between — letters for the columns a V crosses, numbers for the rows
   * an H crosses.
   * @param {string} crease
   * @returns {string}
   */
  function creaseLabel(crease) {
    const n = Number(crease[1]);
    return crease[0] === 'V'
      ? `Vertical between ${String.fromCharCode(64 + n)} and ${String.fromCharCode(64 + n + 1)}`
      : `Horizontal between ${n} and ${n + 1}`;
  }

  function buildChooser(stage) {
    chooser.textContent = '';
    if (chooserMode === 'select') {
      const wrap = htmlEl('label', 'fold-selectwrap', 'Fold line');
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Fold line');
      select.className = 'fold-select';
      for (const crease of stage.creases) {
        const option = document.createElement('option');
        option.value = crease;
        option.textContent = crease;
        option.setAttribute('aria-label', creaseLabel(crease));
        select.appendChild(option);
      }
      wrap.appendChild(select);
      chooser.appendChild(wrap);
      return;
    }
    for (const crease of stage.creases) {
      const button = htmlEl('button', 'fold-crease', crease);
      button.type = 'button';
      button.dataset.crease = crease;
      button.setAttribute('aria-label', creaseLabel(crease));
      chooser.appendChild(button);
    }
  }

  // ---- Landmarks: striped pier with twin posts, jagged hatched reefs
  // and scalloped numbered offices with checked holes.
  function buildLandmarks(stage, punches) {
    landmarks.textContent = '';
    const [dockX, dockY] = stage.dock;
    const left = 50 + 100 * (dockX - 1);
    const top = 50 + 100 * (dockY - 1);
    const pierRect = svgEl('rect', { x: left, y: top, width: 100, height: 100, rx: 6, class: 'fold-pier' });
    pierRect.setAttribute('fill', `url(#${uid}-pier)`);
    landmarks.appendChild(pierRect);
    landmarks.appendChild(svgEl('circle', { cx: left + 12, cy: top + 12, r: 7, class: 'fold-post' }));
    landmarks.appendChild(svgEl('circle', { cx: left + 88, cy: top + 12, r: 7, class: 'fold-post' }));
    for (const reef of stage.reefs) {
      const [cx, cy] = cellCenter(reef);
      const jag = svgEl('path', { d: jaggedPath(cx, cy), class: 'fold-reef' });
      jag.setAttribute('fill', `url(#${uid}-reef)`);
      landmarks.appendChild(jag);
    }
    stage.offices.forEach((office, index) => {
      const [cx, cy] = cellCenter(office);
      const done = index < punches;
      landmarks.appendChild(
        svgEl('path', {
          d: scallopPath(cx, cy, 30),
          class: done ? 'fold-office fold-office-done' : 'fold-office',
        }),
      );
      if (done) {
        landmarks.appendChild(svgEl('circle', { cx, cy, r: 11, class: 'fold-hole' }));
        landmarks.appendChild(
          svgEl('path', {
            d: `M ${cx - 6} ${cy - 1} L ${cx - 2} ${cy + 4} L ${cx + 7} ${cy - 6}`,
            class: 'fold-check',
          }),
        );
      }
      const number = svgEl('text', {
        x: cx,
        y: cy,
        class: done ? 'fold-officenumber fold-officenumber-done' : 'fold-officenumber',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      number.textContent = circled(index);
      landmarks.appendChild(number);
    });
  }

  // ---- Dry outlines: every cell a committed fold has already left.
  function buildTrails(run) {
    trails.textContent = '';
    const seen = new Set();
    for (let i = 0; i < run.frames.length - 1; i += 1) {
      const cell = run.frames[i].cell;
      const key = `${cell[0]},${cell[1]}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const [cx, cy] = cellCenter(cell);
      trails.appendChild(
        svgEl('rect', { x: cx - 38, y: cy - 38, width: 76, height: 76, rx: 12, class: 'fold-dry' }),
      );
    }
  }

  // ---- The selected crease: one dashed seam with directional arrows.
  function buildSeam(stage, selected, lastCell, finished) {
    seamLayer.textContent = '';
    if (finished || typeof selected !== 'string' || !stage.creases.includes(selected)) {
      return;
    }
    const vertical = selected[0] === 'V';
    const n = Number(selected[1]);
    const hinge = seamOffset(selected);
    const dir = lastCell[vertical ? 0 : 1] <= n ? 1 : -1;
    const line = svgEl('line', {
      ...(vertical
        ? { x1: hinge, y1: 50, x2: hinge, y2: 650 }
        : { x1: 50, y1: hinge, x2: 650, y2: hinge }),
      class: 'fold-seamline',
    });
    line.setAttribute('data-seam', selected);
    seamLayer.appendChild(line);
    for (const t of [175, 350, 525]) {
      let arrow;
      if (vertical) {
        arrow =
          dir === 1
            ? `${hinge - 12},${t - 9} ${hinge + 16},${t} ${hinge - 12},${t + 9}`
            : `${hinge + 12},${t - 9} ${hinge - 16},${t} ${hinge + 12},${t + 9}`;
      } else {
        arrow =
          dir === 1
            ? `${t - 9},${hinge - 12} ${t},${hinge + 16} ${t + 9},${hinge - 12}`
            : `${t - 9},${hinge + 12} ${t},${hinge - 16} ${t + 9},${hinge + 12}`;
      }
      seamLayer.appendChild(svgEl('polygon', { points: arrow, class: 'fold-arrow' }));
    }
  }

  // ---- Fold motion: a temporary clipped copy of the departing leaf is
  // drawn over the committed board, hinged on the crease at 100n + 50 and
  // folded through scale 1 → 0 → −1 → 0 → 1 at 0, 70, 140, 210 and 280 ms.
  // Only the leaf ever mirrors, never HUD text. A new generation cancels
  // any running visual, a late finish is ignored unless its generation and
  // overlay are both still current, and reduced motion or an absent
  // animate leaves only the static transfer print. The committed move is
  // never delayed for any of it.
  const canAnimate = typeof root.animate === 'function';
  let foldGeneration = 0;

  /**
   * Cancel the running fold visual: bump the generation so late finish
   * callbacks are ignored, detach the active reference, cancel its
   * animation and remove its nodes.
   */
  function cancelFold() {
    foldGeneration += 1;
    const active = overlay;
    overlay = null;
    if (!active) {
      return;
    }
    if (active.animation && typeof active.animation.cancel === 'function') {
      active.animation.cancel();
    }
    for (const node of active.nodes) {
      node.remove();
    }
  }

  /**
   * Start one fold visual: cancel whatever was running, capture the new
   * generation and draw the clipped copy of the departing leaf over the
   * committed board. Pure presentation — the move itself is already
   * committed and is never waited on.
   * @param {import('./rules.js').Run} previous the run before the fold
   * @param {string} crease the crease that carried the fold
   */
  function animateFold(previous, crease) {
    cancelFold();
    if (!canAnimate) {
      return;
    }
    if (typeof globalThis.matchMedia === 'function') {
      const query = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
      if (query && query.matches) {
        return;
      }
    }
    if (typeof crease !== 'string' || !level(previous.id).creases.includes(crease)) {
      return;
    }
    const origin = previous.frames[previous.frames.length - 1].cell;
    const vertical = crease[0] === 'V';
    const hinge = seamOffset(crease);
    const fromLow = origin[vertical ? 0 : 1] <= Number(crease[1]);

    const leafRect = vertical
      ? {
          x: fromLow ? 50 : hinge,
          y: 50,
          width: fromLow ? hinge - 50 : 650 - hinge,
          height: 600,
        }
      : {
          x: 50,
          y: fromLow ? 50 : hinge,
          width: 600,
          height: fromLow ? hinge - 50 : 650 - hinge,
        };
    const leaf = svgEl('g', { class: 'fold-leaf', 'aria-hidden': 'true' });
    // Snapshot the departing face before the committed landmarks and prints change.
    leaf.append(grid.cloneNode(true), landmarks.cloneNode(true), trails.cloneNode(true));
    // The boat is clipped to the departing leaf so a wide hull never
    // spills across the crease while the leaf folds.
    const clipId = `${uid}-leaf-${foldGeneration}`;
    const clip = svgEl('clipPath', { id: clipId });
    clip.appendChild(svgEl('rect', leafRect));
    defs.appendChild(clip);
    leaf.setAttribute('clip-path', `url(#${clipId})`);
    const leafBoat = solidBoat.node.cloneNode(true);
    leafBoat.removeAttribute('data-cell');
    leafBoat.removeAttribute('data-ink');
    leaf.appendChild(leafBoat);
    fx.appendChild(leaf);

    const generation = foldGeneration;
    const active = { nodes: [clip, leaf], animation: null };
    let animation;
    try {
      // Through the attribute: not every DOM gives SVG elements a CSSOM
      // style object, and the hinge is pure presentation.
      leaf.setAttribute(
        'style',
        `transform-origin: ${vertical ? `${hinge}px 0px` : `0px ${hinge}px`}`,
      );
      const squeeze = vertical ? 'scaleX' : 'scaleY';
      animation = leaf.animate(
        [
          { transform: `${squeeze}(1)` },
          { transform: `${squeeze}(0)` },
          { transform: `${squeeze}(-1)` },
          { transform: `${squeeze}(0)` },
          { transform: `${squeeze}(1)` },
        ],
        { duration: 280 },
      );
    } catch {
      clip.remove();
      leaf.remove();
      return;
    }
    active.animation = animation;
    animation.onfinish = () => {
      if (generation === foldGeneration && overlay === active) {
        overlay = null;
        for (const node of active.nodes) {
          node.remove();
        }
      }
    };
    overlay = active;
  }

  // ---- Resize: the host box may cross the 600 px line at any time.
  let observer = null;
  if (typeof globalThis.ResizeObserver === 'function') {
    observer = new globalThis.ResizeObserver(() => {
      if (!disposed && lastModel) {
        render(lastModel);
      }
    });
    observer.observe(container);
  }

  // ---- Focus hygiene: a focused control that disappears or disables
  // would drop focus to the body. Hand it back to the host while focus
  // is still on one of ours — never pulling focus that belongs to
  // another mounted instance.
  /**
   * @param {Element} control
   */
  function releaseFocus(control) {
    if (document.activeElement === control) {
      container.focus();
    }
  }

  /**
   * @param {Element} scope
   */
  function releaseFocused(scope) {
    const active = document.activeElement;
    if (active !== null && scope.contains(active)) {
      container.focus();
    }
  }

  /**
   * Disable a control, returning focus to the host first when the
   * control itself holds it.
   * @param {HTMLButtonElement | HTMLSelectElement} control
   * @param {boolean} disabled
   */
  function disableControl(control, disabled) {
    if (disabled) releaseFocus(control);
    control.disabled = disabled;
  }

  /**
   * @param {FoldViewModel} model
   */
  function render(model) {
    if (disposed || !model || !model.run) {
      return;
    }
    lastModel = model;
    cancelFold();

    const run = model.run;
    const stage = level(run.id);
    const selected = model.selected;
    const paused = Boolean(model.paused);
    const finished = won(run);
    const last = run.frames[run.frames.length - 1];
    const moveCount = moves(run);
    const predicted = finished ? { ok: false, reason: 'finished' } : preview(run, selected);

    if (prevRun && prevRun.id === run.id && run.frames.length > prevRun.frames.length && !paused) {
      announcement.textContent = `Landed at ${cellLabel(last.cell)}. Punches: ${last.punches} of ${stage.offices.length}.`;
      animateFold(prevRun, last.via);
    } else if (prevRun !== run) {
      announcement.textContent = '';
    }
    prevRun = run;

    // Header and HUD.
    ticketHole.hidden = !finished;
    stageLine.textContent = `Stage ${stage.id}`;
    titleLine.textContent = stage.title;
    hud.textContent = `${moveCount} fold${moveCount === 1 ? '' : 's'} · par ${stage.par}`;

    // Numbered punch strip.
    strips.textContent = '';
    strips.hidden = stage.offices.length === 0;
    for (let i = 0; i < stage.offices.length; i += 1) {
      strips.appendChild(
        htmlEl('span', i < last.punches ? 'fold-punch fold-punch-done' : 'fold-punch', circled(i)),
      );
    }

    // Chart landmarks, trails, seam and boats.
    const key = `${stage.id}:${last.punches}`;
    if (key !== landmarkKey) {
      buildLandmarks(stage, last.punches);
      landmarkKey = key;
    }
    buildTrails(run);
    buildSeam(stage, selected, last.cell, finished);

    const [cx, cy] = cellCenter(last.cell);
    solidBoat.node.setAttribute('data-cell', `${last.cell[0]},${last.cell[1]}`);
    solidBoat.node.setAttribute('transform', `translate(${cx},${cy})`);
    let solidDir = 1;
    if (last.via && last.via[0] === 'V' && run.frames.length > 1) {
      const originCell = run.frames[run.frames.length - 2].cell;
      solidDir = originCell[0] <= Number(last.via[1]) ? 1 : -1;
    }
    solidBoat.stamp.setAttribute('transform', solidDir === -1 ? 'scale(-1,1)' : 'scale(1,1)');

    if (ghostNode) {
      ghostNode.remove();
      ghostNode = null;
    }
    if (predicted.ok) {
      const ghost = buildBoat('ghost');
      const [gx, gy] = cellCenter(predicted.frame.cell);
      ghost.node.setAttribute('data-cell', `${predicted.frame.cell[0]},${predicted.frame.cell[1]}`);
      ghost.node.setAttribute('transform', `translate(${gx},${gy})`);
      let ghostDir = 1;
      if (typeof selected === 'string' && selected[0] === 'V') {
        ghostDir = last.cell[0] <= Number(selected[1]) ? 1 : -1;
      }
      ghost.stamp.setAttribute('transform', ghostDir === -1 ? 'scale(-1,1)' : 'scale(1,1)');
      boats.appendChild(ghost.node);
      ghostNode = ghost.node;
    }

    // Destination or explicit failure reason, kept polite and literal.
    let message;
    if (finished) {
      message = `Ticket stamped · ${moveCount} fold${moveCount === 1 ? '' : 's'} · ${points(score(run))} points`;
    } else if (!predicted.ok) {
      message = REASONS[predicted.reason];
    } else if (
      last.cell[0] === stage.dock[0] &&
      last.cell[1] === stage.dock[1] &&
      last.punches < stage.offices.length
    ) {
      message = `Missing ${circled(last.punches)} at ${cellLabel(stage.offices[last.punches])}`;
    } else {
      message = `Fold along the dots to print your boat at ${cellLabel(predicted.frame.cell)}.`;
    }
    if (stage.id === 2 && moveCount === 0 && predicted.ok) {
      message = `Collect ① before docking. → ${cellLabel(predicted.frame.cell)}`;
    }
    if (status.textContent !== message) status.textContent = message;

    // Crease chooser: buttons by default, a labeled select below 600 px.
    const mode = isNarrow() ? 'select' : 'buttons';
    if (mode === 'select') {
      root.classList.add('fold-narrow');
    } else {
      root.classList.remove('fold-narrow');
    }
    if (mode !== chooserMode || stage.id !== chooserStageId) {
      releaseFocused(chooser);
      chooserMode = mode;
      chooserStageId = stage.id;
      buildChooser(stage);
    }
    if (finished) {
      releaseFocused(chooser);
    }
    chooser.hidden = finished;
    const frozen = finished || paused;
    if (mode === 'select') {
      const select = chooser.querySelector('select');
      if (select) {
        disableControl(select, frozen);
        if (stage.creases.includes(selected)) {
          select.value = selected;
        }
      }
    } else {
      for (const button of chooser.querySelectorAll('[data-crease]')) {
        const on = button.dataset.crease === selected;
        button.classList.toggle('fold-crease-on', on);
        button.setAttribute('aria-pressed', on ? 'true' : 'false');
        disableControl(button, frozen);
      }
    }

    // Actions: Fold/Undo/Restart while playing, score/best/Replay/Next
    // once the ticket is stamped.
    if (finished) {
      if (!winShown) {
        releaseFocused(actions);
        actions.textContent = '';
        actions.append(tally, replayButton, nextButton);
        winShown = true;
      }
      disableControl(replayButton, paused);
      disableControl(nextButton, paused);
      tally.textContent = `${points(score(run))} points · best ${points(
        Number.isFinite(model.best) ? model.best : 0,
      )}`;
      nextButton.textContent = stage.id === 8 ? 'First Crossing' : 'Next';
    } else {
      if (winShown) {
        releaseFocused(actions);
        actions.textContent = '';
        actions.append(foldButton, undoButton, restartButton);
        winShown = false;
      }
      disableControl(foldButton, paused || !predicted.ok);
      disableControl(undoButton, paused || moveCount === 0);
      disableControl(restartButton, paused);
    }
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelFold();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    root.remove();
  }

  function announceBlocked() {
    announcement.textContent = `Blocked. ${status.textContent}.`;
  }

  return { render, bind, cancelFold, announceBlocked, dispose };
}