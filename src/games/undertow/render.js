/**
 * The presentation layer for Undertow: a pure view model over the rules
 * record, the narrow-chart layout math and one mounted light-DOM view.
 * The view never advances rules and installs no gameplay listeners. The
 * host feeds it the session's frames: render(next, stroke) from the
 * publish hook and draw() from the paint hook, so the 90 ms
 * swim and the 90 ms drift ride the session's own animation frame and
 * freeze with it. Terminal transitions and reduced motion snap.
 */

import { chart, species } from './charts.js';
import { cargo } from './rules.js';
import { forecast, move } from './motion.js';

/** The cartridge palette. */
const ABYSS = '#04050a';
const SHELF = '#102940';
const BONE = '#eef1f8';
const TEAL = '#5eead4';
const AMBER = '#ffb454';
const ROSE = '#ff5c7a';

/** The swim glides for this long, then the drift takes the rest. */
const SWIM_MS = 90;
const DRIFT_MS = 90;

/** Below this container width the pad spans a reserved bottom strip. */
const NARROW_WIDTH = 480;
const NARROW_PAD_PX = 48;

/** Scoped view styling; the pad buttons carry their own scoped strip. */
const VIEW_CSS = `
.undertow-view {
  position:absolute;
  inset:0;
  display:grid;
  grid-template-areas:'chart controls' 'chart pad';
  grid-template-columns:auto minmax(0,1fr);
  grid-template-rows:1fr 48px;
  align-items:center;
  gap:8px 16px;
  padding:10px;
  color:${BONE};
  background:${ABYSS};
  font:600 14px/1.25 system-ui,sans-serif;
  font-variant-numeric:tabular-nums;
}
.undertow-chart {grid-area:chart}
.undertow-controls {
  grid-area:controls;
  display:grid;
  gap:12px;
}
.undertow-title {
  display:flex;
  align-items:center;
  gap:6px;
  color:${TEAL};
  letter-spacing:.12em;
  text-transform:uppercase;
}
.undertow-instruments {
  display:grid;
  grid-template-columns:1fr 1fr;
  align-items:center;
  gap:8px 0;
}
.undertow-view p {margin:0}
.undertow-bank,.undertow-cargo {color:${AMBER}}
.undertow-marker {color:${ROSE}}
.undertow-hatch,.undertow-result,.undertow-pulse,.undertow-marker {
  grid-column:1/-1;
}
.undertow-instruments p:empty {display:none}
.undertow-hatch {
  background:${SHELF};
  color:${TEAL};
  padding:4px;
}
.undertow-hatch.undertow-hatching {
  color:${ROSE};
  background:repeating-linear-gradient(45deg,#ff5c7a33 0 6px,transparent 6px 12px);
}
.undertow-tank {display:flex;gap:2px}
.undertow-tank span {flex:1;height:7px;border:1px solid ${TEAL}}
.undertow-tank .undertow-filled {background:${TEAL}}
.undertow-pad {grid-area:pad;height:48px}
.undertow-view.undertow-narrow {
  grid-template-areas:'chart controls' 'pad pad';
  gap:0 7px;
  padding:0 4px;
  font-size:11px;
  line-height:13px;
}
.undertow-narrow .undertow-controls {
  grid-template-columns:1fr auto;
  align-items:center;
  gap:4px 0;
}
.undertow-narrow .undertow-title {font-size:10px;letter-spacing:0;gap:2px}
.undertow-narrow .undertow-control {padding:0 3px}
.undertow-narrow .undertow-actions {grid-area:1/2}
.undertow-narrow .undertow-instruments {grid-area:2/1/3/3}
.undertow-narrow .undertow-title:has(~ .undertow-actions .undertow-replay:not([hidden])) {display:none}
.undertow-tiny .undertow-title {font-size:9px}
.undertow-tiny .undertow-controls {font-size:10px;line-height:11px;gap:1px}
.undertow-narrow .undertow-instruments {gap:1px 0}
.undertow-tiny .undertow-instruments {row-gap:0}
.undertow-narrow .undertow-hatch {padding:1px 3px}
.undertow-narrow .undertow-marker {display:none}
.undertow-narrow .undertow-actions {gap:4px}
.undertow-live {
  position:absolute;
  width:1px;
  height:1px;
  overflow:hidden;
  clip:rect(0 0 0 0);
  white-space:nowrap;
}
`;

let styleEl = null;
let styleRefs = 0;

/**
 * @typedef {object} Layout
 * @property {number} side the chart square's CSS side in px, a multiple of nine
 * @property {number} cell one cell's side in px
 * @property {number} dpr the device pixel ratio, capped at 2
 * @property {number} width the backing store width in px
 * @property {number} height the backing store height in px
 */

/**
 * Fits the square chart for a container: the square sits left with the
 * controls right, and below 480 px the bottom 48 px are reserved for the
 * four pad targets. The narrow side is 9*floor(min(h-48, w*0.52)/9).
 * Zero or negative measurements are ignored.
 * @param {number} w container width in CSS px
 * @param {number} h container height in CSS px
 * @param {number} dpr device pixel ratio, capped at 2
 * @returns {Layout | null} null for a zero measurement
 */
export function layout(w, h, dpr) {
  if (!(w > 0) || !(h > 0)) return null;
  const reserved = w < NARROW_WIDTH ? NARROW_PAD_PX : 0;
  const available = reserved ? Math.min(h - reserved, w * .52) : Math.min(h - 20, w * .58, w - 240);
  const side = 9 * Math.floor(available / 9);
  const ratio = Math.min(dpr > 0 ? dpr : 1, 2);
  return { side, cell: side / 9, dpr: ratio, width: side * ratio, height: side * ratio };
}

/**
 * @typedef {object} Receipt
 * @property {number} base summed base points of the held chambers
 * @property {number} pairs the pair bonus
 * @property {number} oxygen twice the remaining air when any chamber is held
 * @property {number} award the full landing award
 * @property {number} bank the bank after the landing
 */

/**
 * @typedef {object} ViewModel
 * @property {string} phase the record's phase
 * @property {number} dive
 * @property {number} air
 * @property {number} bank
 * @property {number} n chambers held
 * @property {number} cargo the cargo subtotal including the pair bonus
 * @property {number} base
 * @property {number} pairs
 * @property {number} remaining animals left on the chart
 * @property {boolean} drain whether the next catch pressurizes for -3 AIR
 * @property {number} minUp the vertical minimum home, the depth y
 * @property {import('./motion.js').Forecast | null} forecast the next pulse, when wet
 * @property {boolean} warning whether wet air has reached y+4
 * @property {boolean} forfeit whether the lost expedition's cargo is forfeited
 * @property {Receipt | null} receipt the itemized landing, when settled
 */

/**
 * Reads a rules record into everything the view paints. Pure: no rules
 * advance, no DOM, no clock.
 * @param {import('./rules.js').State} state
 * @returns {ViewModel}
 */
export function viewModel(state) {
  const hold = cargo(state.dive, state.taken);
  const wet = state.phase === 'wet';
  const settled = state.phase === 'receipt' || state.phase === 'complete';
  return {
    phase: state.phase,
    dive: state.dive,
    air: state.air,
    bank: state.bank,
    n: hold.n,
    cargo: hold.subtotal,
    base: hold.base,
    pairs: hold.pairs,
    remaining: chart(state.dive)[3].length - hold.n,
    drain: hold.n >= 2,
    minUp: state.y,
    forecast: wet ? forecast(state.dive, state.tick) : null,
    warning: wet && state.air <= state.y + 4,
    forfeit: state.phase === 'lost',
    receipt: settled
      ? {
          base: hold.base,
          pairs: hold.pairs,
          oxygen: hold.n ? 2 * state.air : 0,
          award: state.lastAward,
          bank: state.bank,
        }
      : null,
  };
}

/**
 * Maps a drift sign to its arrow glyph.
 * @param {number} dir
 * @returns {string}
 */
function arrow(dir) {
  return dir < 0 ? '←' : '→';
}

/**
 * @typedef {object} View
 * @property {HTMLElement} pad the four-target touch strip
 * @property {HTMLElement} controls the instrument column
 * @property {(state: import('./rules.js').State, stroke?: string, paused?: boolean) => void} render
 * @property {() => void} draw
 * @property {(w: number, h: number, dpr: number) => void} resize
 * @property {() => void} dispose
 */

/**
 * Mounts one scoped light-DOM view inside the container: the square
 * chart canvas left, the instrument column right, the pad strip below
 * and a polite live region for catch and result announcements. No
 * gameplay listeners are installed; the host binds input and feeds the
 * session's frames into render().
 * @param {HTMLElement} container
 * @returns {View}
 */
export function mountView(container) {
  const root = document.createElement('div');
  root.className = 'undertow-view';

  const canvas = document.createElement('canvas');
  canvas.className = 'undertow-chart';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Undertow chart');

  const controls = document.createElement('div');
  controls.className = 'undertow-controls';
  const instruments = document.createElement('div');
  instruments.className = 'undertow-instruments';

  const read = (className) => {
    const p = document.createElement('p');
    p.className = className;
    instruments.append(p);
    return p;
  };
  const diveEl = read('undertow-dive');
  const bankEl = read('undertow-bank');
  const cargoEl = read('undertow-cargo');
  const remainingEl = read('undertow-remaining');
  const markerEl = read('undertow-marker');
  const airEl = read('undertow-air');
  const tankEl = document.createElement('div');
  tankEl.className = 'undertow-tank';
  const segments = [];
  for (let i = 0; i < 8; i += 1) {
    const seg = document.createElement('span');
    tankEl.append(seg);
    segments.push(seg);
  }
  const pulseEl = read('undertow-pulse');
  const hatchEl = document.createElement('div');
  hatchEl.className = 'undertow-hatch';
  const resultEl = read('undertow-result');
  instruments.append(diveEl, bankEl, cargoEl, remainingEl, markerEl, airEl, tankEl, pulseEl, hatchEl, resultEl);

  const pad = document.createElement('div');
  pad.className = 'undertow-pad';

  const live = document.createElement('div');
  live.className = 'undertow-live';
  live.setAttribute('aria-live', 'polite');

  root.append(canvas, controls, pad, live);
  const title = document.createElement('div');
  title.className = 'undertow-title';
  title.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M1 4h7m8 0h7M4 17C-1 23 17 24 21 16"/>
    <path stroke="${BONE}" d="M6 14v-3a6 6 0 0 1 12 0v3Z"/>
    <path fill="${AMBER}" stroke="none" d="m12 14 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"/>
  </svg><span></span>`;
  controls.append(title, instruments);
  container.append(root);

  styleRefs += 1;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.textContent = VIEW_CSS;
    document.head.append(styleEl);
  }

  /** @type {Layout | null} */
  let current = null;
  /** @type {import('./rules.js').State | null} */
  let lastState = null;
  /** Taken bits already announced, re-based whenever the mask resets. */
  let announced = 0;
  /** The previous phase, so outcomes announce once on their transition. */
  let lastPhase = null;
  /** @type {{from: {x: number, y: number}, swim: {x: number, y: number}, to: {x: number, y: number}, pushed: boolean, start: number} | null} */
  let anim = null;
  let disposed = false;

  const reducedMotion = () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const announce = (text) => {
    const entry = document.createElement('p');
    entry.textContent = text;
    live.replaceChildren(entry);
  };

  /**
   * Names the freshly held chambers in bit order.
   * @param {import('./rules.js').State} state
   * @param {number} mask
   * @returns {string}
   */
  const caughtText = (state, mask) => {
    const cells = chart(state.dive)[3];
    const names = [];
    for (let i = 0; i < cells.length; i += 1) if (mask & (1 << i)) names.push(cells[i]);
    return `Caught ${names.join(', ')}`;
  };

  /**
   * The result panel's line: the itemized receipt, the forfeit label or
   * nothing while the dive runs.
   * @param {import('./rules.js').State} state
   * @param {ViewModel} vm
   * @returns {string}
   */
  const outcomeText = (state, vm) => {
    if (state.phase === 'lost') return 'Cargo forfeited';
    if (!vm.receipt) return '';
    const r = vm.receipt;
    return `Base ${r.base} · Pairs ${r.pairs} · Oxygen ${r.oxygen} · Bank ${r.bank}`;
  };

  /**
   * Draws one species silhouette centered on the cell.
   * @param {CanvasRenderingContext2D} ctx
   * @param {string} kind one of pearl, fan, eel or crown
   * @param {number} cx
   * @param {number} cy
   * @param {number} cell
   */
  const silhouette = (ctx, kind, cx, cy, cell) => {
    const r = cell * 0.28;
    ctx.beginPath();
    if (kind === 'pearl') {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    if (kind === 'fan') {
      ctx.moveTo(cx - r, cy + r * 0.8);
      ctx.arc(cx, cy + r * 0.8, r * 1.2, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = ABYSS;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy + r * 0.8);
      ctx.lineTo(cx - r * 0.7, cy - r * 0.5);
      ctx.moveTo(cx, cy + r * 0.8);
      ctx.lineTo(cx + r * 0.7, cy - r * 0.5);
      ctx.stroke();
      return;
    }
    if (kind === 'eel') {
      ctx.moveTo(cx - r, cy - r * 0.5);
      ctx.lineTo(cx - r * 0.3, cy + r * 0.5);
      ctx.lineTo(cx + r * 0.3, cy - r * 0.5);
      ctx.lineTo(cx + r, cy + r * 0.5);
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      return;
    }
    ctx.moveTo(cx - r, cy + r * 0.6);
    ctx.lineTo(cx - r, cy - r * 0.2);
    ctx.lineTo(cx - r * 0.5, cy + r * 0.2);
    ctx.lineTo(cx, cy - r * 0.7);
    ctx.lineTo(cx + r * 0.5, cy + r * 0.2);
    ctx.lineTo(cx + r, cy - r * 0.2);
    ctx.lineTo(cx + r, cy + r * 0.6);
    ctx.closePath();
    ctx.fill();
  };

  /**
   * One dashed streamline with an arrowhead for the next pulse's sign.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} cell
   * @param {number} side
   * @param {number} y the band's center line
   * @param {number} dir the drift sign to point at
   */
  const drawStream = (ctx, cell, side, y, dir) => {
    ctx.strokeStyle = TEAL;
    ctx.globalAlpha = 0.8;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(cell, y);
    ctx.lineTo(side - cell, y);
    ctx.stroke();
    ctx.setLineDash([]);
    const tip = dir >= 0 ? side - cell : cell;
    const back = dir >= 0 ? tip - 9 : tip + 9;
    ctx.fillStyle = TEAL;
    ctx.beginPath();
    ctx.moveTo(tip, y);
    ctx.lineTo(back, y - 5);
    ctx.lineTo(back, y + 5);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  };

  /**
   * The diver's cell position at this instant: snapped without a glide,
   * 90 ms of swim then 90 ms of drift once one is in flight.
   * @param {number} now
   * @returns {{x: number, y: number}}
   */
  const animPosition = (now) => {
    if (!anim) return { x: lastState.x, y: lastState.y };
    const elapsed = now - anim.start;
    if (elapsed >= SWIM_MS + DRIFT_MS) {
      const target = anim.to;
      anim = null;
      return target;
    }
    const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    if (elapsed < SWIM_MS) return lerp(anim.from, anim.swim, elapsed / SWIM_MS);
    if (!anim.pushed) return anim.swim;
    return lerp(anim.swim, anim.to, (elapsed - SWIM_MS) / DRIFT_MS);
  };

  /**
   * Paints the chart at the current animated position. Never advances
   * rules; reads only the last rendered record.
   */
  const draw = () => {
    if (disposed || current === null || lastState === null) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { side, cell, dpr } = current;
    const vm = viewModel(lastState);
    const now = performance.now();
    const reduced = reducedMotion();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Abyss water with the layered blue shelves under the slack row.
    ctx.fillStyle = ABYSS;
    ctx.fillRect(0, 0, side, side);
    for (let y = 1; y <= 8; y += 1) {
      ctx.globalAlpha = 0.5 + 0.06 * y;
      ctx.fillStyle = SHELF;
      ctx.fillRect(0, y * cell, side, cell);
    }
    ctx.globalAlpha = 1;

    // Ice ends at the only open column.
    ctx.fillStyle = SHELF;
    ctx.fillRect(0, cell * .7, side, cell * .3);
    ctx.fillStyle = TEAL;
    ctx.fillRect(4 * cell, cell * .7, cell, cell * .3);
    ctx.globalAlpha = .4;
    ctx.lineWidth = 1;
    ctx.strokeStyle = BONE;
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    ctx.moveTo(side / 2, cell);
    ctx.lineTo(side / 2, side);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Preview the first shove on deck. Keep its ticks beside the arrow.
    const flow = vm.forecast || (vm.phase === 'deck' && forecast(1, 0));
    if (flow) {
      drawStream(ctx, cell, side, 2.8 * cell, flow.upper);
      drawStream(ctx, cell, side, 5.8 * cell, flow.deep);
      ctx.strokeStyle = TEAL;
      ctx.lineWidth = 1;
      for (let i = 0; i < flow.inTicks; i++) {
        const x = (flow.upper > 0 ? 8.25 : .75) * cell;
        ctx.strokeRect(x, (2.48 + i * .24) * cell, cell * .14, cell * .14);
      }
    }

    // The seven chambers: masked vacancies or blinking silhouettes.
    const cells = chart(lastState.dive)[3];
    for (let i = 0; i < cells.length; i += 1) {
      const cx = (Number(cells[i][0]) + 0.5) * cell;
      const cy = (Number(cells[i][1]) + 0.5) * cell;
      if (lastState.taken & (1 << i)) {
        ctx.globalAlpha = 0.25;
        ctx.strokeStyle = BONE;
        ctx.lineWidth = 1;
        ctx.strokeRect(cx - cell * 0.3, cy - cell * 0.3, cell * 0.6, cell * 0.6);
        ctx.globalAlpha = 1;
        continue;
      }
      const kind = species(Number(cells[i][1]))[0];
      ctx.globalAlpha = reduced ? 0.9 : 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(now / 260 + i * 1.7));
      ctx.fillStyle = AMBER;
      silhouette(ctx, kind, cx, cy, cell);
      ctx.globalAlpha = 1;
      if (vm.drain && vm.phase === 'wet') {
        ctx.fillStyle = ROSE;
        ctx.font = 'bold ' + Math.max(8, cell * .25) + 'px system-ui';
        ctx.textAlign = 'center';
        // Place the cost below animals immediately under a current arrow.
        const labelY = cy + cell * ('36'.includes(cells[i][1]) ? .73 : -.34);
        ctx.fillText('−3 AIR', Math.max(14, Math.min(side - 14, cx)), labelY);
      }
    }

    if (reduced) anim = null;
    const pos = animPosition(now);
    const px = (pos.x + 0.5) * cell;
    const py = (pos.y + 0.5) * cell;

    // Trails, bubbles and the glide path ride along only with motion.
    if (!reduced) {
      if (anim !== null) {
        ctx.globalAlpha = 0.3;
        ctx.strokeStyle = TEAL;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo((anim.from.x + 0.5) * cell, (anim.from.y + 0.5) * cell);
        ctx.lineTo((anim.swim.x + 0.5) * cell, (anim.swim.y + 0.5) * cell);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = TEAL;
      for (let b = 0; b < 3; b += 1) {
        const rise = (now / 900 + b * 0.33) % 1;
        ctx.beginPath();
        ctx.arc(px + (b - 1) * cell * 0.18, py - rise * cell * 1.2, cell * 0.06, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // The white bell helmet and its lamp.
    const hr = cell * 0.32;
    ctx.fillStyle = BONE;
    ctx.beginPath();
    ctx.arc(px, py - hr * 0.15, hr, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(px - hr, py - hr * 0.15, hr * 2, hr * 0.7);
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.arc(px + hr * 0.9, py, hr * 0.28, 0, Math.PI * 2);
    ctx.fill();
    // Carry the specimens in a glass tube. On return, light the drawer in the ice.
    if (vm.n) {
      const drawer = !!vm.receipt;
      const unit = drawer ? cell * .7 : cell * .24;
      const x = drawer ? cell * .22 : px + (pos.x > 7.8 ? -.59 : .36) * cell;
      const y = drawer ? cell * .1 : py - cell * .4;
      const w = drawer ? unit * Math.min(vm.n, 5) : unit;
      const h = cell * .8;
      ctx.fillStyle = SHELF;
      ctx.fillRect(x, y, w, h);
      ctx.lineWidth = 1;
      ctx.strokeStyle = drawer ? AMBER : TEAL;
      ctx.strokeRect(x, y, w, h);
      let slot = 0;
      cells.forEach((loc, i) => {
        if (!(lastState.taken & (1 << i))) return;
        ctx.fillStyle = AMBER;
        if (drawer) {
          const size = w / vm.n;
          silhouette(ctx, species(+loc[1])[0], x + (slot + .5) * size, y + h / 2, size);
        } else {
          const size = h / Math.max(3, vm.n);
          const center = y + h - (slot + .5) * size;
          if (size >= 9) silhouette(ctx, species(+loc[1])[0], x + w / 2, center, size);
          else ctx.fillRect(x, center - size * .35, w, size * .7);
        }
        slot++;
      });
      if (!drawer && vm.n >= 3) {
        ctx.fillStyle = ROSE;
        ctx.fillRect(x - 1, y, w + 2, 2);
      }
    }
  };

  /**
   * Renders one record. The optional stroke is the session's committed
   * stroke for the tick that produced it: a wet-to-wet stroke glides as
   * 90 ms of swim then 90 ms of drift, while terminal transitions and
   * reduced motion snap. Repeated renders of one record stay quiet.
   * @param {import('./rules.js').State} state
   * @param {string} [stroke]
   * @param {boolean} [paused]
   */
  const render = (state, stroke, paused = false) => {
    if (disposed) return;
    const vm = viewModel(state);

    const glide =
      typeof stroke === 'string' &&
      ['D', 'U', 'L', 'R', '.'].includes(stroke) &&
      lastState !== null &&
      lastState.phase === 'wet' &&
      state.phase === 'wet' &&
      !reducedMotion();
    if (glide) {
      const m = move(lastState.dive, lastState.tick, lastState.x, lastState.y, stroke);
      anim = {
        from: { x: lastState.x, y: lastState.y },
        swim: { x: m.swimX, y: m.swimY },
        to: { x: m.x, y: m.y },
        pushed: m.pushed,
        start: performance.now(),
      };
    } else if (typeof stroke === 'string' || paused || state !== lastState) {
      // Never carry a previous dive's glide through a reset or a freeze.
      anim = null;
    }

    // Announce fresh chambers once, and outcomes on their transition.
    if (state.phase === 'deck') live.replaceChildren();
    if (state.taken === 0) announced = 0;
    const fresh = state.taken & ~announced;
    if (fresh !== 0) {
      announced |= fresh;
      announce(caughtText(state, fresh));
    }
    if (
      lastPhase !== null &&
      lastPhase !== state.phase &&
      (state.phase === 'receipt' || state.phase === 'complete' || state.phase === 'lost')
    ) {
      announce(outcomeText(state, vm));
    }
    lastPhase = state.phase;
    lastState = state;

    title.lastChild.textContent = paused ? 'Paused' : vm.receipt ? 'Landed' : vm.forfeit ? 'Air lost' : 'Undertow';
    diveEl.textContent = `Dive ${state.dive} of 3`;
    bankEl.textContent = `Bank ${state.bank}`;
    cargoEl.textContent = `Cargo ${vm.cargo}`;
    remainingEl.textContent = `${vm.remaining} left`;
    markerEl.textContent = vm.drain && vm.forecast ? '−3 AIR' : '';
    airEl.textContent = `Air ${state.air}`;
    const filled = Math.ceil((8 * state.air) / chart(state.dive)[0]);
    for (let i = 0; i < segments.length; i += 1) {
      segments[i].classList.toggle('undertow-filled', i < filled);
    }
    pulseEl.textContent =
      vm.forecast === null
        ? ''
        : `Pulse ${vm.forecast.inTicks} · upper ${arrow(vm.forecast.upper)} · deep ${arrow(vm.forecast.deep)}`;
    hatchEl.textContent = `MIN UP ${vm.minUp}${vm.warning ? ' · RETURN' : ''}`;
    hatchEl.classList.toggle('undertow-hatching', vm.warning);
    resultEl.textContent = vm.phase === 'deck'
      ? 'Hold ↓ to dive. Bring lights back through the slit.'
      : outcomeText(state, vm);

    draw();
  };

  /**
   * Refits the view for a measured container. Zero measurements are
   * ignored so a collapsed host never destroys the layout.
   * @param {number} w
   * @param {number} h
   * @param {number} dpr
   */
  const resize = (w, h, dpr) => {
    if (disposed) return;
    const lay = layout(w, h, dpr);
    if (lay === null) return;
    current = lay;
    root.classList.toggle('undertow-narrow', w < NARROW_WIDTH);
    root.classList.toggle('undertow-tiny', w < 320);
    canvas.width = lay.width;
    canvas.height = lay.height;
    canvas.style.width = `${lay.side}px`;
    canvas.style.height = `${lay.side}px`;
    draw();
  };

  /** Removes every owned node and the scoped styling. Idempotent. */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    anim = null;
    lastState = null;
    root.remove();
    styleRefs -= 1;
    if (styleRefs <= 0 && styleEl) {
      styleEl.remove();
      styleEl = null;
    }
  };

  return { pad, controls, render, draw, resize, dispose };
}