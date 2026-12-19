// Dusk Drift cockpit: the scoped view, the reserved-field layout and the
// north-up scene painter. The view owns the root, the canvas, the labelled
// ≥48 px controls that match the input contract, and the resize/render/
// dispose boundary; layout() is pure reserved-field maths and drawScene() is
// a pure painter over one model, so tests can drive both with recording
// canvas doubles and the host can drive the view with real frames.
//
// The field is the canvas: 44 CSS px of HUD sit above it and the control
// band below — 64 px, or 120 px once the width drops under 600 — so the
// field keeps whatever height is left and nonpositive sizes are skipped.
// Projection is relative to the player, north-up, at one scale of
// min(width, fieldHeight) / 125 world metres per CSS pixel.

import { COURSES, GATES } from './course.js';
import { newRun, targetPoint } from './rules.js';
import { formatTime, ghostAt, joinsTrail, medal, splitDelta } from './records.js';

/** HUD band reserved above the field, in CSS pixels. */
const HUD_HEIGHT = 44;

/** Control band reserved below the field at width 600 and above. */
const CONTROLS_HEIGHT = 64;

/** Control band reserved below the field below width 600. */
const NARROW_CONTROLS_HEIGHT = 120;

/** Width below which the portrait layout stacks utilities above controls. */
const NARROW_WIDTH = 600;

/** World metres spanned by the shorter field dimension. */
const FIELD_SPAN = 125;

/** Hard cap on the device pixel ratio used for the backing store. */
const MAX_DPR = 2;

/** Palette, straight from the cartridge art direction. */
const SALT = '#342747';
const CRACK = 'rgba(4, 5, 10, 0.35)';
const SUN = 'rgba(255, 180, 84, 0.22)';
const SUN_MIRROR = 'rgba(255, 180, 84, 0.1)';
const SHADOW = '#04050a';
const CAR_SHADOW = 'rgba(4, 5, 10, 0.45)';
const COUPE = '#eef1f8';
const WINDSCREEN = '#04050a';
const STRIPE = '#ff5c7a';
const AMBER = '#ffb454';
const GHOST = '#5eead4';
const WAKE = 'rgba(238, 241, 248, 0.25)';
const PARTICLE = 'rgba(238, 241, 248, 0.45)';
const CHALK = 'rgba(238, 241, 248, 0.75)';
const TEXT = '#eef1f8';

/** Dash patterns: the following gate and the ghost outline. */
const GATE_DASH = [4, 4];
const GHOST_DASH = [6, 6];

/** Ticks a passed gate's poles keep folding before the stamp remains. */
const FOLD_TICKS = 20;

/** Wake and ghost trail caps, in ticks. */
const TRAIL_CAP = 90;

/** Fixed starting seed for the deterministic salt cracks. */
const CRACK_SEED = 20261219;

/**
 * @typedef {object} Layout
 * @property {number} width Whole view width in CSS pixels.
 * @property {number} height Whole view height in CSS pixels.
 * @property {number} dpr Device pixel ratio, capped at 2.
 * @property {number} hudHeight Reserved HUD height.
 * @property {number} controlsHeight Reserved control-band height.
 * @property {number} fieldWidth Field width in CSS pixels.
 * @property {number} fieldHeight Field height in CSS pixels.
 * @property {number} canvasWidth Backing-store width.
 * @property {number} canvasHeight Backing-store height.
 * @property {number} scale CSS pixels per world metre.
 * @property {number} centreX Field-local centre, where the player sits.
 * @property {number} centreY Field-local centre, where the player sits.
 */

/**
 * @typedef {object} SceneModel
 * @property {'idle'|'countdown'|'running'|'paused'|'results'} phase
 * @property {import('./rules.js').Run} run The run being displayed.
 * @property {import('./records.js').Record|null} best The best record to race.
 * @property {boolean} sessionOnly True when the best is not persisted.
 * @property {{ course: string, ghost: boolean, sound: boolean }} params
 *   Mirrors the cartridge meta params: course, ghost and sound.
 * @property {boolean} reducedMotion Strip wakes, particles and pole folding.
 * @property {number[][]} [wake] Recent car positions as [x, y] metre pairs.
 * @property {number} [countdown] Countdown steps elapsed, for the bulbs.
 */

/**
 * Reserve the HUD and control bands, then hand back the field that is left.
 * Nonpositive fields, widths and heights read as null so callers skip the
 * size entirely; a missing or nonpositive DPR falls back to 1.
 *
 * @param {number} width Whole view width in CSS pixels.
 * @param {number} height Whole view height in CSS pixels.
 * @param {number} dpr Device pixel ratio.
 * @returns {Layout|null} The layout, or null when the size cannot be used.
 */
export function layout(width, height, dpr) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const controls = w < NARROW_WIDTH ? NARROW_CONTROLS_HEIGHT : CONTROLS_HEIGHT;
  const fieldWidth = w;
  const fieldHeight = h - HUD_HEIGHT - controls;
  if (fieldWidth <= 0 || fieldHeight <= 0) return null;
  const ratio = Number.isFinite(dpr) && Number(dpr) > 0 ? Math.min(Number(dpr), MAX_DPR) : 1;
  return {
    width: w,
    height: h,
    dpr: ratio,
    hudHeight: HUD_HEIGHT,
    controlsHeight: controls,
    fieldWidth,
    fieldHeight,
    canvasWidth: fieldWidth * ratio,
    canvasHeight: fieldHeight * ratio,
    scale: Math.min(fieldWidth, fieldHeight) / FIELD_SPAN,
    centreX: fieldWidth / 2,
    centreY: fieldHeight / 2,
  };
}

/**
 * One deterministic salt-crack polyline set, anchored in world metres and
 * generated once from the fixed starting seed.
 */
function crackPolylines() {
  let state = CRACK_SEED >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const list = [];
  for (let i = 0; i < 26; i += 1) {
    const x = -260 + random() * 460;
    const y = -30 + random() * 230;
    const points = [[x, y]];
    let cx = x;
    let cy = y;
    const legs = 2 + Math.floor(random() * 3);
    for (let leg = 0; leg < legs; leg += 1) {
      cx += (random() - 0.5) * 26;
      cy += (random() - 0.5) * 20;
      points.push([cx, cy]);
    }
    list.push(points);
  }
  return list;
}

/** The crack set, computed once per module load. */
const CRACKS = crackPolylines();

/** Coupe outline, windscreen and tail stripe, in metres pointing east. */
const COUPE_BODY = [
  [2.4, 0],
  [1.5, -1.05],
  [-1.7, -1.05],
  [-2.1, -0.55],
  [-2.1, 0.55],
  [-1.7, 1.05],
  [1.5, 1.05],
];
const COUPE_SCREEN = [
  [1.15, -0.62],
  [0.25, -0.78],
  [0.25, 0.78],
  [1.15, 0.62],
];
const COUPE_STRIPE = [
  [-2.05, -0.5],
  [-2.05, 0.5],
  [-1.45, 0.5],
  [-1.45, -0.5],
];

/**
 * Trace one polygon of metre-local points, rotated by a heading and scaled
 * to CSS pixels around one screen origin.
 *
 * @param {CanvasRenderingContext2D} ctx The recording or real context.
 * @param {number[][]} points Metre-local points.
 * @param {number} originX Screen x of the pose.
 * @param {number} originY Screen y of the pose.
 * @param {number} headingDegrees Heading in signed degrees.
 * @param {number} scale CSS pixels per world metre.
 */
function tracePolygon(ctx, points, originX, originY, headingDegrees, scale) {
  const radians = (headingDegrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  ctx.beginPath();
  points.forEach(([lx, ly], index) => {
    const x = originX + (lx * cos - ly * sin) * scale;
    const y = originY + (lx * sin + ly * cos) * scale;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

/**
 * Paint one Dusk Drift scene. Everything is projected relative to the
 * player, north-up, at the layout's scale; a null layout skips the whole
 * draw so nonpositive sizes never reach the context.
 *
 * @param {CanvasRenderingContext2D} ctx The context to paint into.
 * @param {SceneModel} model The scene to paint.
 * @param {Layout|null} layout The reserved-field layout, or null to skip.
 */
export function drawScene(ctx, model, layout) {
  if (layout === null || layout === undefined) return;
  const run = model.run;
  const { centreX, centreY, scale, fieldWidth, fieldHeight } = layout;
  const px = (x) => centreX + (x - run.x) * scale;
  const py = (y) => centreY + (y - run.y) * scale;

  // Salt flats, then the deterministic crack set anchored in world metres.
  ctx.fillStyle = SALT;
  ctx.fillRect(0, 0, fieldWidth, fieldHeight);
  ctx.strokeStyle = CRACK;
  ctx.lineWidth = 1;
  for (const crack of CRACKS) {
    ctx.beginPath();
    crack.forEach(([x, y], index) => {
      if (index === 0) ctx.moveTo(px(x), py(y));
      else ctx.lineTo(px(x), py(y));
    });
    ctx.stroke();
  }

  // The reflected sun: an amber disc with a dimmer mirrored copy below it.
  ctx.fillStyle = SUN;
  ctx.beginPath();
  ctx.arc(px(110), py(120), 45 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = SUN_MIRROR;
  ctx.beginPath();
  ctx.ellipse(px(110), py(120) + 58 * scale, 45 * scale, 18 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  // Idle shows the stationary coupe, its puddle reflection and the grooves.
  if (model.phase === 'idle') {
    ctx.strokeStyle = 'rgba(4, 5, 10, 0.5)';
    ctx.lineWidth = 3;
    for (const offset of [-1.2, 1.2]) {
      ctx.beginPath();
      ctx.moveTo(px(0), py(offset));
      ctx.lineTo(px(45), py(offset));
      ctx.stroke();
    }
    ctx.fillStyle = CAR_SHADOW;
    ctx.beginPath();
    ctx.ellipse(centreX, centreY + 16, 26, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(238, 241, 248, 0.18)';
    tracePolygon(ctx, COUPE_BODY, centreX, centreY + 16, run.h, scale);
    ctx.fill();
  }

  // Survey gates: stamps and folding poles behind, the dashed following
  // gate with amber inward triangles ahead, dark pole dots beyond.
  const course = COURSES[model.params.course] ?? COURSES.wide;
  const halfWidth = course.halfWidth;
  GATES.forEach((gate, index) => {
    const cx = px(gate.x);
    const cy = py(gate.y);
    const ax = -gate.ny;
    const ay = gate.nx;
    const poleA = { x: px(gate.x + ax * halfWidth), y: py(gate.y + ay * halfWidth) };
    const poleB = { x: px(gate.x - ax * halfWidth), y: py(gate.y - ay * halfWidth) };
    if (index < run.next) {
      ctx.fillStyle = SHADOW;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 6);
      ctx.lineTo(cx + 6, cy);
      ctx.lineTo(cx, cy + 6);
      ctx.lineTo(cx - 6, cy);
      ctx.closePath();
      ctx.fill();
      const since = run.ticks - run.splits[index];
      if (!model.reducedMotion && since >= 0 && since < FOLD_TICKS) {
        const angle = (since / FOLD_TICKS) * (Math.PI / 2);
        for (const pole of [poleA, poleB]) {
          ctx.save();
          ctx.translate(pole.x, pole.y);
          ctx.rotate(angle);
          ctx.fillStyle = AMBER;
          ctx.beginPath();
          ctx.moveTo(-4, 0);
          ctx.lineTo(4, 0);
          ctx.lineTo(0, -8);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
    } else if (index === run.next) {
      ctx.strokeStyle = AMBER;
      ctx.setLineDash(GATE_DASH);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(poleA.x, poleA.y);
      ctx.lineTo(poleB.x, poleB.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = AMBER;
      for (const pole of [poleA, poleB]) {
        const dx = cx - pole.x;
        const dy = cy - pole.y;
        const length = Math.hypot(dx, dy) || 1;
        const ux = dx / length;
        const uy = dy / length;
        ctx.beginPath();
        ctx.moveTo(pole.x - uy * 4, pole.y + ux * 4);
        ctx.lineTo(pole.x + uy * 4, pole.y - ux * 4);
        ctx.lineTo(pole.x + ux * 8, pole.y + uy * 8);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      ctx.fillStyle = 'rgba(4, 5, 10, 0.6)';
      for (const pole of [poleA, poleB]) {
        ctx.beginPath();
        ctx.arc(pole.x, pole.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  // The hooked arrow frames the gate whose post-pass cue turns.
  const cueGate = GATES[run.next];
  if (model.phase === 'running' && cueGate !== undefined
    && (cueGate.cue === 'Right' || cueGate.cue === 'Left')) {
    const ax = px(cueGate.x);
    const ay = py(cueGate.y);
    const bend = cueGate.cue === 'Right' ? 1 : -1;
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(ax - 16, ay);
    ctx.lineTo(ax, ay);
    ctx.lineTo(ax, ay + bend * 16);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax - 5, ay + bend * 11);
    ctx.lineTo(ax, ay + bend * 16);
    ctx.lineTo(ax + 5, ay + bend * 11);
    ctx.stroke();
  }

  // The ghost layers before the solid coupe: dashed teal trail, then the
  // hollow outline, hidden once the record's finish is behind the player.
  if (model.params.ghost && model.best !== null && run.ticks <= model.best.ticks) {
    const pose = ghostAt(model.best, run.ticks);
    if (pose !== null) {
      const start = Math.max(0, run.ticks - (TRAIL_CAP - 1));
      ctx.strokeStyle = GHOST;
      ctx.setLineDash(GHOST_DASH);
      ctx.lineWidth = 2;
      ctx.beginPath();
      let pen = false;
      let previous = null;
      for (let tick = start; tick <= run.ticks; tick += 1) {
        const encoded = model.best.poses[tick];
        if (!Array.isArray(encoded) || encoded.length !== 3) {
          pen = false;
          previous = null;
          continue;
        }
        if (previous !== null && !joinsTrail(previous, encoded)) pen = false;
        const x = encoded[0] / 100;
        const y = encoded[1] / 100;
        if (!pen) {
          ctx.moveTo(px(x), py(y));
          pen = true;
        } else {
          ctx.lineTo(px(x), py(y));
        }
        previous = encoded;
      }
      ctx.stroke();
      ctx.setLineDash([]);
      const gx = px(pose.x);
      const gy = py(pose.y);
      ctx.strokeStyle = GHOST;
      ctx.setLineDash(GHOST_DASH);
      tracePolygon(ctx, COUPE_BODY, gx, gy, pose.h, scale);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Wakes tear from the launch: two offset lines, capped at 90 ticks.
  const wake = model.wake;
  if (!model.reducedMotion && Array.isArray(wake) && wake.length >= 2) {
    const points = wake.slice(-TRAIL_CAP);
    const dx = points[points.length - 1][0] - points[0][0];
    const dy = points[points.length - 1][1] - points[0][1];
    const length = Math.hypot(dx, dy) || 1;
    const ox = (-dy / length) * 0.8;
    const oy = (dx / length) * 0.8;
    ctx.strokeStyle = WAKE;
    ctx.lineWidth = 2;
    for (const sign of [1, -1]) {
      ctx.beginPath();
      points.forEach(([x, y], index) => {
        const sx = px(x + ox * sign);
        const sy = py(y + oy * sign);
        if (index === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
    }
  }

  // The solid coupe: shadow, ivory body, dark windscreen, rose tail stripe,
  // and the separate chalk tick showing where momentum still points.
  ctx.fillStyle = CAR_SHADOW;
  ctx.beginPath();
  ctx.ellipse(centreX, centreY + 3, 14, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COUPE;
  tracePolygon(ctx, COUPE_BODY, centreX, centreY, run.h, scale);
  ctx.fill();
  ctx.fillStyle = WINDSCREEN;
  tracePolygon(ctx, COUPE_SCREEN, centreX, centreY, run.h, scale);
  ctx.fill();
  ctx.fillStyle = STRIPE;
  tracePolygon(ctx, COUPE_STRIPE, centreX, centreY, run.h, scale);
  ctx.fill();
  const travel = (run.a * Math.PI) / 180;
  ctx.strokeStyle = CHALK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(centreX + Math.cos(travel) * 6, centreY + Math.sin(travel) * 6);
  ctx.lineTo(centreX + Math.cos(travel) * 16, centreY + Math.sin(travel) * 16);
  ctx.stroke();

  // Salt spray behind a fast car, stripped entirely under reduced motion.
  if (!model.reducedMotion && model.phase === 'running' && run.v >= 25) {
    ctx.fillStyle = PARTICLE;
    for (let i = 0; i < 6; i += 1) {
      const jitter = ((run.ticks * 7 + i * 13) % 17) / 17;
      const back = 3 + i * 1.6;
      const spread = (jitter - 0.5) * 3;
      const bx = run.x - Math.cos(travel) * back - Math.sin(travel) * spread;
      const by = run.y - Math.sin(travel) * back + Math.cos(travel) * spread;
      ctx.beginPath();
      ctx.arc(px(bx), py(by), 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // The driving prompt, changing after gate two to the slide instruction.
  if (model.phase === 'running' && run.next < GATES.length) {
    ctx.fillStyle = TEXT;
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      run.next === 2 ? 'Hold slide · point south · release' : 'Steer',
      fieldWidth / 2,
      fieldHeight - 16,
    );
  }

  // Overview inset: the route, the numbered target, the player dot, the
  // clamped offscreen arrow and the metres, all inside the field.
  const boxX = 10;
  const boxY = 10;
  const boxW = 112;
  const boxH = 86;
  ctx.fillStyle = 'rgba(4, 5, 10, 0.55)';
  ctx.fillRect(boxX, boxY, boxW, boxH);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const gate of GATES) {
    minX = Math.min(minX, gate.x);
    maxX = Math.max(maxX, gate.x);
    minY = Math.min(minY, gate.y);
    maxY = Math.max(maxY, gate.y);
  }
  const innerX = boxX + 8;
  const innerY = boxY + 8;
  const innerW = boxW - 16;
  const innerH = boxH - 16;
  const mapX = (x) => innerX + ((x - minX) / (maxX - minX)) * innerW;
  const mapY = (y) => innerY + ((y - minY) / (maxY - minY)) * innerH;
  ctx.strokeStyle = 'rgba(238, 241, 248, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(mapX(0), mapY(0));
  for (const gate of GATES) ctx.lineTo(mapX(gate.x), mapY(gate.y));
  ctx.stroke();
  GATES.forEach((gate, index) => {
    const isTarget = index === run.next;
    ctx.fillStyle = isTarget ? AMBER : 'rgba(238, 241, 248, 0.55)';
    ctx.beginPath();
    ctx.arc(mapX(gate.x), mapY(gate.y), isTarget ? 3.5 : 2, 0, Math.PI * 2);
    ctx.fill();
    if (isTarget) {
      ctx.fillStyle = TEXT;
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(String(index + 1), mapX(gate.x) + 5, mapY(gate.y) + 3);
    }
  });
  ctx.fillStyle = COUPE;
  ctx.beginPath();
  ctx.arc(mapX(run.x), mapY(run.y), 2, 0, Math.PI * 2);
  ctx.fill();
  const target = targetPoint(run, GATES[Math.min(run.next, GATES.length - 1)]);
  const distance = Math.hypot(target.x - run.x, target.y - run.y);
  ctx.fillStyle = TEXT;
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${Math.round(distance)} m`, boxX, boxY + boxH + 14);
  const targetX = px(target.x);
  const targetY = py(target.y);
  const outside = targetX < 0 || targetX > fieldWidth || targetY < 0 || targetY > fieldHeight;
  if (outside && model.phase === 'running') {
    const dx = targetX - centreX;
    const dy = targetY - centreY;
    const length = Math.hypot(dx, dy) || 1;
    const ux = dx / length;
    const uy = dy / length;
    const edgeX = Math.min(Math.max(centreX + ux * 400, 16), fieldWidth - 16);
    const edgeY = Math.min(Math.max(centreY + uy * 400, 16), fieldHeight - 16);
    const tipX = edgeX + ux * 6;
    const tipY = edgeY + uy * 6;
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(edgeX - ux * 10, edgeY - uy * 10);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tipX - 4, tipY - 4);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX + 4, tipY - 4);
    ctx.stroke();
  }

  // Three amber bulbs light one per half second through the countdown.
  if (model.phase === 'countdown') {
    const lit = Math.min(3, Math.floor((model.countdown ?? 0) / 30) + 1);
    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = i < lit ? AMBER : 'rgba(255, 180, 84, 0.25)';
      ctx.beginPath();
      ctx.arc(fieldWidth / 2 - 40 + i * 40, 30, 9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Scoped stylesheet: ink field, ivory text, ≥48 px native controls. */
const STYLE = `
.drift-view {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #04050a;
  color: #eef1f8;
  font: 600 14px/1.25 system-ui, -apple-system, sans-serif;
}
.drift-view * { box-sizing: border-box; }
.drift-hud {
  flex: 0 0 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  font-variant-numeric: tabular-nums;
}
.drift-hud .drift-split { color: #5eead4; }
.drift-stage { position: relative; flex: 1 1 auto; min-height: 0; }
.drift-canvas { display: block; }
.drift-bottom {
  flex: 0 0 auto;
  display: grid;
  grid-template-areas: "pads-left utilities pads-right";
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
}
.drift-view.drift-narrow .drift-bottom {
  grid-template-areas: "utilities utilities" "pads-left pads-right";
  grid-template-columns: 1fr 1fr;
}
.drift-pads-left { grid-area: pads-left; }
.drift-utilities { grid-area: utilities; }
.drift-pads-right { grid-area: pads-right; }
.drift-pads { display: flex; gap: 8px; }
.drift-utilities {
  display: flex;
  align-items: center;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}
.drift-view button {
  appearance: none;
  -webkit-appearance: none;
  min-width: 48px;
  min-height: 48px;
  padding: 6px 12px;
  border: 1px solid rgba(238, 241, 248, 0.35);
  border-radius: 10px;
  background: #342747;
  color: #eef1f8;
  font: inherit;
  line-height: 1.1;
  cursor: pointer;
}
.drift-view button:focus-visible {
  outline: 2px solid #5eead4;
  outline-offset: 2px;
}
.drift-start {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.drift-results {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 16px;
  text-align: center;
  background: rgba(4, 5, 10, 0.82);
}
.drift-results[hidden],
.drift-start[hidden],
.drift-result-session[hidden] { display: none; }
.drift-result-splits { max-width: 100%; overflow-wrap: anywhere; }
.drift-live {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  border: 0;
}
`;

/**
 * Build the cockpit view: a scoped root holding the canvas, the HUD, the
 * labelled controls, the results panel and the polite live region. The view
 * paints the idle scene on first mount whenever the container reports a
 * usable size, and every later resize repaints the latest model.
 *
 * @param {HTMLElement} container The host element the view appends to.
 * @returns {{
 *   root: HTMLElement,
 *   canvas: HTMLCanvasElement,
 *   resize: (width: number, height: number) => void,
 *   render: (model: SceneModel) => void,
 *   dispose: () => void,
 * }} The view boundary.
 */
export function createView(container) {
  const root = document.createElement('div');
  root.className = 'drift-view';
  root.innerHTML = `
    <style>${STYLE}</style>
    <div class="drift-hud">
      <span class="drift-clock">0:00.000</span>
      <span class="drift-gates">0/8</span>
      <span class="drift-split"></span>
    </div>
    <div class="drift-stage">
      <canvas class="drift-canvas"></canvas>
      <button type="button" class="drift-start" data-action="start" aria-label="Start">
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
          <path d="M6 13 A6 6 0 0 1 18 13 Z" fill="#ffb454"></path>
          <rect x="2" y="6" width="2" height="12" fill="#ff5c7a"></rect>
          <rect x="20" y="6" width="2" height="12" fill="#ff5c7a"></rect>
          <path d="M4 18 C 9 14, 15 14, 20 18" stroke="#eef1f8" stroke-width="1.6" fill="none"></path>
          <path d="M4 21 C 9 17, 15 17, 20 21" stroke="#eef1f8" stroke-width="1.6" fill="none"></path>
        </svg>
        <span>Start</span>
      </button>
      <div class="drift-results" hidden>
        <p class="drift-result-time"></p>
        <p class="drift-result-medal"></p>
        <p class="drift-result-best"></p>
        <p class="drift-result-splits"></p>
        <p class="drift-result-session" hidden>Session only</p>
        <button type="button" data-action="start">Retry</button>
      </div>
    </div>
    <div class="drift-bottom">
      <div class="drift-pads drift-pads-left">
        <button type="button" data-action="left" aria-label="Steer left">Left</button>
        <button type="button" data-action="right" aria-label="Steer right">Right</button>
      </div>
      <div class="drift-utilities">
        <span class="drift-speed">0 km/h</span>
        <span class="drift-recoveries">Recoveries 0</span>
        <button type="button" data-action="recover" aria-label="Recover">Recover</button>
        <button type="button" data-action="pause" aria-label="Pause">Pause</button>
      </div>
      <div class="drift-pads drift-pads-right">
        <button type="button" data-action="slide" aria-label="Slide">Slide</button>
      </div>
    </div>
    <div class="drift-live" aria-live="polite"></div>
  `;

  const canvas = root.querySelector('canvas');
  const clockEl = root.querySelector('.drift-clock');
  const gatesEl = root.querySelector('.drift-gates');
  const splitEl = root.querySelector('.drift-split');
  const speedEl = root.querySelector('.drift-speed');
  const recoveriesEl = root.querySelector('.drift-recoveries');
  const startEl = root.querySelector('.drift-start');
  const resultsEl = root.querySelector('.drift-results');
  const timeEl = root.querySelector('.drift-result-time');
  const medalEl = root.querySelector('.drift-result-medal');
  const bestEl = root.querySelector('.drift-result-best');
  const splitsEl = root.querySelector('.drift-result-splits');
  const sessionEl = root.querySelector('.drift-result-session');
  const liveEl = root.querySelector('.drift-live');

  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }

  let currentLayout = null;
  let lastModel = null;
  let lastPhase = null;
  let disposed = false;

  /** Whether the host asks for reduced motion; absent means no. */
  function prefersReducedMotion() {
    try {
      return typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
    } catch {
      return false;
    }
  }

  /** The scene painted before any model arrives: the idle salt flats. */
  function idleModel() {
    return {
      phase: 'idle',
      run: newRun(),
      best: null,
      sessionOnly: false,
      params: { course: 'wide', ghost: true, sound: false },
      reducedMotion: prefersReducedMotion(),
      wake: [],
    };
  }

  /** The signed split gap against the best, in milliseconds. */
  function deltaText(run, best) {
    if (best === null || run.splits.length === 0
      || best.splits.length < run.splits.length) return '';
    const delta = splitDelta(
      run.splits[run.splits.length - 1],
      best.splits[run.splits.length - 1],
    );
    if (delta === 0) return '0 ms';
    return `${delta > 0 ? '+' : ''}${delta} ms`;
  }

  /**
   * Paint one model and sync the HUD, utilities, results panel and live
   * region with it. The canvas is skipped only when no usable layout or
   * context exists yet.
   *
   * @param {SceneModel} model The scene to display.
   */
  function render(model) {
    lastModel = model;
    const run = model.run;
    clockEl.textContent = formatTime(run.ticks);
    gatesEl.textContent = `${run.next}/${GATES.length}`;
    splitEl.textContent = deltaText(run, model.best);
    speedEl.textContent = `${Math.round(2.16 * run.v)} km/h`;
    recoveriesEl.textContent = `Recoveries ${run.recoveries}`;
    startEl.hidden = model.phase !== 'idle';
    timeEl.textContent = formatTime(run.ticks);
    medalEl.textContent = run.outcome === 'finish'
      ? medal(run.ticks, model.params.course)
      : 'DNF';
    bestEl.textContent = model.best === null ? '—' : formatTime(model.best.ticks);
    splitsEl.textContent = run.splits.map(formatTime).join(' · ');
    sessionEl.hidden = !(model.sessionOnly && model.best !== null);
    resultsEl.hidden = model.phase !== 'results';
    // Every outcome is announced, even when the text repeats: the region is
    // cleared before the summary lands so a repeated result still speaks.
    if (model.phase === 'results' && lastPhase !== 'results') {
      const summary = run.outcome === 'finish'
        ? `Finished in ${formatTime(run.ticks)}, ${medal(run.ticks, model.params.course)}. Best ${bestEl.textContent}.`
        : `Time up — no finish. Best ${bestEl.textContent}.`;
      liveEl.textContent = '';
      liveEl.textContent = summary;
    }
    lastPhase = model.phase;
    if (ctx !== null && currentLayout !== null) drawScene(ctx, model, currentLayout);
  }

  /**
   * Reserve the bands for one size, reset the transform and repaint. A
   * nonpositive size is skipped entirely, leaving the previous frame alone.
   *
   * @param {number} width Whole view width in CSS pixels.
   * @param {number} height Whole view height in CSS pixels.
   */
  function resize(width, height) {
    if (disposed) return;
    const next = layout(width, height, window.devicePixelRatio);
    if (next === null) return;
    currentLayout = next;
    root.classList.toggle('drift-narrow', width < NARROW_WIDTH);
    canvas.style.width = `${next.fieldWidth}px`;
    canvas.style.height = `${next.fieldHeight}px`;
    canvas.width = Math.max(1, Math.round(next.canvasWidth));
    canvas.height = Math.max(1, Math.round(next.canvasHeight));
    if (ctx !== null) {
      ctx.setTransform(next.dpr, 0, 0, next.dpr, 0, 0);
      drawScene(ctx, lastModel ?? idleModel(), currentLayout);
    }
  }

  /** Release the root; safe to call twice. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    lastModel = null;
    currentLayout = null;
    if (root.parentElement !== null) root.parentElement.removeChild(root);
  }

  container.appendChild(root);
  const mountWidth = Number(container.clientWidth) || 0;
  const mountHeight = Number(container.clientHeight) || 0;
  if (mountWidth > 0 && mountHeight > 0) resize(mountWidth, mountHeight);

  return { root, canvas, resize, render, dispose };
}