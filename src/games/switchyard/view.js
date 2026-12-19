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
const COMPACT_HOST_HEIGHT = '640px';
const SLIDE_MS = 180;

// The painted half of the spoken outcome line: the same four endings the
// announcer reads, set in the panel's own type.
const OUTCOME_HEADLINE = Object.freeze({
  misroutes: 'Two tickets left at the wrong station.',
  deadlock: 'The yard jammed solid.',
  clear: 'Every ticket reached its station before dawn.',
  timeout: 'Dawn arrived with tickets still running.',
});

// Board geometry inside the 640x480 viewBox: Gate left, A top, B right,
// C bottom around the central clock.
const CENTER = { x: 320, y: 240 };
const RING = 46;
const POSITION = [
  { x: 110, y: 240 },
  { x: 320, y: 90 },
  { x: 530, y: 240 },
  { x: 320, y: 390 },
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
  gap: 10px;
  box-sizing: border-box;
  padding: 12px;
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
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  padding: 8px 10px;
  border: 1px solid var(--sw-rail);
  border-radius: 8px;
}
.sw-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 64px;
}
.sw-stat-label {
  font-size: 11px;
  letter-spacing: 0.08em;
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
  gap: 6px;
}
.sw-lamp {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1px solid var(--sw-rail);
  background: transparent;
}
.sw-lamp[data-lamp="error"][data-lit="true"] {
  background: var(--sw-danger);
  border-color: var(--sw-danger);
}
.sw-lamp[data-lamp="jam"][data-lit="true"] {
  background: var(--sw-path);
  border-color: var(--sw-path);
}
.sw-lamp[data-lamp="sound"][data-lit="true"] {
  background: var(--sw-delivered);
  border-color: var(--sw-delivered);
}
.sw-main {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  gap: 12px;
}
.sw-root[data-compact="true"] .sw-main {
  flex-direction: column;
}
.sw-board {
  display: block;
  flex: 1 1 auto;
  width: 100%;
  height: auto;
  min-width: 0;
}
.sw-side {
  display: flex;
  flex: 0 0 200px;
  flex-direction: column;
  gap: 8px;
}
.sw-root[data-compact="true"] .sw-side {
  flex: 1 1 auto;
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
  flex-direction: row;
  flex-wrap: wrap;
}
.sw-ticket {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 6px 8px;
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
  min-height: 2.6em;
  padding: 6px 8px;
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
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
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
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--sw-rail);
}
.sw-result-value {
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--sw-label);
}
.sw-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.sw-btn {
  min-height: 44px;
  min-width: 44px;
  padding: 8px 14px;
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
.sw-route {
  fill: none;
  stroke: var(--sw-rail);
  stroke-width: 4;
  stroke-dasharray: 2 10;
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
  stroke: var(--sw-rail);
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
  fill: var(--sw-rail);
  font-size: 11px;
  letter-spacing: 0.08em;
}
.sw-engine-shape {
  fill: var(--sw-label);
  stroke: var(--sw-ink);
  stroke-width: 2;
}
.sw-engine-id {
  fill: var(--sw-label);
  font-size: 13px;
  font-weight: 700;
}
.sw-clock-face {
  fill: none;
  stroke: var(--sw-rail);
  stroke-width: 2;
}
.sw-clock-hand {
  stroke: var(--sw-path);
  stroke-width: 4;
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
function shapeGlyph(dest) {
  const glyph = svgEl('svg', { class: 'sw-shape', viewBox: '0 0 20 20', 'aria-hidden': 'true' });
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
  if (dest === 1) {
    marker.append(svgEl('circle', { class: 'sw-engine-shape', r: 10 }));
  } else if (dest === 2) {
    marker.append(svgEl('path', { class: 'sw-engine-shape', d: 'M 0 -11 L 10 7 L -10 7 Z' }));
  } else {
    marker.append(svgEl('rect', { class: 'sw-engine-shape', x: -9, y: -9, width: 18, height: 18 }));
  }
  marker.append(svgEl('text', { class: 'sw-engine-id', y: 26, 'text-anchor': 'middle' }, String(id)));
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
 * @returns {{
 *   root: HTMLElement,
 *   render: (state: object, phase: string, remainingMs: number, soundOn: boolean, report?: object|null) => void,
 *   resize: () => void,
 *   dispose: () => void,
 * }}
 */
export function createPanel(container) {
  const hostMinHeight = container.style.minHeight;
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
    viewBox: '0 0 640 480',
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
    const dirIn = unit(POSITION[(i + 3) % 4], pos);
    const nose = { x: pos.x - dirIn.x * RING, y: pos.y - dirIn.y * RING };
    const perp = { x: -dirIn.y, y: dirIn.x };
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
      svgEl('text', { class: 'sw-block-label', x: pos.x, y: pos.y - 18, 'text-anchor': 'middle' }, BLOCK_NAMES[i]),
    );
    if (POINT_NAMES[i]) {
      const point = svgEl(
        'text',
        { class: 'sw-point-label', x: pos.x, y: pos.y + 28, 'text-anchor': 'middle' },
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
  clockGroup.append(svgEl('circle', { class: 'sw-clock-face', cx: CENTER.x, cy: CENTER.y, r: 58 }));
  const readout = svgEl('text', {
    class: 'sw-clock-readout',
    x: CENTER.x,
    y: CENTER.y + 5,
    'text-anchor': 'middle',
  });
  readout.setAttribute('data-clock', 'readout');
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
        y2: CENTER.y - 44,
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
  root.append(strip, main);

  const controls = htmlEl('div', 'sw-controls');
  const dispatchButton = htmlEl('button', 'sw-btn sw-btn-primary', 'Dispatch');
  dispatchButton.type = 'button';
  dispatchButton.dataset.action = 'dispatch';
  const pauseButton = htmlEl('button', 'sw-btn', 'Pause');
  pauseButton.type = 'button';
  pauseButton.dataset.action = 'pause';
  controls.append(dispatchButton, pauseButton);
  for (const [action, block] of [
    ['A', 1],
    ['B', 2],
    ['C', 3],
  ]) {
    const button = htmlEl('button', 'sw-btn', `Flip ${action}`);
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.block = String(block);
    controls.append(button);
  }
  root.append(controls);

  const engineEls = new Map();
  let compact = false;

  function applyLayout() {
    const width = container.clientWidth || 0;
    compact = width < COMPACT_WIDTH;
    root.dataset.compact = String(compact);
    ticketList.dataset.layout = compact ? 'row' : 'column';
    container.style.minHeight = compact ? COMPACT_HOST_HEIGHT : hostMinHeight;
  }

  function prefersReducedMotion() {
    if (typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // The hint line: the open-A script first, then the lead train's traced
  // return lap with its earliest exit projection.
  function hintText(state, sheet) {
    if (state.delivered >= 1 && (state.outMask & 1) !== 0) {
      return 'Leave A on LOOP for C';
    }
    const lead = leadBlock(state);
    if (lead === null) {
      return '';
    }
    const ticket = sheet.tickets[lead.id - 1];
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

    ticketList.textContent = '';
    const upcoming = sheet.tickets.filter((ticket) => ticket.id > state.launched).slice(0, 3);
    for (const ticket of upcoming) {
      ticketList.append(ticketCard(ticket));
    }

    const lead = leadBlock(state);
    sockets.forEach((socket, i) => {
      const id = state.blocks[i];
      if (id === null) {
        socket.removeAttribute('data-id');
      } else {
        socket.setAttribute('data-id', String(id));
      }
      socket.setAttribute('data-blocked', String(id !== null));
      socket.setAttribute('data-active', String(lead !== null && lead.index === i));
      if (pointLabels[i] !== undefined) {
        pointLabels[i].textContent = (state.outMask & (1 << (i - 1))) !== 0 ? 'OUT' : 'LOOP';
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
    hint.textContent = hintText(state, sheet);

    // The band only ever paints a snapshot it was handed: a run without
    // one leaves it out of the layout entirely.
    const painted = phase === 'results' && report !== null && report !== undefined;
    resultsBand.hidden = !painted;
    root.dataset.outcome = painted ? String(report.stats.outcome) : '';
    if (painted) {
      const stats = report.stats;
      outcomeTitle.textContent = OUTCOME_HEADLINE[stats.outcome] ?? '';
      resultValues.score.textContent = String(stats.score);
      resultValues.delivered.textContent = String(stats.delivered);
      resultValues.late.textContent = String(stats.late);
      resultValues.wrong.textContent = String(stats.wrong);
      resultValues.unfinished.textContent = String(stats.unfinished);
      resultValues.best.textContent = report.best === null ? '—' : String(report.best);
    }

    if (reduced) {
      dropSweep();
      readout.textContent = `${(remainingMs / 1000).toFixed(1)}s remaining`;
    } else {
      readout.textContent = '';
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
    container.style.minHeight = hostMinHeight;
  }

  return {
    root,
    render,
    resize: applyLayout,
    dispose,
  };
}