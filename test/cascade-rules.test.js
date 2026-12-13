import { describe, expect, it } from 'vitest';
import {
  MASKS,
  span,
  fits,
  turn,
  landing,
  normalize,
  shuffle,
  spawn,
  initial,
} from '../src/games/cascade/rules.js';

// Hand-built boards: a fresh 153-byte well, 0 = empty, anything else = filled.
const board = () => new Uint8Array(153);
const fill = (b, x, y) => { b[9 * y + x] = 1; };
const piece = (id, x, y, rotation = 0) => ({ id, x, y, rotation });

// The mask of an orientation as ASCII lines, rebuilt from its occupied pairs.
function ascii(id, rotation) {
  const o = MASKS[id].orientations[rotation];
  const lines = [];
  for (let y = 0; y < o.height; y += 1) {
    let line = '';
    for (let x = 0; x < o.width; x += 1) {
      line += o.cells.some(([cx, cy]) => cx === x && cy === y) ? '#' : '.';
    }
    lines.push(line);
  }
  return lines.join('/');
}

describe('cascade geometry', () => {
  it('respects ceramic cutouts and ordered wall kicks', () => {
    // --- masks -------------------------------------------------------------
    // Counts for B, E, W, P, F.
    expect(Object.values(MASKS).map((m) => m.orientations[0].cells.length)).toEqual([3, 3, 5, 5, 5]);

    const empty = board();

    // One clockwise turn, read off the derived orientations.
    expect(ascii(2, 1)).toBe('##/#.');
    expect(ascii(3, 1)).toBe('##./.##/..#');
    expect(ascii(4, 1)).toBe('###/.##');
    expect(ascii(5, 1)).toBe('..#/###/..#');

    // Four turns restore each mask, at the same origin on an empty board.
    for (const id of [1, 2, 3, 4, 5]) {
      let p = piece(id, 3, 4);
      for (let k = 0; k < 4; k += 1) p = turn(empty, p);
      expect(p.id).toBe(id);
      expect(p.x).toBe(3);
      expect(p.y).toBe(4);
      expect(p.rotation).toBe(0);
      expect(ascii(id, p.rotation)).toBe(ascii(id, 0));
    }

    // --- ordered wall kicks --------------------------------------------------
    // Vertical B against the east wall: 0, -1 and +1 run off the board, -2 frees it.
    // Rotation is zero-based: one clockwise turn of rotation 1 lands on rotation 2.
    const verticalB = piece(1, 8, 4, 1);
    expect(fits(empty, verticalB)).toBe(true);
    const turned = turn(empty, verticalB);
    expect(turned.rotation).toBe(2);
    expect(turned.x).toBe(6);
    expect(turned.y).toBe(4);
    expect(ascii(1, turned.rotation)).toBe('###');

    // Same turn with (7,4) filled: no kick in the order survives, the piece stands.
    const walled = board();
    fill(walled, 7, 4);
    const stuck = turn(walled, verticalB);
    expect(stuck).toBe(verticalB);

    // --- ceramic cutouts ------------------------------------------------------
    // The well narrows below row 14: y15 keeps x 1..7, y16 only x 2..6.
    expect(span(-1)).toBe(null);
    expect(span(0)).toEqual([0, 8]);
    expect(span(14)).toEqual([0, 8]);
    expect(span(15)).toEqual([1, 7]);
    expect(span(16)).toEqual([2, 6]);
    expect(span(17)).toBe(null);

    // A cell in a cutout corner collides even though the socket reads zero.
    const cornered = board();
    expect(cornered[9 * 16 + 0]).toBe(0);
    expect(fits(cornered, piece(1, 0, 16))).toBe(false); // B on the last row, west cutout
    expect(fits(cornered, piece(1, 2, 16))).toBe(true);  // the same row, inside the funnel

    // --- landing ---------------------------------------------------------------
    // Horizontal B slides down the open west wall and stops where the cutout starts.
    expect(landing(empty, piece(1, 0, 0)).y).toBe(14);
    // Centred B rides the funnel all the way to the floor.
    expect(landing(empty, piece(1, 3, 0)).y).toBe(16);
    // One obstacle high enough to matter, and the floor below it is irrelevant.
    const perched = board();
    fill(perched, 4, 6);
    expect(landing(perched, piece(1, 3, 0)).y).toBe(5);
  });
});

describe('cascade feed and admission', () => {
  // The nine E bytes of a fresh well: one on row 14, four on row 15, four on row 16.
  const E_BYTES = [[2, 14], [1, 15], [2, 15], [6, 15], [7, 15], [3, 16], [4, 16], [5, 16], [6, 16]];

  it('normalises pace and seed and keeps audio out of the rules', () => {
    // Pace is kiln unless it is slow; anything else collapses to kiln.
    expect(normalize({ pace: 'kiln', seed: 7 })).toEqual({ pace: 'kiln', seed: 7 });
    expect(normalize({ pace: 'slow', seed: 7 })).toEqual({ pace: 'slow', seed: 7 });
    expect(normalize({ pace: 'fast', seed: 7 })).toEqual({ pace: 'kiln', seed: 7 });
    expect(normalize({})).toEqual({ pace: 'kiln', seed: 1 });

    // Seed: finite or 1, clamped to 1..9999, truncated. 1.9 is the gate's seed.
    expect(normalize({ seed: 1.9 }).seed).toBe(1);
    expect(normalize({ seed: 0 }).seed).toBe(1);
    expect(normalize({ seed: -3 }).seed).toBe(1);
    expect(normalize({ seed: 10000 }).seed).toBe(9999);
    expect(normalize({ seed: 9999.9 }).seed).toBe(9999);
    expect(normalize({ seed: Number.NaN }).seed).toBe(1);
    expect(normalize({ seed: Number.POSITIVE_INFINITY }).seed).toBe(1);
    expect(normalize({ seed: undefined }).seed).toBe(1);

    // Audio never rides along: the normalised params carry pace and seed only.
    expect(normalize({ pace: 'kiln', seed: 7, audio: 'on', sound: true })).toEqual({ pace: 'kiln', seed: 7 });
  });

  it('lays nine E bytes into the chamfered floor and zeroes the run', () => {
    const state = initial({ pace: 'kiln', seed: 1 });

    // Nine filled bytes, all of them E (id 2), exactly at the documented cells.
    const filled = [];
    for (let i = 0; i < state.board.length; i += 1) {
      if (state.board[i] !== 0) filled.push([i % 9, Math.floor(i / 9)]);
    }
    expect(filled).toEqual(E_BYTES);
    for (const [x, y] of E_BYTES) expect(state.board[9 * y + x]).toBe(2);

    // A fresh run: feed BEF less its drawn head, seed untouched, counters zeroed.
    expect(state.feed).toBe('EF');
    expect(state.seed).toBe(1);
    expect(state.score).toBe(0);
    expect(state.pieces).toBe(0);
    expect(state.seams).toBe(0);
    expect(state.maxChain).toBe(0);
    expect(state.wave).toBe(0);
    expect(state.fall).toBe(0);
    expect(state.grounded).toBe(false);
    expect(state.remaining).toBe(0);
    expect(state.marked).toEqual([]);
    expect(state.level).toBe(1);
  });

  it('draws through the prefix and admits only occupied mask cells', () => {
    // --- the gate's opening: seed 1.9 normalises to 1, B draws at (3,0) ------
    const first = initial({ seed: 1.9 });
    expect(first.pace).toBe('kiln');
    expect(first.seed).toBe(1);
    expect(first.feed).toBe('EF');
    expect(first.active).toEqual(piece(1, 3, 0)); // B, width 3, centred: floor((9-3)/2)
    expect(first.phase).toBe('fall');

    // A preview reads the feed head and nothing else: zero draws consumed.
    expect(first.feed[0]).toBe('E');
    expect(first.feed).toBe('EF');
    expect(first.seed).toBe(1);

    // --- test-only: remove active, then call spawn ---------------------------
    const withoutActive = { ...first, active: null };
    const second = spawn(withoutActive);
    expect(second.active).toEqual(piece(2, 3, 0)); // E, width 2, centred: floor((9-2)/2)
    expect(second.feed).toBe('FFEBWPEB'); // 'F' plus one fresh bag, appended at length < 2
    expect(second.seed).toBe(1587069247);
    expect(second.fall).toBe(0);
    expect(second.grounded).toBe(false);

    // The same state shuffled directly: BFWEBEP out, 1814098701 left.
    expect(shuffle(1587069247)).toEqual(['BFWEBEP', 1814098701]);

    // Restart reproduces EF: the same params draw the same opening.
    const again = initial({ seed: 1.9 });
    expect(again.feed).toBe('EF');
    expect(again.seed).toBe(1);
    expect(again.active).toEqual(piece(1, 3, 0));

    // --- admission looks only at occupied mask cells -------------------------
    // E at (3,0) occupies (3,0), (3,1), (4,1); (4,0) is bounding box, not mask.
    // One byte at (4,0): still admitted, phase fall.
    const openBox = { ...initial({ seed: 1 }), active: null, feed: 'E', board: board() };
    fill(openBox.board, 4, 0);
    const admitted = spawn(openBox);
    expect(admitted.phase).toBe('fall');
    expect(admitted.active).toEqual(piece(2, 3, 0));

    // One byte at (4,1), inside the mask: over, active null, board unchanged.
    const jammed = { ...initial({ seed: 1 }), active: null, feed: 'E', board: board() };
    fill(jammed.board, 4, 1);
    const refused = spawn(jammed);
    expect(refused.phase).toBe('over');
    expect(refused.active).toBe(null);
    expect(refused.board[9 * 1 + 4]).toBe(1); // the byte that jammed it is still there
    let count = 0;
    for (let i = 0; i < refused.board.length; i += 1) if (refused.board[i] !== 0) count += 1;
    expect(count).toBe(1); // no stamping: nothing was added to the board
  });
});