import { describe, expect, it } from 'vitest';
import { MASKS, span, fits, turn, landing } from '../src/games/cascade/rules.js';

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