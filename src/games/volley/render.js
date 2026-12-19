// The volley view: the DOM the match lives in, the letterbox that inverts a
// client point back onto the court, and the painter that turns one frozen
// match into canvas calls. Nothing here reads a clock, advances a rule or
// writes a state: the host feeds a match and a frame of decoration, and gets
// pixels back. The same match painted twice paints the same frame twice.
//
// createView(container) builds the owned DOM and returns the four handles the
// wrapper needs. The root holds a canvas, a row of labelled selects for the
// menu parameters, a row of action buttons, and a polite status line. Every
// control carries its local action identifier in a data attribute — the same
// names the input adapter speaks — so the adapter can bind to them without
// the view knowing anything about play. The canvas is the only play surface,
// so it alone is restricted to touch-action none; the controls keep their
// native gestures. Below 640 CSS pixels the control rows reserve 44 pixel
// targets and the canvas takes whatever is left.
//
// resize() measures the canvas CSS box and backs it at the device pixel ratio
// capped at two, once: the backing store carries the ratio and the frame
// transform carries it again only through that same number, never twice. The
// 600x400 logical frame is fitted into the box by centred margins, so a
// 900x400 box leaves 150 pixels of margin on each side and no vertical
// letterbox at all. toCourt(event) inverts exactly that: centred margins off,
// scale divided out, and the 40 unit court offset taken back. A press landing
// in the gutter is refused; a captured drag that wanders off the court is
// clamped to the playable rails instead of being dropped.
//
// draw(state, frame) paints the felt, the dashed centre seam, both paddles
// with their six unit stripe, the ball, and the top band HUD: tabular scores,
// the target, and one hook per side, outlined while the bank is empty and
// filled with a direction arrow once it is charged. Up to four previous tick
// positions fade behind the ball and a catch holds a glow for a hundred and
// forty milliseconds. During the countdown the seam pulses in the receiver's
// colour; reduced motion drops the dots and the glow and never strokes that
// pulse, leaving instead a steady three unit chevron on the receiver's half.
// A missing context, a zero-sized box or a missing match leave the canvas
// alone.

/** The cartridge palette, frozen. */
export const PALETTE = Object.freeze({
  felt: '#0e1118',
  seam: '#5c6478',
  left: '#ffb454',
  right: '#7fb0ff',
  ball: '#eef1f8',
});

const MONO = "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, monospace";
const FRAME_W = 600;
const FRAME_H = 400;
const COURT_W = 600;
const COURT_H = 320;
const COURT_Y = 40;
const BALL_R = 6;
const PADDLE_W = 12;
const PADDLE_H = 64;
const PADDLE_X = Object.freeze([42, 546]);
const STRIPE = 6;
const TRAIL_SLOTS = 4;
const GLOW_MS = 140;
const PULSE_MS = 1000;
const MAX_SCALE = 2;
const SEAM_DASH = Object.freeze([6, 8]);
const CUE = 'Catch the stripe · Tap a hook · Bend after halfway';
const TAU = Math.PI * 2;

// Every context method the painter needs. A host whose canvas hands back
// nothing, or a partial stand-in, is skipped rather than called into.
const REQUIRED = Object.freeze([
  'setTransform',
  'clearRect',
  'fillRect',
  'beginPath',
  'rect',
  'moveTo',
  'lineTo',
  'arc',
  'fill',
  'stroke',
  'setLineDash',
  'fillText',
]);

const VIEW_CSS = `
.volley-view {
  position:absolute; inset:0; display:grid; padding:5px; gap:4px;
  grid-template:repeat(2,minmax(44px,1fr)) 18px 44px / repeat(6,minmax(44px,1fr));
  --line:rgba(255,255,255,.10); --raised:#161b27; --surface:#0e1118;
  background:#04050a; color:#eef1f8; font:500 12px ${MONO}; font-variant-numeric:tabular-nums;
  container-type:inline-size;
}
.volley-view .volley-row { display:contents }
.volley-view .volley-court {
  grid-area:1/1/3/-1; justify-self:center; width:calc(100% - 96px); height:100%;
  min-width:0; min-height:0; background:var(--surface); border-radius:12px; box-shadow:0 0 0 1px var(--line);
}
.volley-view label,.volley-view button,.volley-view select {
  grid-row:4; position:relative; box-sizing:border-box; min-width:44px; min-height:44px;
  font:inherit; border-radius:10px; touch-action:manipulation;
}
.volley-view button,.volley-view select {
  cursor:pointer; border:1px solid var(--line); background:var(--raised); color:inherit; padding:0;
}
.volley-view label,.volley-view [data-action=sound] {
  color:#9aa3b8; text-align:center; text-transform:uppercase; font-size:10px;
}
.volley-view label { padding-top:5px; isolation:isolate }
.volley-view select {
  position:absolute; inset:0; width:100%; z-index:-1; appearance:none; text-align:center;
  padding-top:14px; font-size:12px; color:#eef1f8; background:var(--surface);
}
.volley-view [data-action=sound] { font-size:12px; color:#eef1f8 }
.volley-view [data-action=sound]::before { content:'Sound'; display:block; color:#9aa3b8; font-size:10px }
.volley-view [data-action^=left-],.volley-view [data-action^=right-] {
  width:44px; height:44px; font-size:24px; color:#ffb454; grid-column:1;
}
.volley-view [data-action^=right-] {
  grid-column:6; justify-self:end; color:#7fb0ff;
}
.volley-view [data-action$="-up"] { grid-row:1; align-self:end }
.volley-view [data-action$="-down"] { grid-row:2; align-self:start }
.volley-view [data-action=serve],.volley-view button:active { background:#ffb454; color:#0e1118 }
.volley-view button[aria-pressed=true] { border-color:#5eead4; color:#5eead4 }
.volley-view :is(button,select):focus-visible { outline:2px solid #5eead4; outline-offset:1px }
/* Use the whole width below the paddles when the canvas text would shrink. */
.volley-view .volley-cue {
  grid-area:1/1/3/-1; align-self:end; margin-bottom:-3px; text-align:center; pointer-events:none;
  font:12px/12px Arial,sans-serif; white-space:nowrap;
}
.volley-view .volley-status { grid-area:3/1/4/-1; margin:0; text-align:center; line-height:18px; color:#ffb454 }
@container (max-width:370px) {
  .volley-view button,.volley-view select { font-size:11px }
}
`;

const MENU = Object.freeze([
  { param: 'mode', label: 'Mode', values: ['solo', 'local'] },
  { param: 'level', label: 'Level', values: ['normal', 'easy', 'hard'] },
  { param: 'target', label: 'Target', values: ['7', '5', '11'] },
]);

const CONTROLS = Object.freeze([
  { action: 'serve', label: 'Serve' },
  { action: 'pause', label: 'Pause' },
  { action: 'sound', label: 'Sound' },
  { action: 'left-up', label: 'Left hook up' },
  { action: 'left-down', label: 'Left hook down' },
  { action: 'right-up', label: 'Right hook up' },
  { action: 'right-down', label: 'Right hook down' },
]);

const MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Whether a context can carry the whole frame. */
function paintable(ctx) {
  return typeof ctx === 'object' && ctx !== null
    && REQUIRED.every((method) => typeof ctx[method] === 'function');
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** The device pixel ratio, capped so a 3x host never backs a frame twice over. */
function deviceScale() {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  return Number.isFinite(ratio) && ratio > 0 ? Math.min(MAX_SCALE, ratio) : 1;
}

/**
 * The letterbox for one canvas box: the 600x400 frame fitted by centred
 * margins, with the backing store sized once at the capped device ratio. A
 * box with no room at all yields scale 0, which the painter reads as nothing
 * to draw.
 * @param {number} width CSS pixels
 * @param {number} height CSS pixels
 * @returns {{ scale: number, marginX: number, marginY: number, width: number,
 *   height: number, backing: number, backingWidth: number, backingHeight: number }}
 */
function fitFor(width, height) {
  const backing = deviceScale();
  const w = Math.max(0, Math.round(Number(width) || 0));
  const h = Math.max(0, Math.round(Number(height) || 0));
  if (w === 0 || h === 0) {
    return Object.freeze({
      scale: 0, marginX: 0, marginY: 0, width: w, height: h,
      backing, backingWidth: 0, backingHeight: 0,
    });
  }
  const scale = Math.min(w / FRAME_W, h / FRAME_H);
  return Object.freeze({
    scale,
    marginX: (w - FRAME_W * scale) / 2,
    marginY: (h - FRAME_H * scale) / 2,
    width: w,
    height: h,
    backing,
    backingWidth: Math.round(w * backing),
    backingHeight: Math.round(h * backing),
  });
}

/** Court coordinates of a logical y, the frame carrying a 40 unit top band. */
function courtY(y) {
  return y + COURT_Y;
}

/**
 * The decoration a frame carries beyond the match itself.
 * @typedef {object} VolleyFrame
 * @property {Array<{ x: number, y: number }>} [trail] previous tick positions, oldest first
 * @property {number|null} [glow] milliseconds since the last catch, null for none
 * @property {number} [now] milliseconds into the frame loop, for the pulse phase
 */

/** Reads one frame of decoration, tolerating a bare call. */
function readFrame(frame) {
  const options = frame && typeof frame === 'object' ? frame : {};
  const trail = Array.isArray(options.trail) ? options.trail.slice(-TRAIL_SLOTS) : [];
  return {
    trail: trail.filter((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y)),
    glow: Number.isFinite(options.glow) ? options.glow : null,
    now: Number.isFinite(options.now) ? options.now : 0,
  };
}

/** The four fading dots left by the previous ticks, oldest and faintest first. */
function paintTrail(ctx, trail) {
  trail.forEach((point, index) => {
    ctx.globalAlpha = 0.18 + (0.27 * index) / Math.max(1, trail.length - 1);
    ctx.fillStyle = PALETTE.ball;
    ctx.beginPath();
    ctx.arc(point.x, courtY(point.y), 2 + index * 0.8, 0, TAU);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
}

/** The catch glow, wide and faint at the moment of contact, gone by 140ms. */
function paintGlow(ctx, ball, glow) {
  if (glow === null || glow < 0 || glow >= GLOW_MS) {
    return;
  }
  ctx.globalAlpha = 0.5 * (1 - glow / GLOW_MS);
  ctx.strokeStyle = PALETTE.ball;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ball.x, courtY(ball.y), BALL_R + 2 + 12 * (glow / GLOW_MS), 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** One paddle and the six unit stripe either side of its centre. */
function paintPaddle(ctx, state, side) {
  const player = state.players[side];
  const x = PADDLE_X[side];
  const y = courtY(player.y);
  ctx.fillStyle = side === 0 ? PALETTE.left : PALETTE.right;
  ctx.shadowColor = side === 0 ? 'rgba(255,180,84,.5)' : 'rgba(127,176,255,.5)';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y - PADDLE_H / 2, PADDLE_W, PADDLE_H, PADDLE_W / 2);
  else ctx.rect(x, y - PADDLE_H / 2, PADDLE_W, PADDLE_H);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = PALETTE.ball;
  ctx.fillRect(x, y - STRIPE, PADDLE_W, STRIPE * 2);
}

/** The dashed centre seam, and the receiver's pulse or its steady chevron. */
function paintSeam(ctx, state, frame, reduced) {
  ctx.setLineDash(SEAM_DASH);
  ctx.strokeStyle = PALETTE.seam;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(FRAME_W / 2, courtY(0));
  ctx.lineTo(FRAME_W / 2, courtY(COURT_H));
  ctx.stroke();
  ctx.setLineDash([]);

  if (state.phase !== 'countdown') {
    return;
  }
  const side = state.receiver === 1 ? 1 : 0;
  const colour = side === 0 ? PALETTE.left : PALETTE.right;
  if (reduced) {
    const x = side === 0 ? 150 : 450;
    const reach = side === 0 ? 16 : -16;
    const y = courtY(COURT_H / 2);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + reach, y - 12);
    ctx.lineTo(x, y);
    ctx.lineTo(x + reach, y + 12);
    ctx.stroke();
    return;
  }
  ctx.globalAlpha = 0.35 + 0.3 * (0.5 + 0.5 * Math.sin((frame.now / PULSE_MS) * TAU));
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(FRAME_W / 2, courtY(0));
  ctx.lineTo(FRAME_W / 2, courtY(COURT_H));
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** One HUD hook: outlined while the bank is empty, filled with an arrow when charged. */
function paintHook(ctx, x, player, side) {
  const colour = side === 0 ? PALETTE.left : PALETTE.right;
  if (!player.charged) {
    ctx.strokeStyle = PALETTE.seam;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(x - 9, 11, 18, 18);
    ctx.stroke();
    return;
  }
  ctx.fillStyle = colour;
  ctx.fillRect(x - 9, 11, 18, 18);
  ctx.strokeStyle = PALETTE.felt;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (player.aim === 0) {
    ctx.moveTo(x - 4, 20);
    ctx.lineTo(x + 4, 20);
  } else {
    ctx.moveTo(x - 5, 20 - player.aim * 3);
    ctx.lineTo(x, 20 + player.aim * 3);
    ctx.lineTo(x + 5, 20 - player.aim * 3);
  }
  ctx.stroke();
}

/** The top band: tabular scores, the target, and both banks. */
function paintHud(ctx, state) {
  ctx.textBaseline = 'middle';
  ctx.font = `500 26px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = PALETTE.ball;
  ctx.fillText(String(state.scores[0]), 264, 20);
  ctx.fillText(String(state.scores[1]), 336, 20);
  ctx.fillStyle = '#9aa3b8';
  ctx.fillText(':', FRAME_W / 2, 20);
  ctx.font = `19px ${MONO}`;
  ctx.fillText(`TO ${state.params.target}`, 428, 20);
  paintHook(ctx, 48, state.players[0], 0);
  paintHook(ctx, FRAME_W - 48, state.players[1], 1);
}

/** Keep teaching the hook until either side actually spends one. */
function paintBand(ctx, state, cue) {
  const opening = state.curves[0] === 0 && state.curves[1] === 0;
  const text = opening ? CUE : `Longest ${state.longest}`;
  if (!cue.hidden) {
    if (cue.textContent !== text) cue.textContent = text;
  } else {
    ctx.font = `18px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#eef1f8';
    ctx.fillText(text, FRAME_W / 2, FRAME_H - 20);
  }
  if (state.phase === 'idle' || (state.phase === 'countdown' && !state.scores[0] && !state.scores[1])) {
    // Opening serve arrives at y=120, independent of the human paddle.
    ctx.fillStyle = PALETTE.left;
    ctx.fillRect(4, courtY(120) - 2, 24, 4);
  }
}

/**
 * Builds the owned view inside a container and returns its handles. The
 * container keeps whatever it already held; dispose removes only this view's
 * own nodes, listeners and media query subscription.
 * @param {HTMLElement} container
 * @returns {{
 *   element: HTMLElement,
 *   canvas: HTMLCanvasElement,
 *   resize: () => { scale: number, marginX: number, marginY: number, width: number,
 *     height: number, backing: number, backingWidth: number, backingHeight: number },
 *   toCourt: (event: Event) => { x: number, y: number } | null,
 *   draw: (state: object, frame?: VolleyFrame) => void,
 *   dispose: () => void,
 * }}
 */
export function createView(container) {
  const root = document.createElement('div');
  root.className = 'volley-view';

  const style = document.createElement('style');
  style.textContent = VIEW_CSS;

  const canvas = document.createElement('canvas');
  canvas.className = 'volley-court';
  const previousTouchAction = canvas.style.touchAction;
  canvas.style.touchAction = 'none';

  const menuRow = document.createElement('div');
  menuRow.className = 'volley-row';
  for (const entry of MENU) {
    const label = document.createElement('label');
    label.appendChild(document.createTextNode(entry.label));
    const select = document.createElement('select');
    select.dataset.param = entry.param;
    for (const value of entry.values) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    select.value = entry.values[0];
    label.appendChild(select);
    menuRow.appendChild(label);
  }

  const actionRow = document.createElement('div');
  actionRow.className = 'volley-row';
  for (const entry of CONTROLS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = entry.action;
    button.setAttribute('aria-label', entry.label);
    button.textContent = entry.action.endsWith('-up') ? '↑'
      : entry.action.endsWith('-down') ? '↓' : entry.label;
    actionRow.appendChild(button);
  }

  const status = document.createElement('p');
  status.className = 'volley-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const cue = document.createElement('span');
  cue.className = 'volley-cue';
  cue.hidden = true;
  root.append(style, canvas, menuRow, actionRow, status, cue);
  container.append(root);

  let fit = fitFor(0, 0);
  let context = null;
  let disposed = false;
  let reduced = false;
  let media = null;

  function onMotion(event) {
    if (disposed) {
      return;
    }
    reduced = event.matches === true;
  }

  if (typeof window.matchMedia === 'function') {
    media = window.matchMedia(MOTION_QUERY);
    reduced = media.matches === true;
    if (media && typeof media.addEventListener === 'function') {
      media.addEventListener('change', onMotion);
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    fit = fitFor(rect.width, rect.height);
    cue.hidden = !fit.scale || 18 * fit.scale >= 12;
    if (fit.width > 0 && fit.height > 0) {
      canvas.width = fit.backingWidth;
      canvas.height = fit.backingHeight;
    }
    return fit;
  }

  /**
   * Maps one client point onto the court. A press outside the court is
   * refused; a captured drag that has already locked a side is clamped to the
   * playable rails rather than dropped.
   * @param {Event} event
   * @returns {{ x: number, y: number } | null}
   */
  function toCourt(event) {
    if (!(fit.scale > 0)) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) - fit.marginX) / fit.scale;
    const y = ((event.clientY - rect.top) - fit.marginY) / fit.scale - COURT_Y;
    if (event.type === 'pointerdown') {
      return x >= 0 && x <= COURT_W && y >= 0 && y <= COURT_H ? { x, y } : null;
    }
    return { x: clamp(x, 0, COURT_W), y: clamp(y, 0, COURT_H) };
  }

  function draw(state, frame) {
    if (disposed || !state || !(fit.scale > 0)) {
      return;
    }
    if (context === null) {
      context = canvas.getContext('2d');
    }
    const ctx = context;
    if (!paintable(ctx)) {
      return;
    }
    const decoration = readFrame(frame);
    const { ball } = state;

    ctx.setTransform(
      fit.backing * fit.scale, 0, 0, fit.backing * fit.scale,
      fit.backing * fit.marginX, fit.backing * fit.marginY,
    );
    // Light can extend past the logical frame into either letterbox margin.
    ctx.clearRect(-fit.marginX / fit.scale, -fit.marginY / fit.scale,
      fit.width / fit.scale, fit.height / fit.scale);
    ctx.fillStyle = PALETTE.felt;
    ctx.fillRect(0, 0, FRAME_W, FRAME_H);

    paintSeam(ctx, state, decoration, reduced);
    paintHud(ctx, state);
    paintBand(ctx, state, cue);
    if (!reduced) {
      paintTrail(ctx, decoration.trail);
      paintGlow(ctx, ball, decoration.glow);
    }
    ctx.fillStyle = PALETTE.ball;
    ctx.beginPath();
    ctx.arc(ball.x, courtY(ball.y), BALL_R, 0, TAU);
    ctx.shadowColor = 'rgba(238,241,248,.6)';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
    paintPaddle(ctx, state, 0);
    paintPaddle(ctx, state, 1);
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    if (media && typeof media.removeEventListener === 'function') {
      media.removeEventListener('change', onMotion);
    }
    media = null;
    context = null;
    canvas.style.touchAction = previousTouchAction;
    root.remove();
  }

  return { element: root, canvas, resize, toCourt, draw, dispose };
}