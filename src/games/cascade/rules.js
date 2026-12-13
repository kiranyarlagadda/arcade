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