/**
 * Switchyard — the panel view. One persistent root holds a scoped
 * stylesheet, the HUD strip, the SVG yard, the ticket column with its
 * hint line, and the tap controls. render() only paints the state it is
 * handed: no clock, no input handlers, and no storage live here.
 */

import { schedule } from './rules.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BLOCK_NAMES = ['Gate', 'A', 'B', 'C'];
const POINT_NAMES = [null, 'A', 'B', 'C'];
const SHAPE_NAMES = { 1: 'circle', 2: 'triangle', 3: 'square' };
const COMPACT_WIDTH = 560;
// The compact column has to fit a 568px-tall phone viewport in one
// screen: 548px of mount plus the host's 2px of slack keeps the header
// and the whole 44px flip row above the fold without scrolling.
const COMPACT_HEIGHT = 548;
const SLIDE_MS = 180;

// The result panel and the polite announcement share one headline.
const OUTCOME_HEADLINE = Object.freeze({
  misroutes: 'Two tickets left at the wrong station.',
  deadlock: 'The yard jammed solid.',
  clear: 'Every ticket reached its station before dawn.',
  timeout: 'Dawn arrived with tickets still running.',
});

export function outcomeHeadline({ outcome, wrong, late }) {
  if (outcome !== 'clear' || (!wrong && !late)) return OUTCOME_HEADLINE[outcome] ?? '';
  const issues = [];
  if (wrong) issues.push('1 misroute'); // A second misroute ends the shift.
  if (late) issues.push(`${late} late ${late === 1 ? 'delivery' : 'deliveries'}`);
  return `Shift cleared with ${issues.join(' and ')}.`;
}

// A tight viewBox keeps the type readable even on the narrow panel.
const CENTER = { x: 180, y: 140 };
const RING = 39;
const POSITION = [
  { x: 45, y: 140 },
  { x: 180, y: 44 },
  { x: 315, y: 140 },
  { x: 180, y: 236 },
];

let panelCount = 0;

const SCOPED_CSS = `
.sw-root {
  --sw-ink: #101827;
  --sw-rail: #718399;
  --sw-label: #FFF2CF;
  --sw-path: #FFBB52;
  --sw-delivered: #71E3CA;
  --sw-danger: #FF776E;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
  min-height: 0;
  box-sizing: border-box;
  border-radius: 12px;
  background: var(--sw-ink);
  color: var(--sw-label);
  font-family: system-ui, "Segoe UI", sans-serif;
}
.sw-root *,
.sw-root *::before,
.sw-root *::after {
  box-sizing: border-box;
}
.sw-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 4px 8px;
  background: #182436;
  border: 1px solid var(--sw-rail);
  border-radius: 8px;
}
.sw-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.sw-stat-label {
  font-size: 11px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--sw-rail);
}
.sw-stat-value {
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.sw-lamp-row {
  display: flex;
  align-items: center;
  gap: 3px;
}
.sw-lamp {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1px solid var(--sw-rail);
  background: transparent;
}
.sw-lamp[data-lamp="error"][data-lit="true"],
.sw-lamp[data-lamp="jam"][data-lit="true"] {
  background: var(--sw-danger);
  border-color: var(--sw-danger);
}
.sw-lamp[data-lamp="sound"][data-lit="true"] {
  background: var(--sw-delivered);
  border-color: var(--sw-delivered);
}
.sw-main {
  display: flex;
  flex: 1;
  min-height: 0;
  gap: 6px;
}
.sw-root[data-compact="true"] {
  gap: 4px;
}
.sw-root[data-compact="true"] .sw-main {
  flex-direction: column;
  gap: 4px;
}
.sw-board {
  display: block;
  flex: 1 1 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
}
.sw-side {
  display: flex;
  flex: 0 0 178px;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
}
.sw-root[data-compact="true"] .sw-side {
  flex: none;
  gap: 4px;
}
.sw-tickets {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sw-tickets[data-layout="column"] {
  flex-direction: column;
}
.sw-tickets[data-layout="row"] {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.sw-tickets[data-layout="row"] .sw-ticket {
  justify-content: center;
  flex-wrap: wrap;
  gap: 2px;
  padding: 4px 2px;
}
.sw-tickets[data-layout="row"] .sw-ticket-fields {
  width: 100%;
  text-align: center;
}
.sw-root[data-compact="true"] .sw-tickets[data-layout="row"] .sw-ticket {
  padding: 2px;
}
.sw-ticket {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 4px 6px;
  border: 1px solid var(--sw-rail);
  border-radius: 8px;
  background: rgba(255, 242, 207, 0.06);
}
.sw-ticket-id {
  min-width: 20px;
  font-weight: 700;
  text-align: center;
}
.sw-ticket-fields {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}
.sw-ticket-field-label {
  color: var(--sw-rail);
}
.sw-shape {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
}
.sw-hint {
  margin: 0;
  min-height: 42px;
  padding: 4px 6px;
  border-left: 3px solid var(--sw-path);
  font-size: 13px;
  line-height: 1.3;
}
.sw-results {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--sw-rail);
  border-radius: 8px;
  background: rgba(255, 242, 207, 0.06);
}
.sw-tickets[hidden],
.sw-results[hidden] {
  display: none;
}
.sw-results-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--sw-danger);
}
.sw-root[data-outcome="clear"] .sw-results-title {
  color: var(--sw-delivered);
}
.sw-results-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  margin: 0;
  padding: 0;
}
.sw-result {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 60px;
}
.sw-result-label {
  font-size: 11px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--sw-rail);
}
.sw-result-value {
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--sw-label);
}
.sw-root[data-compact="true"] .sw-results-grid {
  grid-template-columns: repeat(3, 1fr);
}
.sw-controls {
  display: grid;
  grid-template-columns: 1.4fr repeat(4, 1fr);
  gap: 6px;
}
.sw-root[data-compact="true"] .sw-controls {
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
}
.sw-root[data-compact="true"] .sw-btn { grid-column: span 2; }
.sw-root[data-compact="true"] .sw-btn:nth-child(-n+2) { grid-column: span 3; }
.sw-btn-primary[aria-pressed="true"] {
  background: var(--sw-delivered);
  border-color: var(--sw-delivered);
  box-shadow: inset 0 0 0 3px var(--sw-ink);
}
.sw-punched {
  margin-left: auto;
  color: #101827;
  background: #71E3CA;
  padding: 6px 8px;
  border-radius: 4px;
  font-size: 12px;
  white-space: nowrap;
}
.sw-punched::before {
  content: "";
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  margin-right: 6px;
  background: #101827;
}
.sw-btn {
  min-height: 44px;
  min-width: 44px;
  padding: 6px 2px;
  border: 1px solid var(--sw-rail);
  border-radius: 8px;
  background: var(--sw-rail);
  color: var(--sw-ink);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.sw-btn-primary {
  background: var(--sw-path);
  border-color: var(--sw-path);
}
.sw-btn:focus-visible {
  outline: 3px solid var(--sw-path);
  outline-offset: 2px;
}
/* A control the current phase cannot act on is dimmed and out of order. */
.sw-root button:disabled {
  opacity: 0.45;
  cursor: default;
}
.sw-route {
  fill: none;
  stroke: var(--sw-rail);
  stroke-width: 2.5;
  stroke-dasharray: 2 6;
  stroke-linecap: round;
}
.sw-route[data-selected="true"] {
  stroke: var(--sw-path);
  stroke-dasharray: none;
}
.sw-arrowhead {
  fill: var(--sw-rail);
}
.sw-stopbar {
  display: none;
  stroke: var(--sw-danger);
  stroke-width: 5;
  stroke-linecap: round;
}
.sw-socket[data-blocked="true"] .sw-stopbar {
  display: block;
}
.sw-socket-ring {
  fill: rgba(113, 131, 153, 0.12);
  stroke: #D6AD67;
  stroke-width: 3;
}
.sw-socket[data-active="true"] .sw-socket-ring {
  fill: rgba(255, 187, 82, 0.14);
  stroke: var(--sw-path);
}
.sw-block-label {
  fill: var(--sw-label);
  font-size: 15px;
  font-weight: 700;
}
.sw-point-label {
  fill: var(--sw-label);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.02em;
}
.sw-engine-shape {
  fill: var(--sw-label);
  stroke: var(--sw-ink);
  stroke-width: 2;
}
.sw-engine-id {
  fill: var(--sw-ink);
  font-size: 16px;
  font-weight: 700;
}
.sw-clock-face {
  fill: none;
  stroke: var(--sw-rail);
  stroke-width: 2;
}
.sw-clock-hand {
  stroke: var(--sw-path);
  stroke-width: 2.5;
  stroke-linecap: round;
}
.sw-clock-readout {
  fill: var(--sw-label);
  font-size: 15px;
  font-weight: 700;
}
`;

function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      el.setAttribute(name, String(value));
    }
  }
  if (text !== undefined) {
    el.textContent = String(text);
  }
  return el;
}

function htmlEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = String(text);
  }
  return el;
}

function unit(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

// Small destination glyph for a ticket card: circle A, triangle B, square C.
// The shape is the card's only picture of the station, so the glyph names
// it instead of hiding itself from assistive technology.
function shapeGlyph(dest) {
  const glyph = svgEl('svg', { class: 'sw-shape', viewBox: '0 0 20 20', role: 'img' });
  glyph.setAttribute('aria-label', `Destination ${BLOCK_NAMES[dest]}`);
  if (dest === 1) {
    glyph.append(svgEl('circle', { class: 'sw-engine-shape', cx: 10, cy: 10, r: 8 }));
  } else if (dest === 2) {
    glyph.append(svgEl('path', { class: 'sw-engine-shape', d: 'M 10 2 L 18 17 L 2 17 Z' }));
  } else {
    glyph.append(svgEl('rect', { class: 'sw-engine-shape', x: 3, y: 3, width: 14, height: 14 }));
  }
  return glyph;
}

function ticketCard(ticket) {
  const card = htmlEl('li', 'sw-ticket');
  card.dataset.ticket = String(ticket.id);
  card.append(htmlEl('span', 'sw-ticket-id', String(ticket.id)));
  card.append(shapeGlyph(ticket.dest));
  const fields = htmlEl('span', 'sw-ticket-fields');
  for (const [label, value] of [
    ['Release', ticket.release],
    ['Due', ticket.due],
  ]) {
    const row = htmlEl('span', 'sw-ticket-field');
    row.append(htmlEl('span', 'sw-ticket-field-label', `${label} `));
    const field = htmlEl('span', 'sw-ticket-value', String(value));
    field.dataset.field = label.toLowerCase();
    row.append(field);
    fields.append(row);
  }
  card.append(fields);
  return card;
}

// Engine marker for one live ticket: destination shape plus the ID label.
function engineMarker(id, dest) {
  const marker = svgEl('g', { class: 'sw-engine' });
  marker.setAttribute('data-engine', String(id));
  marker.setAttribute('data-shape', SHAPE_NAMES[dest]);
  marker.append(svgEl('rect', { x: -31, y: -12, width: 62, height: 24, rx: 7, fill: 'var(--sw-path)' }));
  for (const x of [-27, -19]) {
    marker.append(svgEl('rect', { class: 'sw-engine-window', x, y: -6, width: 6, height: 10,
      rx: 1, fill: 'var(--sw-ink)' }));
  }
  const badge = svgEl('g', { transform: 'translate(19 0) scale(.82)' });
  marker.append(badge);
  if (dest === 1) {
    badge.append(svgEl('circle', { class: 'sw-engine-shape', r: 10 }));
  } else if (dest === 2) {
    badge.append(svgEl('path', { class: 'sw-engine-shape', d: 'M 0 -11 L 10 7 L -10 7 Z' }));
  } else {
    badge.append(svgEl('rect', { class: 'sw-engine-shape', x: -9, y: -9, width: 18, height: 18 }));
  }
  marker.append(svgEl('text', { class: 'sw-engine-id', x: -2, y: 6, 'text-anchor': 'middle' }, String(id)));
  return marker;
}

// The oldest ticket on the board leads the hint and the highlight.
function leadBlock(state) {
  let lead = null;
  state.blocks.forEach((id, index) => {
    if (id !== null && (lead === null || id < lead.id)) {
      lead = { id, index };
    }
  });
  return lead;
}

/**
 * Build one switchyard panel inside `container`.
 *
 * @param {HTMLElement} container
 * @param {HTMLElement} [host] Outer element that owns the frame dimensions.
 * @returns {{
 *   root: HTMLElement,
 *   render: (state: object, phase: string, remainingMs: number, soundOn: boolean, report?: object|null) => void,
 *   resize: () => void,
 *   dispose: () => void,
 * }}
 */
export function createPanel(container, host = container) {
  const hostMinHeight = host.style.minHeight;
  const mountHeight = container.style.height;
  const markerId = `sw-arrow-${(panelCount += 1)}`;

  const root = htmlEl('div', 'sw-root');
  root.dataset.phase = 'idle';
  root.dataset.compact = 'false';

  const style = document.createElement('style');
  style.textContent = SCOPED_CSS;
  root.append(style);

  // --- HUD strip -------------------------------------------------------
  const strip = htmlEl('div', 'sw-strip');
  const statValues = {};
  for (const [name, label] of [
    ['tick', 'Tick'],
    ['score', 'Score'],
    ['streak', 'Streak'],
  ]) {
    const block = htmlEl('div', 'sw-stat');
    block.append(htmlEl('span', 'sw-stat-label', label));
    const value = htmlEl('span', 'sw-stat-value', '0');
    value.dataset.stat = name;
    block.append(value);
    strip.append(block);
    statValues[name] = value;
  }
  const lampRows = {};
  for (const [kind, count] of [
    ['error', 2],
    ['jam', 3],
    ['sound', 1],
  ]) {
    const row = htmlEl('div', 'sw-lamp-row');
    const lamps = [];
    for (let i = 0; i < count; i += 1) {
      const lamp = htmlEl('span', 'sw-lamp');
      lamp.dataset.lamp = kind;
      lamp.dataset.lit = 'false';
      lamp.setAttribute('aria-hidden', 'true');
      row.append(lamp);
      lamps.push(lamp);
    }
    strip.append(row);
    lampRows[kind] = lamps;
  }

  // --- Board ------------------------------------------------------------
  const board = svgEl('svg', {
    viewBox: '0 0 360 280',
    class: 'sw-board',
    'aria-hidden': 'true',
  });
  const defs = svgEl('defs');
  const arrow = svgEl('marker', {
    id: markerId,
    viewBox: '0 0 10 10',
    refX: 9,
    refY: 5,
    markerWidth: 7,
    markerHeight: 7,
    orient: 'auto',
  });
  arrow.append(svgEl('path', { class: 'sw-arrowhead', d: 'M 0 0 L 10 5 L 0 10 z' }));
  defs.append(arrow);
  board.append(defs);

  const routeGroup = svgEl('g', { class: 'sw-routes' });
  const routes = [];
  for (let i = 0; i < 4; i += 1) {
    const from = POSITION[i];
    const to = POSITION[(i + 1) % 4];
    const dir = unit(from, to);
    const start = { x: from.x + dir.x * RING, y: from.y + dir.y * RING };
    const end = { x: to.x - dir.x * (RING + 14), y: to.y - dir.y * (RING + 14) };
    const route = svgEl('path', {
      class: 'sw-route',
      d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
      'marker-end': `url(#${markerId})`,
    });
    route.setAttribute('data-route', String(i));
    route.setAttribute('data-selected', 'false');
    routeGroup.append(route);
    routes.push(route);
  }
  board.append(routeGroup);

  const socketGroup = svgEl('g', { class: 'sw-sockets' });
  const sockets = [];
  const pointLabels = [];
  for (let i = 0; i < 4; i += 1) {
    const pos = POSITION[i];
    const socket = svgEl('g', { class: 'sw-socket' });
    socket.setAttribute('data-block', String(i));
    socket.setAttribute('data-blocked', 'false');
    socket.setAttribute('data-active', 'false');
    socket.append(svgEl('circle', { class: 'sw-socket-ring', cx: pos.x, cy: pos.y, r: RING }));
    const forward = unit(pos, POSITION[(i + 1) % 4]);
    const nose = { x: pos.x + forward.x * RING, y: pos.y + forward.y * RING };
    const perp = { x: -forward.y, y: forward.x };
    socket.append(
      svgEl('line', {
        class: 'sw-stopbar',
        x1: nose.x - perp.x * 13,
        y1: nose.y - perp.y * 13,
        x2: nose.x + perp.x * 13,
        y2: nose.y + perp.y * 13,
      }),
    );
    socket.append(
      svgEl('text', { class: 'sw-block-label', x: pos.x, y: pos.y - 17, 'text-anchor': 'middle' }, BLOCK_NAMES[i]),
    );
    if (POINT_NAMES[i]) {
      const point = svgEl(
        'text',
        { class: 'sw-point-label', x: pos.x, y: pos.y + 29, 'text-anchor': 'middle' },
        'LOOP',
      );
      point.setAttribute('data-point', POINT_NAMES[i]);
      socket.append(point);
      pointLabels[i] = point;
    }
    socketGroup.append(socket);
    sockets.push(socket);
  }
  board.append(socketGroup);

  const engineGroup = svgEl('g', { class: 'sw-engines' });
  board.append(engineGroup);

  const clockGroup = svgEl('g', { class: 'sw-clock' });
  clockGroup.append(svgEl('circle', { class: 'sw-clock-face', cx: CENTER.x, cy: CENTER.y, r: 43 }));
  const readout = svgEl('text', {
    class: 'sw-clock-readout',
    x: CENTER.x,
    y: CENTER.y + 5,
    'text-anchor': 'middle',
  });
  readout.setAttribute('data-clock', 'readout');
  const seconds = svgEl('tspan', { x: CENTER.x, y: CENTER.y - 2 });
  const suffix = svgEl('tspan', { x: CENTER.x, y: CENTER.y + 15, 'font-size': 13 });
  readout.append(seconds, suffix);
  clockGroup.append(readout);
  board.append(clockGroup);

  let sweepEl = null;
  function ensureSweep() {
    if (sweepEl === null) {
      sweepEl = svgEl('line', {
        class: 'sw-clock-hand',
        x1: CENTER.x,
        y1: CENTER.y,
        x2: CENTER.x,
        y2: CENTER.y - 34,
      });
      sweepEl.setAttribute('data-clock', 'sweep');
      clockGroup.append(sweepEl);
    }
    return sweepEl;
  }
  function dropSweep() {
    if (sweepEl !== null) {
      sweepEl.remove();
      sweepEl = null;
    }
  }

  // --- Side column and controls ------------------------------------------
  const main = htmlEl('div', 'sw-main');
  main.append(board);
  const side = htmlEl('div', 'sw-side');
  const ticketList = htmlEl('ol', 'sw-tickets');
  ticketList.dataset.tickets = '';
  ticketList.dataset.layout = 'column';
  const hint = htmlEl('p', 'sw-hint');
  hint.dataset.hint = '';

  // --- Results band -----------------------------------------------------
  // One band the finished run fills in; it stays out of the layout until
  // a snapshot arrives, and never carries a control.
  const resultsBand = htmlEl('section', 'sw-results');
  resultsBand.dataset.results = '';
  resultsBand.hidden = true;
  const outcomeTitle = htmlEl('p', 'sw-results-title');
  outcomeTitle.dataset.result = 'outcome';
  const resultGrid = htmlEl('div', 'sw-results-grid');
  const resultValues = {};
  for (const [name, label] of [
    ['score', 'Score'],
    ['delivered', 'Delivered'],
    ['late', 'Late'],
    ['wrong', 'Wrong'],
    ['unfinished', 'Unfinished'],
    ['best', 'Record'],
  ]) {
    const cell = htmlEl('div', 'sw-result');
    cell.append(htmlEl('span', 'sw-result-label', label));
    const value = htmlEl('span', 'sw-result-value', '0');
    value.dataset.result = name;
    cell.append(value);
    resultGrid.append(cell);
    resultValues[name] = value;
  }
  resultsBand.append(outcomeTitle, resultGrid);
  side.append(ticketList, hint, resultsBand);
  main.append(side);
  const punched = htmlEl('span', 'sw-punched');
  punched.dataset.punched = '';
  root.append(punched, strip, main);

  const controls = htmlEl('div', 'sw-controls');
  const dispatchButton = htmlEl('button', 'sw-btn sw-btn-primary', 'Dispatch');
  dispatchButton.type = 'button';
  dispatchButton.dataset.action = 'dispatch';
  dispatchButton.setAttribute('aria-label', 'Dispatch');
  const pauseButton = htmlEl('button', 'sw-btn', 'Pause');
  pauseButton.type = 'button';
  pauseButton.dataset.action = 'pause';
  controls.append(dispatchButton, pauseButton);
  const flipButtons = new Map();
  for (const [action, block] of [
    ['A', 1],
    ['B', 2],
    ['C', 3],
  ]) {
    const button = htmlEl('button', 'sw-btn', `Flip ${action}`);
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.block = String(block);
    // The board stays out of the accessibility tree, so the button name
    // carries the point position its painted glyph shows.
    button.setAttribute('aria-label', `Flip ${action}, point LOOP`);
    flipButtons.set(action, button);
    controls.append(button);
  }
  root.append(controls);

  const engineEls = new Map();
  let ticketMode;
  let ticketOffset;
  let compact = false;

  function applyLayout() {
    const width = host.clientWidth || 0;
    compact = width < COMPACT_WIDTH;
    root.dataset.compact = String(compact);
    ticketList.dataset.layout = compact ? 'row' : 'column';
    // The real host owns the 3:2 aspect ratio and clips its children.
    // Give it room for two action rows on narrow screens.
    host.style.minHeight = compact ? (COMPACT_HEIGHT + 2) + 'px' : hostMinHeight;
    container.style.height = (compact ? COMPACT_HEIGHT : Math.floor(width * 2 / 3)) + 'px';
  }

  function prefersReducedMotion() {
    if (typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function hintText(state, sheet) {
    // Warn first about a train facing an open wrong siding, then
    // about the train approaching A (or the next ticket in an empty yard).
    for (let i = 1; i <= 3; i++) {
      if (state.blocks[i] === null) continue;
      const train = sheet.tickets[state.blocks[i] - 1];
      if (train.dest !== i && (state.outMask & (1 << (i - 1)))) {
        return `Leave ${BLOCK_NAMES[i]} on LOOP for ${BLOCK_NAMES[train.dest]}`;
      }
    }
    const lead = leadBlock(state);
    const gate = state.blocks[0];
    const next = lead === null ? sheet.tickets[state.launched] : gate && sheet.tickets[gate - 1];
    if (state.blocks[1] === null && next && next.dest !== 1 && (state.outMask & 1)) {
      return `Leave A on LOOP for ${BLOCK_NAMES[next.dest]}`;
    }
    if (lead === null) {
      if (!next) return '';
      if (state.pending) return `Ticket ${next.id} armed for ${BLOCK_NAMES[next.dest]}`;
      return next.release > state.tick + 1
        ? `Next release · tick ${next.release}`
        : `Dispatch ticket ${next.id} for ${BLOCK_NAMES[next.dest]}`;
    }
    const ticket = sheet.tickets[lead.id - 1];
    if (ticket.dest === lead.index && !(state.outMask & (1 << (lead.index - 1)))) {
      return `Flip ${BLOCK_NAMES[lead.index]} to OUT for ticket ${lead.id}`;
    }
    const hops = (ticket.dest - lead.index + 4) % 4;
    const names = [BLOCK_NAMES[lead.index]];
    let blocked = false;
    for (let step = 1; step <= hops; step += 1) {
      const index = (lead.index + step) % 4;
      names.push(BLOCK_NAMES[index]);
      if (state.blocks[index] !== null) {
        blocked = true;
      }
    }
    const exitTick = state.tick + hops + 1;
    const route = `${names.join('→')}→exit`;
    if (blocked) {
      return `${route} · ≥ tick ${exitTick}`;
    }
    const late = exitTick > ticket.due ? ` · ${exitTick - ticket.due} late` : '';
    return `${route} · earliest tick ${exitTick}${late}`;
  }

  function syncEngines(state, sheet, reduced) {
    const live = new Map();
    state.blocks.forEach((id, index) => {
      if (id !== null) {
        live.set(id, index);
      }
    });
    for (const [id, marker] of engineEls) {
      if (!live.has(id)) {
        marker.remove();
        engineEls.delete(id);
      }
    }
    const transition = reduced ? 'none' : `transform ${SLIDE_MS}ms ease`;
    for (const [id, index] of live) {
      let marker = engineEls.get(id);
      if (marker === undefined) {
        marker = engineMarker(id, sheet.tickets[id - 1].dest);
        engineGroup.append(marker);
        engineEls.set(id, marker);
      }
      const pos = POSITION[index];
      marker.setAttribute(
        'style',
        `transform: translate(${pos.x}px, ${pos.y}px); transition: ${transition};`,
      );
    }
  }

  /**
   * @param {object} state
   * @param {string} phase
   * @param {number} remainingMs
   * @param {boolean} soundOn
   * @param {{ stats: object, best: number|null }|null} [report] - the
   *   finished run's snapshot; only the results phase paints it.
   */
  function render(state, phase, remainingMs, soundOn, report) {
    const sheet = schedule(state.mode);
    const reduced = prefersReducedMotion();
    root.dataset.phase = String(phase);

    statValues.tick.textContent = `${state.tick}/${sheet.limit}`;
    statValues.score.textContent = String(state.score);
    statValues.streak.textContent = String(state.streak);
    lampRows.error.forEach((lamp, i) => {
      lamp.dataset.lit = String(state.wrong > i);
    });
    lampRows.jam.forEach((lamp, i) => {
      lamp.dataset.lit = String(state.jam > i);
    });
    lampRows.sound[0].dataset.lit = String(Boolean(soundOn));

    if (ticketMode !== state.mode || ticketOffset !== state.launched) {
      ticketMode = state.mode;
      ticketOffset = state.launched;
      ticketList.replaceChildren(...sheet.tickets.slice(ticketOffset, ticketOffset + 3).map(ticketCard));
    }

    const lead = leadBlock(state);
    sockets.forEach((socket, i) => {
      const id = state.blocks[i];
      if (id === null) {
        socket.removeAttribute('data-id');
      } else {
        socket.setAttribute('data-id', String(id));
      }
      const exiting = i > 0 && (state.outMask & (1 << (i - 1))) !== 0;
      const blocked = id !== null && !exiting && state.blocks[(i + 1) % 4] !== null;
      socket.setAttribute('data-blocked', String(blocked));
      socket.setAttribute('data-active', String(lead !== null && lead.index === i));
      if (pointLabels[i] !== undefined) {
        const position = (state.outMask & (1 << (i - 1))) !== 0 ? 'OUT' : 'LOOP';
        pointLabels[i].textContent = position;
        const flip = flipButtons.get(BLOCK_NAMES[i]);
        if (flip !== undefined) {
          const label = `Flip ${BLOCK_NAMES[i]}, point ${position}`;
          if (flip.getAttribute('aria-label') !== label) {
            flip.setAttribute('aria-label', label);
          }
        }
      }
    });

    const selected = new Set();
    if (lead !== null) {
      const dest = sheet.tickets[lead.id - 1].dest;
      const hops = (dest - lead.index + 4) % 4;
      for (let step = 1; step <= hops; step += 1) {
        selected.add(((lead.index + step) % 4 + 3) % 4);
      }
    }
    routes.forEach((route, i) => {
      route.setAttribute('data-selected', String(selected.has(i)));
    });

    syncEngines(state, sheet, reduced);
    const results = phase === 'results';
    hint.hidden = results;
    ticketList.hidden = results;
    hint.textContent = results ? '' : hintText(state, sheet);
    if (dispatchButton.getAttribute('aria-pressed') !== String(state.pending)) {
      dispatchButton.setAttribute('aria-pressed', String(state.pending));
      dispatchButton.textContent = state.pending ? 'Dispatch · armed' : 'Dispatch';
    }
    punched.hidden = state.delivered === 0;
    punched.textContent = `${state.delivered} delivered`;

    // The band only ever paints a snapshot it was handed: a run without
    // one leaves it out of the layout entirely.
    const painted = phase === 'results' && report !== null && report !== undefined;
    resultsBand.hidden = !painted;
    root.dataset.outcome = painted ? String(report.stats.outcome) : '';
    if (painted) {
      const stats = report.stats;
      outcomeTitle.textContent = outcomeHeadline(stats);
      resultValues.score.textContent = String(stats.score);
      resultValues.delivered.textContent = String(stats.delivered);
      resultValues.late.textContent = String(stats.late);
      resultValues.wrong.textContent = String(stats.wrong);
      resultValues.unfinished.textContent = String(stats.unfinished);
      resultValues.best.textContent = report.best === null ? '—' : String(report.best);
    }

    if (results) {
      // A finished run stops the dial: no sweep and no suffix, so the
      // interval a stale frame last carried can never outlive the run.
      dropSweep();
      seconds.textContent = '0.0s';
      suffix.textContent = '';
    } else if (reduced) {
      dropSweep();
      seconds.textContent = `${(remainingMs / 1000).toFixed(1)}s`;
      suffix.textContent = ' remaining';
    } else {
      seconds.textContent = '';
      suffix.textContent = '';
      const sweep = ensureSweep();
      const elapsed = Math.min(1, Math.max(0, 1 - remainingMs / sheet.ms));
      sweep.setAttribute('transform', `rotate(${elapsed * 360} ${CENTER.x} ${CENTER.y})`);
    }
  }

  applyLayout();
  container.append(root);

  let disposed = false;
  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    root.remove();
    host.style.minHeight = hostMinHeight;
    container.style.height = mountHeight;
  }

  return {
    root,
    render,
    resize: applyLayout,
    dispose,
  };
}