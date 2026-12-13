// The cascade well: nine columns wide, seventeen rows deep, with the bottom
// two rows chamfered like a funnel. Pure data and pure functions, no DOM, no
// dependencies; the renderer and the game loop that come later only ask three
// things of a piece: does it fit, may it turn, where does it settle.
//
// The board is 153 bytes, row-major at 9y + x, with x in 0..8 and y in 0..16.
// Zero is empty; anything else is filled. Below row 14 the walls cut in: row
// y admits x from inset to 8 - inset, inset = max(0, y - 14), so row 15 keeps
// x 1..7 and row 16 only x 2..6. Those cutout sockets are invalid: they stay
// zero forever and no piece may ever occupy one. Rows outside 0..16 are
// rejected before the inset is computed, so a negative y cannot slip through
// a zero inset.
//
// Five masks are parsed once from ASCII into local occupied pairs plus width
// and height. A piece is { id, x, y, rotation }; its mask is the base mask
// turned clockwise `rotation` times, (x, y) -> (h - 1 - y, x), swapping width
// and height on every turn. The mask is never trimmed around obstacles: the
// turn maps the full bounding box onto the full new one, so all four
// orientations stay aligned with the piece origin.
//
// A turn that would jam tries wall kicks, dx 0, -1, 1, -2, 2 in that order
// with y unchanged, and takes the first offset that fits. When none fits, the
// original piece comes back untouched. Landing walks the piece down one legal
// row per probe until the next row down fails.
//
// A falling tick runs its ordered commands against a copy of the active piece
// — shifts that try and ignore a blocked move, turns with kicks, and a slam
// that lands for 2 points a row and ends the tick at once — then lets the
// fall counter grow: every 3 ticks while the drop key is held, otherwise
// every period of 50 − 4×(level−1), plus 20 for slow, one row per firing,
// 1 point only while held. Grounded counts consecutive ticks whose final
// pose is blocked below, and the 35th one locks the piece. Nothing is ever
// stamped by a tick; the board is only read.
//
// Pieces arrive from a feed: a string of letters over B, E, W, P, F. A fresh
// well opens BEF, and admitting a piece draws the head; whenever fewer than
// two letters remain, one fresh bag — BBEEWPF, Fisher-Yates shuffled — is
// appended. The shuffle runs the same linear congruential generator the
// synthesised sound uses, advanced before every swap, and the state carries
// the running seed, so a restart replays the same opening. Admission is
// strict: the piece spawns centred at the top, rotation zero, and if that
// position does not fit the run is over — no stamping, no rescue shifts.
//
// A lock stamps the settled mask into a copy of the well, counts the piece
// once and zeroes the wave. Full playable rows are then marked and the run
// enters crack at twelve; each tick spends one, and only the tick that
// empties the timer pays: level times the wave times ten per playable cell
// across the batch plus forty per marked row squared joins the score, one
// seam per row joins the count, the batch is erased whole and the run
// settles at five. Without a full row the next piece simply spawns and
// every bridge stays fused.
//
// The settle mirrors the crack: five ticks of timer, then one drop
// generation. Every chip is rebuilt into a second buffer read from the old
// board, falling exactly one row when the cell below is playable and empty,
// so freed space is never reused within a generation and chips far from the
// fracture drop like any other. A full row in the new board marks the batch
// and re-enters the crack at twelve; movement alone parks the settle at
// five again; a generation with neither rolls the level — one step per six
// seams, capped at ten — and spawns the next piece.
//
// One public reducer ties the phases together: step dispatches solely on the
// entry phase — fall runs a falling tick and locks when it asks, crack and
// settle run with their inputs unheard, over is absorbing — and every phase
// hands back fresh copies, so snapshots saved earlier keep their bytes. The
// pieces and seams counters are the unique lock and batch signals, and the
// wave rides through the spawn until the next lock zeroes it.

export const COLS = 9;
export const ROWS = 17;
export const BOARD_BYTES = COLS * ROWS; // 153, row-major at 9y + x

// Rows 15 and 16 are chamfered: each one loses a column at both ends.
const INSET_BASE = 14;

/**
 * The five masks, frozen at load. Ids 1..5 are B, E, W, P, F; each carries
 * its four clockwise orientations, derived once so nothing recomputes them
 * mid-game and nothing can mutate them afterwards.
 */
// One string per mask row, slashes broken out: parseRows reads the array
// position as the row's y, so a joined string would parse as a single row.
const MASK_SOURCE = Object.freeze([
  Object.freeze({ id: 1, name: 'B', rows: Object.freeze(['###']) }),
  Object.freeze({ id: 2, name: 'E', rows: Object.freeze(['#.', '##']) }),
  Object.freeze({ id: 3, name: 'W', rows: Object.freeze(['.##', '##.', '#..']) }),
  Object.freeze({ id: 4, name: 'P', rows: Object.freeze(['##', '##', '#.']) }),
  Object.freeze({ id: 5, name: 'F', rows: Object.freeze(['###', '.#.', '.#.']) }),
]);

/** Parse ASCII mask rows into occupied local pairs plus width and height. */
function parseRows(rows) {
  const cells = [];
  let width = 0;
  rows.forEach((row, y) => {
    width = Math.max(width, row.length);
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === '#') cells.push(Object.freeze([x, y]));
    }
  });
  return { cells: Object.freeze(cells), width, height: rows.length };
}

/** One clockwise turn: (x, y) -> (h - 1 - y, x); width and height swap. */
function rotate(cells, height) {
  return cells.map(([x, y]) => Object.freeze([height - 1 - y, x]));
}

/** The four clockwise orientations of a parsed mask, never trimmed. */
function buildOrientations(base) {
  const orientations = [];
  let cells = base.cells;
  let width = base.width;
  let height = base.height;
  for (let k = 0; k < 4; k += 1) {
    orientations.push(Object.freeze({ cells: Object.freeze(cells), width, height }));
    cells = rotate(cells, height);
    const swapped = height;
    height = width;
    width = swapped;
  }
  return Object.freeze(orientations);
}

/**
 * Mask data for every piece, keyed by id: name plus the four orientations,
 * each an immutable list of occupied [x, y] pairs with its width and height.
 */
export const MASKS = Object.freeze(
  Object.fromEntries(MASK_SOURCE.map(({ id, name, rows }) => [
    id,
    Object.freeze({ id, name, orientations: buildOrientations(parseRows(rows)) }),
  ])),
);

/** The occupied local pairs of a piece's current orientation. */
function cellsOf(piece) {
  return MASKS[piece.id].orientations[piece.rotation].cells;
}

/**
 * The x span of row y as an inclusive [lo, hi] pair, or null when the row is
 * off the board. The row check comes before the inset: a negative y would
 * otherwise compute inset 0 and pass every x.
 * @param {number} y
 * @returns {[number, number] | null}
 */
export function span(y) {
  if (y < 0 || y > ROWS - 1) return null;
  const inset = Math.max(0, y - INSET_BASE);
  return [inset, COLS - 1 - inset];
}

/**
 * Whether the piece sits legally on the board: every occupied cell on a real
 * row, inside that row's x span, over an empty byte. Cutout sockets read
 * zero and still collide.
 * @param {Uint8Array} board 153 bytes, row-major at 9y + x
 * @param {{ id: number, x: number, y: number, rotation: number }} piece
 * @returns {boolean}
 */
export function fits(board, piece) {
  for (const [cx, cy] of cellsOf(piece)) {
    const x = piece.x + cx;
    const y = piece.y + cy;
    const row = span(y);
    if (row === null) return false;
    if (x < row[0] || x > row[1]) return false;
    if (board[COLS * y + x] !== 0) return false;
  }
  return true;
}

// Kick offsets tried after a turn, in order: hold, nudge west, nudge east,
// then further out the same way.
const KICKS = Object.freeze([0, -1, 1, -2, 2]);

/**
 * One clockwise turn with wall kicks. The rotated mask is tried at dx 0, -1,
 * 1, -2, 2 with y unchanged; the first offset that fits wins. When no offset
 * fits, the original piece is returned untouched, the same object.
 * @param {Uint8Array} board
 * @param {{ id: number, x: number, y: number, rotation: number }} piece
 * @returns {{ id: number, x: number, y: number, rotation: number }}
 */
export function turn(board, piece) {
  const rotation = (piece.rotation + 1) % 4;
  for (const dx of KICKS) {
    const candidate = { id: piece.id, x: piece.x + dx, y: piece.y, rotation };
    if (fits(board, candidate)) return candidate;
  }
  return piece;
}

/**
 * Drop the piece one legal row per probe until the row below fails, and
 * return the settled piece. The input piece is not touched.
 * @param {Uint8Array} board
 * @param {{ id: number, x: number, y: number, rotation: number }} piece
 * @returns {{ id: number, x: number, y: number, rotation: number }}
 */
export function landing(board, piece) {
  let y = piece.y;
  while (fits(board, { id: piece.id, x: piece.x, y: y + 1, rotation: piece.rotation })) {
    y += 1;
  }
  return { id: piece.id, x: piece.x, y, rotation: piece.rotation };
}

/**
 * Ticks between falls at a level: 50 minus 4 for each level past the first,
 * plus 20 when the pace is slow. Level 1 on kiln is 50; level 1 on slow is 70.
 * @param {number} level
 * @param {string} pace
 * @returns {number}
 */
export function period(level, pace) {
  return 50 - 4 * (level - 1) + (pace === 'slow' ? 20 : 0);
}

/**
 * One falling tick. The commands — an ordered list of left, right, turn and
 * slam, with down meaning the drop key is held this tick — run against a
 * copy of the active piece: shifts try and ignore a blocked move, turns use
 * the wall kicks, and slam lands at the current pose for 2 points a row and
 * ends the tick at once with lock true; down is never a move of its own.
 * After the commands the fall counter grows by one, and at 3 while held or
 * at the period otherwise it resets and the piece drops one legal row,
 * earning 1 point only while held — one descent per tick at most, however
 * long the counter has run. Grounded then counts consecutive ticks whose
 * final pose is blocked below, and lock arrives at 35. Nothing is stamped:
 * the board is only read. Outside the fall phase, or without an active
 * piece, the tick is a no-op that hands the state back untouched.
 * @param {object} state the run state
 * @param {string[]} [actions] ordered commands for this tick
 * @returns {{ state: object, lock: boolean }}
 */
export function fallTick(state, actions = []) {
  if (state.phase !== 'fall' || state.active === null) return { state, lock: false };

  const board = state.board;
  const soft = actions.includes('down');
  let active = { ...state.active };
  let score = state.score;

  for (const command of actions) {
    if (command === 'slam') {
      const landed = landing(board, active);
      score += 2 * (landed.y - active.y);
      return { state: { ...state, active: landed, score }, lock: true };
    }
    if (command === 'left' || command === 'right') {
      const shifted = { ...active, x: active.x + (command === 'left' ? -1 : 1) };
      if (fits(board, shifted)) active = shifted;
    } else if (command === 'turn') {
      active = turn(board, active);
    }
    // down is the held-key flag read after the loop, never a manual move.
  }

  let fall = state.fall + 1;
  if (fall >= (soft ? 3 : period(state.level, state.pace))) {
    fall = 0;
    const below = { ...active, y: active.y + 1 };
    if (fits(board, below)) {
      active = below;
      if (soft) score += 1;
    }
  }

  // A fresh run seeds grounded false; the counter reads that as zero.
  const grounded = fits(board, { ...active, y: active.y + 1 })
    ? 0
    : Number(state.grounded || 0) + 1;
  return { state: { ...state, active, fall, grounded, score }, lock: grounded >= 35 };
}

/**
 * The rows the board holds completely full, ascending: a row counts only
 * when every cell of its playable span is filled, so the chamfered sockets
 * never hold a row back.
 * @param {Uint8Array} board 153 bytes, row-major at 9y + x
 * @returns {number[]} the full row indices, ascending
 */
export function fullRows(board) {
  const full = [];
  for (let y = 0; y < ROWS; y += 1) {
    const [lo, hi] = span(y);
    let filled = true;
    for (let x = lo; x <= hi; x += 1) {
      if (board[COLS * y + x] === 0) {
        filled = false;
        break;
      }
    }
    if (filled) full.push(y);
  }
  return full;
}

/**
 * Lock the active piece: stamp its final mask into a copy of the board,
 * count the piece once, clear the active and zero the wave, then scan the
 * playable spans ascending. Without a full row the next piece simply spawns
 * and every bridge stays fused; otherwise every full row is stored and the
 * run enters crack at twelve, the timer never decremented on entry. A lock
 * that loses on its own spawn still keeps the stamped bytes, the points and
 * the counted piece. Returns a new state; the input is not touched.
 * @param {object} state the run state
 * @returns {object} the next run state
 */
export function lock(state) {
  const stamped = new Uint8Array(state.board);
  for (const [cx, cy] of cellsOf(state.active)) {
    stamped[COLS * (state.active.y + cy) + state.active.x + cx] = state.active.id;
  }
  const locked = {
    ...state,
    board: stamped,
    pieces: state.pieces + 1,
    active: null,
    wave: 0,
  };
  const full = fullRows(stamped);
  if (full.length === 0) return spawn(locked);
  return { ...locked, marked: full, remaining: 12, phase: 'crack' };
}

/**
 * One crack tick: the timer decrements once and nothing else moves. Only
 * the tick that empties the timer fires the batch: the wave grows by one,
 * the marked rows are counted along with the playable cells across them,
 * the level times the wave times ten per cell plus forty per marked row
 * squared joins the score, one seam per marked row joins the count,
 * maxChain follows the wave, the batch is erased whole, the marks clear
 * and the run settles at five. The level is never touched here.
 * @param {object} state the run state
 * @returns {object} the next run state
 */
export function crackTick(state) {
  const remaining = state.remaining - 1;
  if (remaining > 0) return { ...state, remaining };

  const wave = state.wave + 1;
  const marked = state.marked;
  const rows = marked.length;
  let cells = 0;
  for (const y of marked) {
    const [lo, hi] = span(y);
    cells += hi - lo + 1;
  }
  const cleared = new Uint8Array(state.board);
  for (const y of marked) {
    for (let x = 0; x < COLS; x += 1) cleared[COLS * y + x] = 0;
  }
  return {
    ...state,
    board: cleared,
    wave,
    score: state.score + state.level * wave * (10 * cells + 40 * rows * rows),
    seams: state.seams + rows,
    maxChain: Math.max(state.maxChain, wave),
    marked: [],
    remaining: 5,
    phase: 'settle',
  };
}

/**
 * The level a seam count rolls to: one step for every six seams, never
 * past ten. Seams 0..5 sit at level 1, 6..11 at level 2, and so on up to
 * the cap at 54.
 * @param {number} seams
 * @returns {number}
 */
export function levelFor(seams) {
  return Math.min(10, 1 + Math.floor(seams / 6));
}

/**
 * One settle tick: the timer decrements once, and only the tick that empties
 * it runs the drop generation. Every occupied cell is rebuilt into a fresh
 * board read from the old one — a chip drops exactly one row when the cell
 * below is playable and empty — so a chip can never follow space another
 * chip just freed, and chips far from the fracture drop like any other. The
 * new board decides the phase: any full row marks the batch and re-enters
 * the crack at twelve, movement alone parks the settle at five again, and a
 * generation with neither rolls the level and spawns. Outside the settle
 * phase the tick is a no-op that hands the state back untouched.
 * @param {object} state the run state
 * @returns {object} the next run state
 */
export function settleTick(state) {
  if (state.phase !== 'settle') return state;

  const remaining = state.remaining - 1;
  if (remaining > 0) return { ...state, remaining };

  const old = state.board;
  const next = new Uint8Array(BOARD_BYTES);
  let moved = false;
  for (let y = 0; y < ROWS; y += 1) {
    const [lo, hi] = span(y);
    for (let x = lo; x <= hi; x += 1) {
      const chip = old[COLS * y + x];
      if (chip === 0) continue;
      const below = span(y + 1);
      const drop = below !== null && x >= below[0] && x <= below[1]
        && old[COLS * (y + 1) + x] === 0;
      next[COLS * (y + (drop ? 1 : 0)) + x] = chip;
      if (drop) moved = true;
    }
  }

  const full = fullRows(next);
  if (full.length > 0) {
    return { ...state, board: next, marked: full, remaining: 12, phase: 'crack' };
  }
  if (moved) {
    return { ...state, board: next, remaining: 5, phase: 'settle' };
  }
  return spawn({ ...state, board: next, level: levelFor(state.seams) });
}

// The opening feed and the bag appended whenever the feed runs short.
const FEED_START = 'BEF';
const BAG = 'BBEEWPF';

// The LCG pair the synthesised sound uses, same constants, same order.
const LCG_MULT = 1664525;
const LCG_INC = 1013904223;
const LCG_MOD = 4294967296; // 2^32

// The nine E bytes a fresh well starts with, all inside the funnel the
// cutouts leave: one on row 14, four on row 15, four on row 16.
const FLOOR_E = Object.freeze([
  Object.freeze([2, 14]),
  Object.freeze([1, 15]), Object.freeze([2, 15]), Object.freeze([6, 15]), Object.freeze([7, 15]),
  Object.freeze([3, 16]), Object.freeze([4, 16]), Object.freeze([5, 16]), Object.freeze([6, 16]),
]);

/** The E mask's id, so the floor bytes say E without spelling out a 2. */
const E_ID = MASKS[2].id;

/** Piece id by feed letter, read off MASKS so the ids live in one place. */
const ID_BY_LETTER = Object.freeze(
  Object.fromEntries(Object.values(MASKS).map((mask) => [mask.name, mask.id])),
);

/**
 * Normalise run params. Pace is kiln unless it is slow; the seed becomes an
 * integer in 1..9999 — anything non-finite falls back to 1, then the value
 * is clamped and truncated. Audio stays outside the rules entirely: nothing
 * here reads or writes sound.
 * @param {{ pace?: string, seed?: number }} [params]
 * @returns {{ pace: string, seed: number }}
 */
export function normalize(params = {}) {
  const seed = Number.isFinite(params.seed) ? params.seed : 1;
  return {
    pace: params.pace === 'slow' ? 'slow' : 'kiln',
    seed: Math.trunc(Math.min(9999, Math.max(1, seed))),
  };
}

/**
 * One fresh bag, Fisher-Yates shuffled with the kiln LCG: the seed advances
 * before every swap, and i counts down from the last index to 1, swapping
 * with floor((i+1)·s / 2^32). Returns the shuffled bag and the final seed.
 * @param {number} s the running seed
 * @returns {[string, number]} the new bag and the final s
 */
export function shuffle(s) {
  const bag = BAG.split('');
  let seed = s;
  for (let i = bag.length - 1; i >= 1; i -= 1) {
    seed = (Math.imul(LCG_MULT, seed) + LCG_INC) >>> 0;
    const j = Math.floor(((i + 1) * seed) / LCG_MOD);
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return [bag.join(''), seed];
}

/**
 * Admit the next piece: draw the feed head, and when fewer than two letters
 * remain, append one fresh shuffled bag and carry its final seed. The piece
 * spawns centred at the top, rotation zero, with fall and grounded reset.
 * Admission checks only the occupied mask cells; if the spawn position is
 * illegal the run ends — phase over, active null — with no stamping and no
 * rescue shifts. Returns a new state; the input is not touched.
 * @param {object} state the run state
 * @returns {object} the next run state
 */
export function spawn(state) {
  const [letter, ...rest] = state.feed;
  let feed = rest.join('');
  let seed = state.seed;
  if (feed.length < 2) {
    const [bag, nextSeed] = shuffle(seed);
    feed += bag;
    seed = nextSeed;
  }
  const id = ID_BY_LETTER[letter];
  const width = MASKS[id].orientations[0].width;
  const active = { id, x: Math.floor((COLS - width) / 2), y: 0, rotation: 0 };
  const next = { ...state, feed, seed, fall: 0, grounded: false };
  if (!fits(state.board, active)) return { ...next, active: null, phase: 'over' };
  return { ...next, active, phase: 'fall' };
}

/**
 * A fresh well: nine E bytes in the chamfered floor, feed BEF, the seed from
 * the normalised params, every counter zeroed, and the first piece already
 * spawned. Returns a new state.
 * @param {{ pace?: string, seed?: number }} params
 * @returns {object} the new run state
 */
export function initial(params) {
  const { pace, seed } = normalize(params);
  const cells = new Uint8Array(BOARD_BYTES);
  for (const [x, y] of FLOOR_E) cells[COLS * y + x] = E_ID;
  return spawn({
    board: cells,
    feed: FEED_START,
    seed,
    pace,
    score: 0,
    pieces: 0,
    seams: 0,
    maxChain: 0,
    wave: 0,
    fall: 0,
    grounded: false,
    remaining: 0,
    marked: [],
    level: 1,
    phase: 'fall',
    active: null,
  });
}

/**
 * The public reducer: one tick of the run, dispatched solely on the entry
 * phase. Fall runs one falling tick and locks when the tick asks for it;
 * crack and settle ignore all actions — the fracture and the drop generation
 * run with the inputs unheard, the spawn tick included — and over is
 * absorbing, handing the very same state back. Nothing is written in place:
 * every phase builds fresh objects, arrays and board copies, so the state
 * handed in and any snapshot saved earlier keep their bytes. The pieces and
 * seams counters are the unique lock and batch signals — no extra flag rides
 * along — and the wave stays put through the spawn until the next lock
 * zeroes it.
 * @param {object} state the run state
 * @param {string[]} [actions] ordered commands for this tick
 * @returns {object} the next run state
 */
export function step(state, actions = []) {
  if (state.phase === 'fall') {
    const ticked = fallTick(state, actions);
    return ticked.lock ? lock(ticked.state) : ticked.state;
  }
  if (state.phase === 'crack') return crackTick(state);
  if (state.phase === 'settle') return settleTick(state);
  // Over is absorbing: the same state comes back, untouched.
  return state;
}