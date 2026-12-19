// The cascade view: a snapshot reader and a painter, nothing more. The rules
// own the clock and the bytes; this module never writes to either. It turns
// two run states into plain draw data and then that data into canvas calls,
// so a frame can be inspected, replayed or thrown away without the run
// noticing. No listeners, no timers, no state: the host feeds it a layout, a
// scene and a position in the tick, and gets pixels back.
//
// Three public pieces. layout(w, h, dpr) works out the host box: the backing
// scale is the device pixel ratio capped at 2, the bowl is a 9x17 grid scaled
// by whatever room is left, and the chrome is arranged two ways — a wide frame
// with the bowl centred between a score rail and a preview rail, and a compact
// frame for hosts under 600px wide with the bowl on the left and a HUD column
// on the right carrying a 3x2 grid of touch pads of at least 44px under it.
// A zero-sized host yields a layout whose cell is 0, which the painter reads
// as "nothing to draw".
//
// scene(previous, current) reads the two snapshots and builds the frame data:
// every legal socket of the funnel, the chips the current board holds, the
// active piece, the dotted landing outline under it, the two previews the feed
// is holding, the marked spans waiting to crack, and the HUD figures. The
// previous board is only ever read to ask where a chip came from: a chip
// sitting on a cell the previous board left empty fell in from the row above,
// because a settle generation moves a chip exactly one row. That gives each
// chip a source row and a moved flag, and the painter walks it toward its
// destination across the five settle ticks — the board itself is never
// touched, in place or otherwise.
//
// draw(ctx, scene, layout, fraction, reduced) paints one frame. The crack
// seam sweeps left to right over its twelve ticks, the settle chips slide
// over their five, and `fraction` — the part of the current tick already
// spent — nudges both along between ticks. Reduced motion holds everything at
// the end state: the gold mark drawn whole, chips seated, timing untouched,
// so the marks stay legible without any movement. Marks are painted every
// frame at full strength; nothing blinks. A missing context, a zero-sized
// layout or a missing scene all leave the canvas alone rather than throwing.
//
// The look follows the cartridge: an ink-dark ground, incised sockets in the
// well colour, inset glazed tiles with a fourteen percent white facet along
// the top and a ten percent one down the left, dark grout, a ceramic frame
// with two brass studs on the top walls joined by a gold hairline, and a
// dotted ghost for where the piece will land.

import { COLS, ROWS, MASKS, span, landing } from './rules.js';

/** The cartridge palette, frozen. glaze is indexed by piece id, 1..5. */
export const PALETTE = Object.freeze({
  ground: '#04050a',
  socket: '#161b27',
  text: '#eef1f8',
  frame: '#2a3145',
  grout: '#0b0e17',
  panel: '#10141f',
  brass: '#c9a227',
  gold: '#ffd479',
  ghost: '#eef1f8',
  glaze: Object.freeze([
    '#000000', // 0, empty: never painted
    '#ffb454', // 1 B batten, amber
    '#7fb0ff', // 2 E elbow, blue
    '#5eead4', // 3 W stair, teal
    '#ff5c7a', // 4 P pitcher, rose
    '#9aa3b8', // 5 F fork, stone
  ]),
});

// Piece id by feed letter, read off MASKS so the ids stay in one place.
const ID_OF = Object.freeze(
  Object.fromEntries(Object.values(MASKS).map((mask) => [mask.name, mask.id])),
);

// Every playable socket of the funnel, row-major: 135 square cells plus the
// seven of row 15 and the five of row 16. Built once, shared by every frame.
const SOCKETS = Object.freeze((() => {
  const sockets = [];
  for (let y = 0; y < ROWS; y += 1) {
    const [lo, hi] = span(y);
    for (let x = lo; x <= hi; x += 1) sockets.push(Object.freeze([x, y]));
  }
  return sockets;
})());

/** The legal sockets of the well, as frozen [x, y] pairs: 147 of them. */
export { SOCKETS };

// Tile facets: a lighter top edge and a softer left edge, per the cartridge,
// and the dark cut of the incised tally.
const FACET_TOP = 'rgba(255,255,255,0.14)';
const FACET_LEFT = 'rgba(255,255,255,0.1)';
const INCISE = 'rgba(4,5,10,0.45)';

// The dotted landing outline, and the two phase lengths the sweeps ride on.
const GHOST_DASH = Object.freeze([3, 3]);
const CRACK_TICKS = 12;
const SETTLE_TICKS = 5;

// Frame geometry: the host margin, the gutter between board and chrome, the
// width under which the layout folds, and the smallest touch target.
const MARGIN = 12;
const GUTTER = 8;
const NARROW = 600;
const MIN_TOUCH = 44;
const PAD_GAP = 6;
const PAD_COLUMNS = 3;
const PAD_ROWS = 2;

const TAU = Math.PI * 2;

// Every context method the painter needs. A host whose canvas hands back
// nothing, or a partial stand-in, is skipped rather than called into.
const REQUIRED = Object.freeze([
  'save', 'restore', 'roundRect', 'clip',
  'setTransform',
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

const clamp01 = (n) => Math.min(1, Math.max(0, n));

/** Whether a context can carry the whole frame. */
function paintable(ctx) {
  return typeof ctx === 'object' && ctx !== null
    && REQUIRED.every((method) => typeof ctx[method] === 'function');
}

/** A frozen rectangle in host pixels. */
function zone(x, y, width, height) {
  return Object.freeze({ x, y, width, height });
}

/** A frozen bowl zone: origin, cell size, and the pixel extent it covers. */
function boardZone(x, y, cell) {
  return Object.freeze({ x, y, cell, width: cell * COLS, height: cell * ROWS });
}

/**
 * The frame geometry for a host box. The backing scale is the device pixel
 * ratio capped at two, so a 960x640 host at DPR 3 backs onto 1920x1280. Above
 * 600px the bowl is centred with a score rail on the left and a preview rail
 * on the right; below it the bowl sits on the left and the HUD column on the
 * right carries a 3x2 pad grid of 44px targets underneath. A host with no
 * size at all yields cell 0 and no pads, which the painter treats as an empty
 * frame.
 * @param {number} width host width in CSS pixels
 * @param {number} height host height in CSS pixels
 * @param {number} dpr device pixel ratio
 * @returns {{ width: number, height: number, scale: number, backingWidth: number,
 *   backingHeight: number, mode: string, board: object, hud: object,
 *   previews: object, pads: object | null }}
 */
export function layout(width, height, dpr) {
  const scale = Number.isFinite(dpr) && dpr > 0 ? Math.min(2, dpr) : 1;
  const w = Math.max(0, Math.round(Number(width) || 0));
  const h = Math.max(0, Math.round(Number(height) || 0));
  const backing = Object.freeze({
    width: Math.round(w * scale),
    height: Math.round(h * scale),
  });

  if (w === 0 || h === 0) {
    return Object.freeze({
      width: w,
      height: h,
      scale,
      backingWidth: backing.width,
      backingHeight: backing.height,
      mode: 'empty',
      board: boardZone(0, 0, 0),
      hud: zone(0, 0, 0, 0),
      previews: zone(0, 0, 0, 0),
      pads: null,
    });
  }

  const freeHeight = h - 2 * MARGIN;

  if (w < NARROW) {
    // Compact: bowl left, HUD right, pad grid under the HUD.
    const gridWidth = PAD_COLUMNS * MIN_TOUCH + (PAD_COLUMNS - 1) * PAD_GAP;
    const gridHeight = PAD_ROWS * MIN_TOUCH + (PAD_ROWS - 1) * PAD_GAP;
    const sideX = w - MARGIN - gridWidth;
    const padsY = h - MARGIN - gridHeight;
    // The right column, above the pads, splits into a preview strip and the
    // readouts under it.
    const column = Math.max(0, padsY - MARGIN - GUTTER);
    const strip = Math.min(column, 40, Math.max(26, column - 50 - GUTTER));
    // Leave a readable message column between the ceramic rim and HUD.
    const messageWidth = 54;
    // A host too small for even one cell yields 0, and the painter skips it.
    const cell = Math.max(
      0,
      Math.floor(Math.min((sideX - 2 * GUTTER - messageWidth - MARGIN) / COLS, freeHeight / ROWS)),
    );
    return Object.freeze({
      width: w,
      height: h,
      scale,
      backingWidth: backing.width,
      backingHeight: backing.height,
      mode: 'compact',
      board: boardZone(MARGIN, MARGIN + Math.floor((freeHeight - cell * ROWS) / 2), cell),
      hud: zone(sideX, MARGIN + strip + GUTTER, gridWidth, Math.max(0, column - strip - GUTTER)),
      previews: zone(sideX, MARGIN, gridWidth, strip),
      pads: Object.freeze({
        x: sideX,
        y: padsY,
        size: MIN_TOUCH,
        gap: PAD_GAP,
        columns: PAD_COLUMNS,
        rows: PAD_ROWS,
      }),
    });
  }

  // Wide: bowl centred, score rail left, preview rail right.
  const rail = Math.min(220, Math.max(140, Math.round(w * 0.18)));
  const cell = Math.max(
    0,
    Math.floor(Math.min((w - 2 * (MARGIN + rail)) / COLS, freeHeight / ROWS)),
  );
  const boardX = Math.round((w - cell * COLS) / 2);
  const boardY = Math.round((h - cell * ROWS) / 2);
  const gutter = Math.min(32, boardX - rail - 4);
  return Object.freeze({
    width: w,
    height: h,
    scale,
    backingWidth: backing.width,
    backingHeight: backing.height,
    mode: 'wide',
    board: boardZone(boardX, boardY, cell),
    hud: zone(boardX - gutter - rail, boardY, rail, cell * ROWS),
    previews: zone(w - boardX + gutter, boardY, rail, Math.min(108, cell * ROWS)),
    pads: null,
  });
}

/**
 * The occupied cells of a pose as absolute board pairs.
 * @param {{ id: number, x: number, y: number, rotation: number }} pose
 * @returns {number[][]}
 */
function absoluteCells(pose) {
  return MASKS[pose.id].orientations[pose.rotation].cells.map(
    ([cx, cy]) => [pose.x + cx, pose.y + cy],
  );
}

/**
 * One preview entry: the letter, its piece, its glaze and its unturned mask.
 * @param {string} letter a feed letter
 * @returns {{ letter: string, id: number, name: string, glaze: string,
 *   width: number, height: number, cells: number[][] }}
 */
function previewOf(letter) {
  const id = ID_OF[letter];
  const orientation = MASKS[id].orientations[0];
  return {
    letter,
    id,
    name: MASKS[id].name,
    glaze: PALETTE.glaze[id],
    width: orientation.width,
    height: orientation.height,
    cells: orientation.cells.map(([cx, cy]) => [cx, cy]),
  };
}

/**
 * Draw data for one frame, read from two run snapshots. Nothing here writes:
 * the boards, the feed and every counter are copied out, never mutated, so
 * the same snapshots can be painted as often as the host likes. The active
 * piece carries the landing outline its ghost would trace, and each chip
 * carries the row it came from — the row above whenever the previous board
 * left that cell empty — so the painter can slide it home over a settle
 * without the rules knowing anything about it.
 * @param {object|null} previous the state before the current tick, if any
 * @param {object} current the state to draw
 * @returns {{ sockets: number[][], chips: object[], active: object|null,
 *   ghost: object|null, previews: object[], marks: object[], phase: string,
 *   remaining: number, level: number, seams: number, score: number,
 *   best: number, chain: number }}
 */
export function scene(previous, current) {
  const board = current.board;
  const before = previous && previous.board ? previous.board : null;

  const chips = [];
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const id = board[COLS * y + x];
      if (id === 0) continue;
      // A settle generation drops a chip exactly one row, and only into a
      // cell that was empty: an occupied cell before means the chip stayed.
      const settled = before === null || before[COLS * y + x] !== 0;
      chips.push({
        x,
        y,
        id,
        glaze: PALETTE.glaze[id],
        fromY: settled ? y : y - 1,
        moved: !settled,
      });
    }
  }

  const active = current.active === null || current.active === undefined
    ? null
    : {
      id: current.active.id,
      name: MASKS[current.active.id].name,
      glaze: PALETTE.glaze[current.active.id],
      x: current.active.x,
      y: current.active.y,
      rotation: current.active.rotation,
      cells: absoluteCells(current.active),
    };

  const ghost = active === null
    ? null
    : (() => {
      const landed = landing(board, current.active);
      return {
        id: landed.id,
        x: landed.x,
        y: landed.y,
        glaze: PALETTE.glaze[landed.id],
        cells: absoluteCells(landed),
      };
    })();

  const marks = current.marked.map((y) => {
    const [lo, hi] = span(y);
    return { y, lo, hi, cells: hi - lo + 1 };
  });

  return {
    sockets: SOCKETS,
    chips,
    active,
    ghost,
    previews: current.feed.slice(0, 2).split('').map(previewOf),
    marks,
    phase: current.phase,
    remaining: current.remaining,
    level: current.level,
    seams: current.seams,
    score: current.score,
    // Best lives in storage, never in the run state; the host may hand it
    // over on the snapshot for the readout, and a frame without one reads 0.
    best: Number.isFinite(current.best) ? current.best : 0,
    chain: current.wave,
  };
}

/**
 * One glazed tile: the glaze, a lighter facet along the top and a softer one
 * down the left, dark grout, and an incised tally of one stroke per glaze id
 * cut into the surface.
 */
function paintTile(ctx, x, y, size, glaze, id) {
  const edge = Math.max(0.5, size * 0.05);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + edge, y + edge, size - edge * 2, size - edge * 2, size * 0.16);
  ctx.clip();
  ctx.fillStyle = glaze;
  ctx.fillRect(x, y, size, size);
  const facet = Math.max(1, Math.round(size * 0.18));
  ctx.fillStyle = FACET_TOP;
  ctx.fillRect(x, y, size, facet);
  ctx.fillStyle = FACET_LEFT;
  ctx.fillRect(x, y, facet, size);
  ctx.restore();
  // The current path survives restore, so the grout follows the same rim.
  ctx.strokeStyle = PALETTE.grout;
  ctx.lineWidth = 1;
  ctx.stroke();

  const inset = size * 0.32;
  const reach = size - inset * 2;
  ctx.strokeStyle = INCISE;
  ctx.lineWidth = Math.max(1, size * 0.09);
  ctx.beginPath();
  for (let n = 0; n < id; n += 1) {
    const across = id === 1 ? 0.5 : n / (id - 1);
    const nx = x + inset + reach * across;
    ctx.moveTo(nx, y + inset);
    ctx.lineTo(nx, y + size - inset);
  }
  ctx.stroke();
}

/** The bowl frame: ceramic edge, two brass studs, and the gold hairline. */
function paintFrame(ctx, box) {
  const b = box.board;
  ctx.strokeStyle = PALETTE.frame;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.rect(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
  ctx.stroke();

  const stud = Math.max(2, Math.round(b.cell * 0.2));
  const top = b.y - 4;
  const west = b.x - 4;
  const east = b.x + b.width + 4;
  ctx.fillStyle = PALETTE.brass;
  ctx.beginPath();
  ctx.arc(west, top, stud, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(east, top, stud, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = PALETTE.gold;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(west, top);
  ctx.lineTo(east, top);
  ctx.stroke();
}

/** The dotted outline the active piece will settle into. */
function paintGhost(ctx, ghost, box) {
  const b = box.board;
  ctx.setLineDash(GHOST_DASH);
  ctx.strokeStyle = PALETTE.ghost;
  ctx.lineWidth = b.cell >= 20 ? 2 : 1;
  for (const [x, y] of ghost.cells) {
    ctx.beginPath();
    ctx.rect(b.x + x * b.cell, b.y + y * b.cell, b.cell, b.cell);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/**
 * The marked spans, gold and whole: swept part way across the row while the
 * crack runs, and held full when motion is reduced or the phase has moved on.
 */
function paintMarks(ctx, marks, box, sweep) {
  const b = box.board;
  ctx.strokeStyle = PALETTE.gold;
  ctx.lineWidth = 2;
  for (const mark of marks) {
    const width = mark.cells * b.cell * sweep;
    ctx.beginPath();
    ctx.rect(b.x + mark.lo * b.cell, b.y + mark.y * b.cell, width, b.cell);
    ctx.stroke();
  }
}

/** The two previews, side by side, each a small unturned mask on a panel. */
function paintPreviews(ctx, previews, box) {
  const p = box.previews;
  if (previews.length === 0 || p.width <= 0 || p.height <= 0) return;
  const caption = p.height >= 76 ? 24 : 0;
  const gap = 6;
  const cardWidth = Math.floor((p.width - gap) / 2);
  const cell = Math.max(
    1,
    Math.floor(Math.min((cardWidth - 8) / 3, (p.height - caption - 8) / 3)),
  );
  previews.forEach((preview, index) => {
    const x = p.x + index * (cardWidth + gap);
    ctx.fillStyle = PALETTE.panel;
    ctx.fillRect(x, p.y, cardWidth, p.height);
    if (caption) {
      text(ctx, index ? 'THEN' : 'NEXT', x + 8, p.y + 7, cardWidth - 16, 12, index ? PALETTE.text : PALETTE.gold);
    }
    const ox = x + Math.floor((cardWidth - preview.width * cell) / 2);
    const oy = p.y + Math.floor((p.height + caption - preview.height * cell) / 2);
    for (const [cx, cy] of preview.cells) {
      paintTile(ctx, ox + cx * cell, oy + cy * cell, cell, preview.glaze, preview.id);
    }
  });
}

function text(ctx, value, x, y, width, size, color = PALETTE.text) {
  ctx.fillStyle = color;
  ctx.font = `bold ${size}px ui-monospace, monospace`;
  ctx.textBaseline = 'top';
  ctx.fillText(String(value), x, y, width);
}

function paintHud(ctx, box, data) {
  const { hud, previews } = box;
  const {x, y, width, height} = hud;
  if (width <= 0 || height < 12) return;
  const chain = '×' + Math.max(1, data.chain);
  const gold = PALETTE.gold;
  const muted = PALETTE.glaze[5];
  if (box.mode === 'wide') {
    const top = previews.y + previews.height + 16;
    text(ctx, 'CHAIN', previews.x, top, previews.width, 13, muted);
    text(ctx, chain, previews.x, top + 17, previews.width, 21, gold);
  }
  if (height < 240) {
    // Reserve the bottom row for the three short counters. Keep long scores
    // on their own rows so an extra digit never moves the pad grid.
    const line = Math.min(26, Math.floor(height / 3));
    const size = Math.min(18, line - 2);
    if (line < 12) {
      text(ctx, data.score, x, y, width, 11, gold);
      return;
    }
    text(ctx, 'SCORE', x, y + 1, 42, 12, gold);
    text(ctx, data.score, x + 46, y, width - 46, size, gold);
    text(ctx, 'BEST', x, y + line, 42, 12, muted);
    text(ctx, data.best, x + 46, y + line, width - 46, Math.min(size, 14));
    text(ctx, 'LV ' + data.level, x, y + 2 * line, 38, 11);
    text(ctx, 'SEAMS ' + data.seams, x + 42, y + 2 * line, 68, 11);
    if (box.pads) text(ctx, chain, x + 114, y + 2 * line, width - 114, 11, gold);
    return;
  }

  const step = Math.min(64, Math.floor(height / 5));
  ctx.fillStyle = PALETTE.frame;
  ctx.fillRect(x, y + step * 2, width, 1);
  const values = [data.score, data.best, data.level, data.seams, chain];
  const labels = ['SCORE', 'BEST', 'LEVEL', 'SEAMS'];
  if (box.pads) labels.push('CHAIN');
  labels.forEach((label, i) => {
    const top = y + i * step + (i >= 2 ? 6 : 0);
    text(ctx, label, x, top, width, 13, i ? muted : gold);
    text(ctx, values[i], x, top + 17, width, i ? 21 : Math.min(32, step - 18), i ? PALETTE.text : gold);
  });
}

/**
 * Paint one frame. The context is set to the backing scale, the ground is
 * cleared, and the bowl, its chips, the ghost, the seam marks, the previews
 * and the readouts go down in that order. The crack sweep runs across its
 * twelve ticks and the settle chips slide across their five, both nudged
 * along by the fraction of the current tick already spent; reduced motion
 * holds both at the end state. A context without the drawing methods, a
 * scene-less call, or a layout with no room all return without touching the
 * canvas — checked against the full list of methods the painter uses, so a
 * partial stand-in is skipped rather than called into.
 * @param {CanvasRenderingContext2D|null} ctx
 * @param {object|null} data draw data from scene()
 * @param {object} box a layout
 * @param {number} [fraction] how far into the current tick we are, 0..1
 * @param {boolean} [reduced] hold the end state instead of animating
 * @returns {void}
 */
export function draw(ctx, data, box, fraction = 0, reduced = false) {
  if (!paintable(ctx)) return;
  const b = box && box.board ? box.board : null;
  if (!data || !b || !(b.cell > 0) || !(box.width > 0) || !(box.height > 0)) return;

  const t = clamp01(Number.isFinite(fraction) ? fraction : 0);
  const sweep = reduced || data.phase !== 'crack' || data.remaining <= 0
    ? 1
    : clamp01((CRACK_TICKS - data.remaining + t) / CRACK_TICKS);
  const settle = reduced || data.phase !== 'settle'
    ? 1
    : clamp01((SETTLE_TICKS - data.remaining + t) / SETTLE_TICKS);

  ctx.setTransform(box.scale, 0, 0, box.scale, 0, 0);
  ctx.fillStyle = PALETTE.ground;
  ctx.fillRect(0, 0, box.width, box.height);

  paintFrame(ctx, box);

  ctx.fillStyle = PALETTE.socket;
  const gap = 1;
  for (const [x, y] of data.sockets) {
    ctx.fillRect(b.x + x * b.cell, b.y + y * b.cell, b.cell - gap, b.cell - gap);
  }

  for (const chip of data.chips) {
    const row = chip.fromY + (chip.y - chip.fromY) * settle;
    paintTile(ctx, b.x + chip.x * b.cell, b.y + row * b.cell, b.cell, chip.glaze, chip.id);
  }

  if (data.ghost !== null) paintGhost(ctx, data.ghost, box);
  if (data.active !== null) {
    for (const [x, y] of data.active.cells) {
      paintTile(ctx, b.x + x * b.cell, b.y + y * b.cell, b.cell, data.active.glaze, data.active.id);
    }
  }

  paintMarks(ctx, data.marks, box, sweep);
  paintPreviews(ctx, data.previews, box);
  paintHud(ctx, box, data);
}