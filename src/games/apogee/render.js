/**
 * Apogee presentation: one immutable frame per draw.
 *
 * layout() maps a CSS-pixel box onto the 720x480 logical frame, scene()
 * derives a paint-ready frame from a rules state, and draw() paints that
 * frame. Pure functions only: no listeners, no simulation steps and no
 * frame scheduling live here. The results phase is branched before any
 * route lookup so leg 12 geometry is never read.
 */

import { ROUTE, offset, point, route, targets } from './rules.js';

/** Logical frame size in canvas units. */
const LOGICAL_W = 720;
const LOGICAL_H = 480;
/** Backing-store DPR is capped so dense screens do not oversample. */
const DPR_CAP = 2;
/** Station arm radius: the courier rides this rim around each station. */
const ARM = 40;
/** Top and bottom HUD band height in logical units. */
const HUD_BAND = 48;
/** Width in CSS pixels below which labels shorten and lettering hides. */
const COMPACT_WIDTH = 480;

/** Cartridge palette, verbatim from the art direction. */
const COLORS = Object.freeze({
  bg: '#04050a',
  track: '#9aa3b8',
  ivory: '#eef1f8',
  teal: '#5eead4',
  amber: '#ffb454',
  rose: '#ff5c7a',
});

/** Lap names, full and shortened for compact widths. */
const LAP_LABELS = Object.freeze(['WEST LOOP', 'RETURN', 'EXPRESS']);
const LAP_LABELS_COMPACT = Object.freeze(['WEST', 'RET', 'EXP']);

/**
 * Inclusive absolute-offset limits per lap, [long leg (AB, CD), short leg
 * (BC, DA)], matching the APOGEE-06 sweep table. The toothed window arc is
 * drawn from these; the rules module itself does not export them.
 */
const WINDOW_LIMITS = Object.freeze([
  Object.freeze([8, 12]),
  Object.freeze([4, 7]),
  Object.freeze([2, 4]),
]);

/** Failure receipts that mark a rewind to the same departure. */
const FAILURE_RECEIPTS = Object.freeze(['EMPTY', 'WIDE', 'LATE']);

/**
 * Rotate a vector clockwise on screen by theta, matching the rules module's
 * frozen-axis convention.
 * @param {{x: number, y: number}} v
 * @param {number} theta
 * @returns {{x: number, y: number}}
 */
function rotate(v, theta) {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return { x: v.x * cos - v.y * sin, y: v.x * sin + v.y * cos };
}

/**
 * A point on the orbit rim of a leg's source station at orbit angle theta.
 * @param {ReturnType<typeof route>} row
 * @param {number} theta
 * @returns {{x: number, y: number}}
 */
function rimPoint(row, theta) {
  const n = rotate(row.N, theta);
  return { x: row.S.x - ARM * n.x, y: row.S.y - ARM * n.y };
}

/**
 * Letterbox a CSS-pixel box onto the logical frame. Zero (or non-positive)
 * dimensions yield no layout at all.
 * @param {number} w CSS width
 * @param {number} h CSS height
 * @param {number} dpr device pixel ratio, capped at 2
 * @returns {?{
 *   w: number, h: number, dpr: number, scale: number,
 *   offsetX: number, offsetY: number,
 *   backing: {width: number, height: number},
 *   compact: boolean,
 *   toCss: (x: number, y: number) => {x: number, y: number},
 *   toBacking: (x: number, y: number) => {x: number, y: number},
 * }}
 */
export function layout(w, h, dpr) {
  if (!(w > 0) || !(h > 0)) {
    return null;
  }
  const capped = Math.min(dpr, DPR_CAP);
  const scale = Math.min(w / LOGICAL_W, h / LOGICAL_H);
  const offsetX = (w - LOGICAL_W * scale) / 2;
  const offsetY = (h - LOGICAL_H * scale) / 2;
  return {
    w,
    h,
    dpr: capped,
    scale,
    offsetX,
    offsetY,
    backing: {
      width: Math.round(w * capped),
      height: Math.round(h * capped),
    },
    compact: w < COMPACT_WIDTH,
    toCss(x, y) {
      return { x: x * scale + offsetX, y: y * scale + offsetY };
    },
    toBacking(x, y) {
      return {
        x: (x * scale + offsetX) * capped,
        y: (y * scale + offsetY) * capped,
      };
    },
  };
}

/**
 * Orbit position and heading for a leg at a given age.
 * @param {number} leg
 * @param {number} age
 * @returns {{x: number, y: number, angle: number}}
 */
function orbitFrame(leg, age) {
  const row = route(leg);
  const position = point(leg, offset(age, row.P), 0);
  const before = point(leg, offset(age - 1, row.P), 0);
  const after = point(leg, offset(age + 1, row.P), 0);
  return {
    x: position.x,
    y: position.y,
    angle: Math.atan2(after.y - before.y, after.x - before.x),
  };
}

/**
 * Flight position and heading for a frozen release.
 * @param {number} leg
 * @param {number} k frozen signed orbit error
 * @param {number} f flight tick
 * @returns {{x: number, y: number, angle: number}}
 */
function flightFrame(leg, k, f) {
  const position = point(leg, k, f);
  const before = point(leg, k, Math.max(0, f - 1));
  const after = point(leg, k, Math.min(60, f + 1));
  return {
    x: position.x,
    y: position.y,
    angle: Math.atan2(after.y - before.y, after.x - before.x),
  };
}

/**
 * Current-leg geometry for the orbit and flight phases: the dotted ideal
 * path, the toothed success window from the 06 sweep table, the precision
 * centre line and the comb at the window's leading edge. Null whenever the
 * phase is not orbit/flight or the leg has no route row (leg 12).
 * @param {import('./rules.js').State} s
 * @returns {?{
 *   path: Array<{x: number, y: number}>,
 *   window: Array<{x: number, y: number}>,
 *   precision: {x1: number, y1: number, x2: number, y2: number},
 *   comb: {x: number, y: number, angle: number},
 *   centre: {x: number, y: number},
 * }}
 */
function legViewFor(s) {
  if (s.phase !== 'orbit' && s.phase !== 'flight') {
    return null;
  }
  if (s.leg < 0 || s.leg >= ROUTE.length) {
    return null;
  }
  const row = route(s.leg);
  const lapIndex = Math.floor(s.leg / 4);
  const longLeg = s.leg % 4 === 0 || s.leg % 4 === 2;
  const limit = longLeg ? WINDOW_LIMITS[lapIndex][0] : WINDOW_LIMITS[lapIndex][1];
  const delta = (2 * Math.PI * limit) / row.P;

  // Keep the ideal route visible even after an off-centre release.
  const path = [];
  for (let f = 0; f <= 60; f += 1.5) {
    path.push(point(s.leg, 0, f));
  }

  // Toothed window: sample the rim across the successful-offset span.
  const window = [];
  const steps = 16;
  for (let i = 0; i <= steps; i += 1) {
    window.push(rimPoint(row, -delta + (2 * delta * i) / steps));
  }

  // Precision centre line at theta = 0, pointing radially outward.
  const precision = {
    x1: row.S.x - ARM * row.N.x,
    y1: row.S.y - ARM * row.N.y,
    x2: row.S.x - (ARM + 12) * row.N.x,
    y2: row.S.y - (ARM + 12) * row.N.y,
  };

  // The two racks interlock outside the envelope at the launch bearing.
  const theta = 2 * Math.PI * offset(s.age, row.P) / row.P;
  const normal = rotate(row.N, theta);
  const comb = s.phase === 'orbit' ? {
    x: row.S.x - 60 * normal.x,
    y: row.S.y - 60 * normal.y,
    angle: Math.atan2(normal.y, normal.x) - Math.PI / 2,
  } : null;
  const notch = {
    x: row.S.x - 50 * row.N.x,
    y: row.S.y - 50 * row.N.y,
    angle: Math.atan2(row.N.y, row.N.x) + Math.PI / 2,
  };
  return { path, window, precision, comb, notch, centre: row.S };
}

/**
 * Bottom-band line: the results summary, else the last receipt, else the
 * phase instruction. Shortened below 480 CSS pixels.
 * @param {import('./rules.js').State} s
 * @param {boolean} compact
 * @returns {string}
 */
function bottomLine(s, compact) {
  if (s.phase === 'results') {
    const retry = 'TAP TO RETRY';
    return compact
      ? `${s.receipt} • LONGEST ×${s.longest} • ${retry}`
      : `${s.receipt} • ${s.leg}/12 • ${s.score} • LONGEST ${s.longest} • ${retry}`;
  }
  if (s.receipt) {
    return s.receipt;
  }
  if (s.phase === 'idle') {
    return compact ? 'TAP TO WIND UP' : 'TAP / SPACE TO WIND UP';
  }
  if (s.phase === 'orbit') {
    return compact ? 'TAP WHEN TEETH MEET' : 'TAP AGAIN WHEN THE TEETH MEET';
  }
  return '';
}

/**
 * Derive one immutable paint-ready frame from a rules state. Reads the
 * state only; never mutates it and never schedules anything.
 * @param {import('./rules.js').State} s
 * @param {boolean} [reduced] reduced motion strips trails, rewind and the
 *   moving receipt cue, and keeps every timing cue identical
 * @param {boolean} [compact] shorten labels and hide decorative lettering
 * @returns {object} the frame
 */
export function scene(s, reduced = false, compact = false) {
  // Branch results (and any leg without a route row) before touching route
  // geometry: leg 12 must never be looked up.
  const hasRouteRow = s.leg >= 0 && s.leg < ROUTE.length;
  const inTransfer = s.phase === 'orbit' || s.phase === 'flight';
  const legView = inTransfer && hasRouteRow ? legViewFor(s) : null;

  let courier = null;
  if (s.phase === 'idle' && hasRouteRow) {
    // Before the shift starts the courier hangs at nine o'clock of A.
    courier = orbitFrame(0, 0);
  } else if (inTransfer && hasRouteRow) {
    courier = s.phase === 'flight'
      ? flightFrame(s.leg, s.k, s.f)
      : orbitFrame(s.leg, s.age);
  }

  const parcels = s.phase === 'flight' && !s.loaded && hasRouteRow
    ? [targets(s.leg).parcel]
    : [];

  const trail = [];
  if (s.phase === 'flight' && !reduced && s.f >= 1 && hasRouteRow) {
    for (let i = Math.max(0, s.f - 7); i < s.f; i += 1) {
      trail.push(point(s.leg, s.k, i));
    }
  }

  const chute = s.phase === 'flight' && hasRouteRow
    ? { ...targets(s.leg).chute, r: route(s.leg).chuteRadius }
    : null;

  // Wild flights clip at the canvas edge; the bearing arrow keeps the
  // flight's heading until settlement.
  let bearing = null;
  if (s.phase === 'flight' && hasRouteRow) {
    const p = point(s.leg, s.k, s.f);
    if (p.x < 0 || p.x > LOGICAL_W || p.y < 0 || p.y > LOGICAL_H) {
      bearing = {
        x: Math.min(Math.max(p.x, 0), LOGICAL_W),
        y: Math.min(Math.max(p.y, 0), LOGICAL_H),
        angle: flightFrame(s.leg, s.k, s.f).angle,
      };
    }
  }

  // Animate only decoration. The real courier is already back on the rim.
  const approaching = s.phase === 'orbit' && hasRouteRow;
  const rewind = approaching && !reduced && s.age < 18 && FAILURE_RECEIPTS.includes(s.receipt)
    ? orbitFrame(s.leg, (18 - s.age) * 4)
    : null;
  const tether = approaching ? courier
    : s.phase === 'flight' && hasRouteRow && !reduced && s.f < 10
      ? rimPoint(route(s.leg), 2 * Math.PI * s.k / route(s.leg).P)
      : null;
  const lapIndex = Math.min(Math.floor(s.leg / 4), LAP_LABELS.length - 1);
  const peeling = approaching && !reduced && !s.receipt && s.age < 16;
  const strip = s.phase === 'idle' || peeling
    ? { text: compact ? '' : 'WEST LOOP • 01/12', peel: peeling ? s.age / 16 : 0 }
    : null;

  const chainText = inTransfer && s.chain > 0
    ? (compact ? `×${s.chain}` : `CHAIN ${s.chain}`)
    : '';

  return {
    phase: s.phase,
    leg: s.leg,
    delivered: s.leg,
    age: s.age,
    f: s.f,
    loaded: s.loaded,
    seals: s.seals,
    score: s.score,
    chain: s.chain,
    longest: s.longest,
    misses: s.misses,
    receipt: s.receipt,
    reduced: Boolean(reduced),
    compact: Boolean(compact),
    courier,
    parcels,
    trail,
    chute,
    bearing,
    rewind,
    tether,
    strip,
    // Board-level route map: station centres only, never a leg lookup that
    // could read past leg 11.
    stations: [ROUTE[0].S, ROUTE[1].S, ROUTE[2].S, ROUTE[3].S],
    legView,
    hud: {
      route: (compact ? LAP_LABELS_COMPACT : LAP_LABELS)[lapIndex],
      progress: `${s.leg}/12`,
      score: String(s.score),
      seals: s.seals,
      chainText,
      receiptOffset: approaching && !reduced && s.receipt ? Math.max(0, 10 - s.age) * 0.7 : 0,
      bottom: bottomLine(s, compact),
    },
  };
}

/**
 * Draw the tied parcel: an amber box with cross straps.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number}} p
 */
function drawParcel(ctx, p) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = COLORS.amber;
  ctx.fillRect(-8, -8, 16, 16);
  ctx.strokeStyle = COLORS.bg;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-8, 0);
  ctx.lineTo(8, 0);
  ctx.moveTo(0, -8);
  ctx.lineTo(0, 8);
  ctx.stroke();
  ctx.restore();
}

/**
 * Draw the envelope and fold the parcel onto its saddle after pickup.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number, angle: number}} courier
 * @param {boolean} loaded
 * @param {number} fold
 */
function drawCourier(ctx, courier, loaded, fold) {
  ctx.save();
  ctx.translate(courier.x, courier.y);
  ctx.rotate(courier.angle);
  // Envelope body.
  ctx.fillStyle = COLORS.ivory;
  ctx.strokeStyle = COLORS.bg;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.rect(-11, -8, 22, 16);
  ctx.fill();
  ctx.stroke();
  // Flap with a cutout notch at its centre.
  ctx.beginPath();
  ctx.moveTo(-11, -8);
  ctx.lineTo(0, 1);
  ctx.lineTo(11, -8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.bg;
  ctx.beginPath();
  ctx.moveTo(-3, 1);
  ctx.lineTo(0, 5);
  ctx.lineTo(3, 1);
  ctx.closePath();
  ctx.fill();
  if (loaded) {
    ctx.translate(-9 * fold, -6 * fold);
    ctx.scale(1 - 0.25 * fold, 1 - 0.25 * fold);
    drawParcel(ctx, { x: 0, y: 0 });
  }
  ctx.restore();
}

/**
 * Draw the toothed success-window arc as a zigzag of radial teeth.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<{x: number, y: number}>} points sampled rim points
 * @param {{x: number, y: number}} centre station centre
 */
function drawToothedArc(ctx, points, centre) {
  ctx.strokeStyle = COLORS.teal;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const dx = p.x - centre.x;
    const dy = p.y - centre.y;
    const len = Math.hypot(dx, dy) || 1;
    const offset = i % 2 === 0 ? 4 : -2;
    const x = p.x + (dx / len) * offset;
    const y = p.y + (dy / len) * offset;
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
}

/**
 * Offset the moving teeth by half a pitch so they mesh at the centre.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number, angle: number}} comb
 * @param {boolean} [moving]
 */
function drawComb(ctx, comb, moving = false) {
  ctx.save();
  ctx.translate(comb.x, comb.y);
  ctx.rotate(comb.angle);
  ctx.strokeStyle = COLORS.teal;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-9, 0);
  ctx.lineTo(9, 0);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const span = moving ? 6 : 8;
  for (let x = -span; x <= span; x += 4) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 7);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Draw the clipped bearing arrow for an offscreen flight.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number, angle: number}} bearing
 */
function drawBearing(ctx, bearing) {
  ctx.save();
  ctx.translate(bearing.x, bearing.y);
  ctx.rotate(bearing.angle);
  ctx.fillStyle = COLORS.rose;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(-6, -6);
  ctx.lineTo(-6, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Draw the rewind cue: two chevrons at the departure the failure rewound to.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number}} p
 */
function drawRewind(ctx, p) {
  ctx.strokeStyle = COLORS.track;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(p.x + 6, p.y - 5);
  ctx.lineTo(p.x, p.y);
  ctx.lineTo(p.x + 6, p.y + 5);
  ctx.moveTo(p.x + 13, p.y - 5);
  ctx.lineTo(p.x + 7, p.y);
  ctx.lineTo(p.x + 13, p.y + 5);
  ctx.stroke();
}

/**
 * Draw the idle perforated postal strip and its orbit-and-parcel icon.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{text: string, peel: number}} strip
 */
function drawStrip(ctx, strip) {
  // Icon: open teal orbit around (8,16) radius 5 with an amber tied box at
  // (18,6), scaled up from the 24x24 selector viewBox.
  ctx.save();
  ctx.globalAlpha = 1 - strip.peel;
  ctx.translate(0, -60 * strip.peel);
  ctx.save();
  ctx.translate(324, strip.text ? 154 : 204);
  ctx.lineCap = 'round';
  ctx.scale(3, 3);
  ctx.strokeStyle = COLORS.teal;
  ctx.lineWidth = 2;
  ctx.beginPath();
  // Open orbit: leave the upper-right quadrant open.
  ctx.arc(8, 16, 5, 0, Math.PI * 1.5);
  ctx.quadraticCurveTo(13, 11, 15, 6);
  ctx.stroke();
  ctx.fillStyle = COLORS.amber;
  ctx.fillRect(15, 3, 6, 6);
  ctx.strokeStyle = COLORS.bg;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(15, 6);
  ctx.lineTo(21, 6);
  ctx.moveTo(18, 3);
  ctx.lineTo(18, 9);
  ctx.stroke();
  ctx.restore();

  if (!strip.text) {
    ctx.restore();
    return;
  }
  // Peel around the left perforation.
  ctx.translate(240, 252);
  ctx.rotate(-strip.peel * 0.32);
  ctx.translate(-240, -252);
  ctx.fillStyle = COLORS.ivory;
  ctx.fillRect(240, 236, 240, 32);
  ctx.strokeStyle = COLORS.bg;
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(240, 236, 240, 32);
  ctx.setLineDash([]);
  ctx.fillStyle = COLORS.bg;
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(strip.text, 360, 252);
  ctx.restore();
}

/**
 * Draw the top and bottom 48-unit HUD bands.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} frame
 * @param {object} layoutBox
 */
function drawHud(ctx, frame, layoutBox) {
  const { hud } = frame;
  // Minimum logical font keeps type at or above 12 CSS pixels.
  const minFont = 12 / layoutBox.scale;
  const font = Math.max(14, minFont);
  ctx.font = `600 ${font}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';

  // Top band: route, progress, score and spare seals.
  ctx.fillStyle = COLORS.track;
  ctx.textAlign = 'left';
  ctx.fillText(hud.route, 16, HUD_BAND / 2);
  ctx.fillStyle = COLORS.ivory;
  ctx.textAlign = 'center';
  // Leave x=300…420 clear for the Return AB pickup.
  ctx.fillText(hud.progress, 230, HUD_BAND / 2);
  ctx.textAlign = 'right';
  ctx.fillText(hud.score, 620, HUD_BAND / 2);
  ctx.fillStyle = COLORS.rose;
  for (let i = 0; i < hud.seals; i += 1) {
    ctx.beginPath();
    const x = 644 + i * 24;
    for (let j = 0; j < 20; j++) {
      const angle = j * Math.PI / 10;
      const radius = j % 2 ? 6 : 10;
      ctx.lineTo(x + radius * Math.cos(angle), HUD_BAND / 2 + radius * Math.sin(angle));
    }
    ctx.closePath();
    ctx.fill();
  }

  // Bottom band: instruction or receipt, plus the chain.
  if (hud.bottom) {
    ctx.fillStyle = COLORS.ivory;
    ctx.textAlign = 'left';
    ctx.fillText(hud.bottom, 16, LOGICAL_H - HUD_BAND / 2 + hud.receiptOffset);
    // The moving receipt unrolls with a perforated tear line; reduced
    // motion drops the cue but keeps the line itself.
    if (!frame.reduced && frame.receipt) {
      ctx.strokeStyle = COLORS.track;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(16, LOGICAL_H - HUD_BAND + 6);
      ctx.lineTo(16 + ctx.measureText(hud.bottom).width, LOGICAL_H - HUD_BAND + 6);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  if (hud.chainText) {
    ctx.fillStyle = COLORS.amber;
    ctx.textAlign = 'right';
    ctx.fillText(hud.chainText, 704, LOGICAL_H - HUD_BAND / 2);
  }
}

/**
 * Paint one immutable frame. A null context is harmless. The transform is
 * reset each draw, the letterbox is cleared, and DPR and scale are applied
 * exactly once before any logical-unit painting.
 * @param {?CanvasRenderingContext2D} ctx
 * @param {object} layoutBox result of layout(); never null when drawing
 * @param {object} frame result of scene()
 */
export function draw(ctx, layoutBox, sceneFrame) {
  if (!ctx) {
    return;
  }
  const { backing, scale, offsetX, offsetY, dpr } = layoutBox;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, backing.width, backing.height);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, backing.width, backing.height);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offsetX * dpr, offsetY * dpr);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, LOGICAL_W, LOGICAL_H);
  ctx.clip();

  // Thin dashed tracks: the orbit rims and station centres.
  ctx.strokeStyle = COLORS.track;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
  for (const st of sceneFrame.stations) {
    ctx.beginPath();
    ctx.arc(st.x, st.y, ARM, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = COLORS.track;
  for (const st of sceneFrame.stations) {
    ctx.beginPath();
    ctx.arc(st.x, st.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const view = sceneFrame.legView;
  if (view) {
    ctx.fillStyle = COLORS.track;
    for (const p of view.path) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    drawToothedArc(ctx, view.window, view.centre);
    ctx.strokeStyle = COLORS.ivory;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(view.precision.x1, view.precision.y1);
    ctx.lineTo(view.precision.x2, view.precision.y2);
    ctx.stroke();
    drawComb(ctx, view.notch);
    if (view.comb) drawComb(ctx, view.comb, true);
    if (sceneFrame.tether) {
      const { centre } = view;
      const reach = 1 - sceneFrame.f / 10;
      ctx.strokeStyle = COLORS.track;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(centre.x, centre.y);
      ctx.lineTo(centre.x + reach * (sceneFrame.tether.x - centre.x),
        centre.y + reach * (sceneFrame.tether.y - centre.y));
      ctx.stroke();
    }
  }

  if (sceneFrame.chute) {
    ctx.strokeStyle = COLORS.teal;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sceneFrame.chute.x, sceneFrame.chute.y, sceneFrame.chute.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sceneFrame.chute.x, sceneFrame.chute.y, Math.max(2, sceneFrame.chute.r - 7), 0, Math.PI * 2);
    ctx.stroke();
  }

  for (const p of sceneFrame.parcels) {
    drawParcel(ctx, p);
  }

  if (sceneFrame.trail.length > 0) {
    ctx.fillStyle = COLORS.ivory;
    for (let i = 0; i < sceneFrame.trail.length; i += 1) {
      const p = sceneFrame.trail[i];
      ctx.globalAlpha = 0.15 + (0.5 * i) / sceneFrame.trail.length;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (sceneFrame.bearing) {
    drawBearing(ctx, sceneFrame.bearing);
  }
  if (sceneFrame.rewind) {
    drawRewind(ctx, sceneFrame.rewind);
  }
  if (sceneFrame.strip) {
    drawStrip(ctx, sceneFrame.strip);
  }

  drawHud(ctx, sceneFrame, layoutBox);
  if (sceneFrame.courier) {
    const fold = sceneFrame.reduced ? 1 : Math.min(1, Math.max(0, sceneFrame.f - 30) / 6);
    drawCourier(ctx, sceneFrame.courier, sceneFrame.loaded, fold);
  }
  ctx.restore();
}