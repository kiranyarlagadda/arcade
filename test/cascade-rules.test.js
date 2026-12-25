// @vitest-environment node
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
  period,
  fallTick,
  fullRows,
  lock,
  crackTick,
  settleTick,
  levelFor,
  step,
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

describe('cascade fall tick', () => {
  // A run state pinned to a hand-set pose on a clean well: initial() supplies
  // the run shape, the board is emptied, and every counter is set by hand.
  const falling = (active, patch = {}) => ({
    ...initial({ seed: 1 }),
    board: board(),
    active,
    fall: 0,
    grounded: 0,
    score: 0,
    ...patch,
  });

  it('spaces the fall by level and pace', () => {
    // 50 minus 4 per level past the first, plus 20 for slow.
    expect(period(1, 'kiln')).toBe(50);
    expect(period(1, 'slow')).toBe(70);
    expect(period(2, 'kiln')).toBe(46);
    expect(period(5, 'kiln')).toBe(34);
    expect(period(10, 'kiln')).toBe(14);
    expect(period(3, 'slow')).toBe(62);
    expect(period(1, 'fast')).toBe(50); // anything but slow rides kiln
  });

  it('arbitrates slam gravity and the last grounded tick', () => {
    // --- slam ends the tick --------------------------------------------------
    // Left lands the piece first, slam drops it the rest of the way for 2 a
    // row, and the command after slam never runs.
    const slamming = falling(piece(1, 3, 0), { fall: 49 });
    const slammed = fallTick(slamming, ['left', 'down', 'slam', 'right']);
    expect(slammed.state.active).toEqual(piece(1, 2, 16));
    expect(slammed.state.score).toBe(32); // 2 x 16 rows
    expect(slammed.lock).toBe(true);
    expect(slammed.state.fall).toBe(49); // the tick returns before gravity
    expect(slammed.state.grounded).toBe(0);
    expect(slamming.active).toEqual(piece(1, 3, 0)); // the input pose is untouched

    // --- gravity under the period ---------------------------------------------
    // The same input without slam or right: left moves, down only accelerates,
    // the counter was at 49 so the third-tick rule drops one row for 1 point.
    const soft = falling(piece(1, 3, 0), { fall: 49 });
    const softTicked = fallTick(soft, ['left', 'down']);
    expect(softTicked.state.active).toEqual(piece(1, 2, 1));
    expect(softTicked.state.fall).toBe(0);
    expect(softTicked.state.score).toBe(1);
    expect(softTicked.lock).toBe(false);

    // No commands at all: period 50 reached at fall 49 + 1, one free row.
    const plain = falling(piece(1, 3, 0), { fall: 49 });
    const plainTicked = fallTick(plain, []);
    expect(plainTicked.state.active).toEqual(piece(1, 3, 1));
    expect(plainTicked.state.fall).toBe(0);
    expect(plainTicked.state.score).toBe(0);
    expect(plainTicked.lock).toBe(false);

    // One tick short of the period, nothing moves.
    const nearly = falling(piece(1, 3, 0), { fall: 48 });
    const nearlyTicked = fallTick(nearly, []);
    expect(nearlyTicked.state.active).toEqual(piece(1, 3, 0));
    expect(nearlyTicked.state.fall).toBe(49);
    expect(nearlyTicked.state.score).toBe(0);

    // Held down waits three ticks per row: two hold, the third drops.
    const held = falling(piece(1, 3, 0));
    const held1 = fallTick(held, ['down']);
    expect(held1.state.active).toEqual(piece(1, 3, 0));
    expect(held1.state.fall).toBe(1);
    const held2 = fallTick(held1.state, ['down']);
    expect(held2.state.active).toEqual(piece(1, 3, 0));
    expect(held2.state.fall).toBe(2);
    const held3 = fallTick(held2.state, ['down']);
    expect(held3.state.active).toEqual(piece(1, 3, 1));
    expect(held3.state.fall).toBe(0);
    expect(held3.state.score).toBe(1);

    // Commands that do not fit are ignored; a turn turns.
    const westWall = falling(piece(1, 0, 0));
    const wallTicked = fallTick(westWall, ['left']);
    expect(wallTicked.state.active).toEqual(piece(1, 0, 0));
    expect(wallTicked.state.fall).toBe(1);

    const turning = falling(piece(1, 3, 0));
    const turned = fallTick(turning, ['turn']);
    expect(turned.state.active).toEqual(piece(1, 3, 0, 1));
    expect(turned.state.fall).toBe(1);
    expect(turned.state.score).toBe(0);

    // --- the last grounded tick ------------------------------------------------
    // A piece on the floor counts grounded ticks; the 35th one locks.
    const floorTicked = fallTick(falling(piece(1, 3, 16), { grounded: 34, fall: 49 }), ['right', 'down']);
    expect(floorTicked.state.active).toEqual(piece(1, 4, 16));
    expect(floorTicked.state.grounded).toBe(35);
    expect(floorTicked.state.fall).toBe(0);
    expect(floorTicked.state.score).toBe(0); // a blocked soft fall earns nothing
    expect(floorTicked.lock).toBe(true);

    // Starting at 33 stops one short: 34, no lock.
    const floor33 = fallTick(falling(piece(1, 3, 16), { grounded: 33, fall: 49 }), ['right', 'down']);
    expect(floor33.state.active).toEqual(piece(1, 4, 16));
    expect(floor33.state.grounded).toBe(34);
    expect(floor33.lock).toBe(false);

    // A blocked soft fall earns nothing even when the three-tick counter fires.
    const blockedSoft = fallTick(falling(piece(1, 3, 16), { grounded: 33, fall: 2 }), ['down']);
    expect(blockedSoft.state.active).toEqual(piece(1, 3, 16));
    expect(blockedSoft.state.fall).toBe(0);
    expect(blockedSoft.state.score).toBe(0);
    expect(blockedSoft.state.grounded).toBe(34);
    expect(blockedSoft.lock).toBe(false);

    // --- support is re-read on the final pose ----------------------------------
    // B at (3,10) held only by (3,11): shifting right is a real escape.
    const perched = board();
    fill(perched, 3, 11);
    const perchedState = falling(piece(1, 3, 10), { board: perched, grounded: 34 });
    const escaped = fallTick(perchedState, ['right']);
    expect(escaped.state.active).toEqual(piece(1, 4, 10));
    expect(escaped.state.grounded).toBe(0);
    expect(escaped.state.fall).toBe(1);
    expect(escaped.state.score).toBe(0);
    expect(escaped.lock).toBe(false);

    // A shift out and back in the same tick ends supported and locks.
    const back = fallTick(perchedState, ['right', 'left']);
    expect(back.state.active).toEqual(piece(1, 3, 10));
    expect(back.state.grounded).toBe(35);
    expect(back.state.fall).toBe(1);
    expect(back.lock).toBe(true);

    // --- outside the fall phase --------------------------------------------------
    const over = { ...falling(piece(1, 3, 0)), phase: 'over', active: null };
    const idle = fallTick(over, ['slam']);
    expect(idle.state).toBe(over);
    expect(idle.lock).toBe(false);

    const noPiece = { ...falling(piece(1, 3, 0)), active: null };
    const idle2 = fallTick(noPiece, ['left']);
    expect(idle2.state).toBe(noPiece);
    expect(idle2.lock).toBe(false);
  });
});

describe('cascade stamp and fracture', () => {
  // Count the filled bytes of a board.
  const occupied = (b) => {
    let count = 0;
    for (let i = 0; i < b.length; i += 1) if (b[i] !== 0) count += 1;
    return count;
  };

  // A run state on a hand-built board, every counter pinned by hand.
  const well = (patch = {}) => ({
    ...initial({ seed: 1 }),
    score: 0,
    pieces: 0,
    seams: 0,
    maxChain: 0,
    wave: 0,
    remaining: 0,
    marked: [],
    level: 1,
    ...patch,
  });

  it('scores both stepped seams together only on expiry', () => {
    // --- the gate's board: row 15 full at x1..7, row 16 at x2 and x6 ---------
    const stepped = board();
    for (let x = 1; x <= 7; x += 1) fill(stepped, x, 15);
    fill(stepped, 2, 16);
    fill(stepped, 6, 16);

    // A wave left over from an earlier crack: the lock must zero it.
    const locked = lock(well({
      board: stepped,
      seams: 5,
      wave: 1,
      active: piece(1, 3, 16),
    }));

    // The stamp: B at (3,16) fills x3..5 of row 16 over a copy of the board.
    expect(stepped[9 * 16 + 3]).toBe(0); // the input board is untouched
    expect(locked.board[9 * 16 + 3]).toBe(1);
    expect(locked.board[9 * 16 + 4]).toBe(1);
    expect(locked.board[9 * 16 + 5]).toBe(1);
    expect(occupied(locked.board)).toBe(12); // 7 + 2 before the stamp, 3 stamped

    // The lock itself: one piece counted, no active, wave zeroed, both stepped
    // seams marked ascending, and the crack timer parked at 12 unfired.
    expect(locked.pieces).toBe(1);
    expect(locked.active).toBe(null);
    expect(locked.wave).toBe(0);
    expect(locked.marked).toEqual([15, 16]);
    expect(locked.remaining).toBe(12);
    expect(locked.phase).toBe('crack');
    expect(locked.score).toBe(0);

    // --- eleven ticks: the timer alone runs ----------------------------------
    let crackState = locked;
    for (let tick = 0; tick < 11; tick += 1) crackState = crackTick(crackState);
    expect(occupied(crackState.board)).toBe(12); // nothing erased before expiry
    expect(crackState.score).toBe(0);
    expect(crackState.remaining).toBe(1);
    expect(crackState.phase).toBe('crack');
    expect(crackState.seams).toBe(5);
    expect(crackState.wave).toBe(0);

    // --- the twelfth tick fires everything at once ---------------------------
    const expired = crackTick(crackState);
    expect(occupied(expired.board)).toBe(0); // the whole batch erased together
    expect(expired.score).toBe(280); // 1 x 1 x (10 x 12 + 40 x 2²) = 120 + 160
    expect(expired.seams).toBe(7); // 5 + the two marked rows
    expect(expired.wave).toBe(1);
    expect(expired.maxChain).toBe(1);
    expect(expired.level).toBe(1); // the crack never touches the level
    expect(expired.marked).toEqual([]);
    expect(expired.remaining).toBe(5);
    expect(expired.phase).toBe('settle');

    // --- no full row: the stamp still lands and the next piece spawns --------
    const openBoard = board();
    const opened = lock(well({ board: openBoard, active: piece(1, 0, 14) }));
    expect(opened.phase).toBe('fall');
    expect(opened.active).toEqual(piece(2, 3, 0)); // E centred, rotation zero
    expect(opened.pieces).toBe(1);
    expect(opened.score).toBe(0); // no placement bonus
    expect(opened.board[9 * 14 + 0]).toBe(1);
    expect(opened.board[9 * 14 + 1]).toBe(1);
    expect(opened.board[9 * 14 + 2]).toBe(1);
    expect(opened.board[9 * 15 + 0]).toBe(0); // nothing spilled into row 15
    let row15 = 0;
    for (let x = 0; x < 9; x += 1) if (opened.board[9 * 15 + x] !== 0) row15 += 1;
    expect(row15).toBe(0);

    // --- a lock can lose on its own spawn, stamp and count intact ------------
    const doomedBoard = board();
    fill(doomedBoard, 4, 1); // inside the E mask at the centred spawn
    const doomed = lock(well({
      board: doomedBoard,
      feed: 'E',
      score: 7,
      active: piece(1, 0, 14),
    }));
    expect(doomed.phase).toBe('over');
    expect(doomed.active).toBe(null);
    expect(doomed.pieces).toBe(1);
    expect(doomed.score).toBe(7);
    expect(doomed.board[9 * 14 + 0]).toBe(1);
    expect(doomed.board[9 * 14 + 1]).toBe(1);
    expect(doomed.board[9 * 14 + 2]).toBe(1);
    expect(doomed.board[9 * 1 + 4]).toBe(1);
    expect(occupied(doomed.board)).toBe(4);
  });
});

describe('cascade settle and rollover', () => {
  // Count the filled bytes of a board.
  const occupied = (b) => {
    let count = 0;
    for (let i = 0; i < b.length; i += 1) if (b[i] !== 0) count += 1;
    return count;
  };

  // A run state on a hand-built board, every counter pinned by hand.
  const well = (patch = {}) => ({
    ...initial({ seed: 1 }),
    score: 0,
    pieces: 0,
    seams: 0,
    maxChain: 0,
    wave: 0,
    remaining: 0,
    marked: [],
    level: 1,
    ...patch,
  });

  it('catches a suspended seam before rolling the level', () => {
    // --- the gate's opening: row 13 full, the crack timer at twelve ----------
    const suspended = board();
    for (let x = 0; x <= 8; x += 1) fill(suspended, x, 13);
    for (let x = 2; x <= 6; x += 1) fill(suspended, x, 14);
    fill(suspended, 1, 15);
    fill(suspended, 7, 15);

    const start = well({
      board: suspended,
      marked: [13],
      remaining: 12,
      seams: 5,
      level: 1,
      phase: 'crack',
      active: null,
    });

    // Outside the settle phase the tick is a no-op that hands the state back.
    const notSettle = { ...start, phase: 'fall' };
    expect(settleTick(notSettle)).toBe(notSettle);

    // --- ticks 1..12: the crack timer, firing on the twelfth ------------------
    let state = start;
    for (let tick = 0; tick < 12; tick += 1) state = crackTick(state);
    expect(state.score).toBe(130); // 1 x 1 x (10 x 9 + 40 x 1²): row 13, nine cells
    expect(state.seams).toBe(6);
    expect(state.wave).toBe(1);
    expect(state.level).toBe(1);
    expect(state.phase).toBe('settle');
    expect(state.marked).toEqual([]);
    expect(state.remaining).toBe(5);
    // Row 13 is gone; the suspended bytes on rows 14 and 15 stand.
    expect(occupied(state.board)).toBe(7);
    let row13 = 0;
    for (let x = 0; x < 9; x += 1) if (state.board[9 * 13 + x] !== 0) row13 += 1;
    expect(row13).toBe(0);

    // --- ticks 13..16: the settle timer drains, nothing moves -----------------
    for (let tick = 0; tick < 4; tick += 1) state = settleTick(state);
    expect(state.phase).toBe('settle');
    expect(state.remaining).toBe(1);
    expect(occupied(state.board)).toBe(7);

    // --- tick 17: the settle expiry drops the chips and catches the seam -----
    state = settleTick(state);
    expect(state.phase).toBe('crack');
    expect(state.marked).toEqual([15]);
    expect(state.remaining).toBe(12);
    // x2..6 fall from row 14 onto row 15; x1 and x7 ride the cutouts and
    // hold their row. Row 16 stays empty throughout.
    expect(occupied(state.board)).toBe(7);
    let row15 = 0;
    for (let x = 1; x <= 7; x += 1) if (state.board[9 * 15 + x] !== 0) row15 += 1;
    expect(row15).toBe(7);
    let row16 = 0;
    for (let x = 0; x < 9; x += 1) if (state.board[9 * 16 + x] !== 0) row16 += 1;
    expect(row16).toBe(0);

    // --- ticks 18..28: the second crack drains --------------------------------
    for (let tick = 0; tick < 11; tick += 1) state = crackTick(state);
    expect(state.remaining).toBe(1);
    expect(state.marked).toEqual([15]);

    // --- tick 29: the second expiry; the level is still untouched ------------
    state = crackTick(state);
    expect(state.score).toBe(350); // 130 + 1 x 2 x (10 x 7 + 40 x 1²) = 130 + 220
    expect(state.seams).toBe(7);
    expect(state.wave).toBe(2);
    expect(state.maxChain).toBe(2);
    expect(state.level).toBe(1); // the crack never touches the level
    expect(state.phase).toBe('settle');
    expect(state.remaining).toBe(5);
    expect(occupied(state.board)).toBe(0);

    // --- ticks 30..33: the settle timer drains over the empty well -----------
    for (let tick = 0; tick < 4; tick += 1) state = settleTick(state);
    expect(state.remaining).toBe(1);
    expect(state.phase).toBe('settle');

    // --- tick 34: the expiry finds no seam to catch: roll the level, spawn ---
    state = settleTick(state);
    expect(state.phase).toBe('fall');
    expect(state.active).not.toBe(null);
    expect(state.level).toBe(2); // min(10, 1 + floor(7 / 6))
    expect(occupied(state.board)).toBe(0);
    expect(state.marked).toEqual([]);

    // The gate's later readings: the periods at level 2, and the cap.
    expect(period(state.level, 'kiln')).toBe(46);
    expect(period(state.level, 'slow')).toBe(66);
    expect(levelFor(60)).toBe(10);
    expect(period(levelFor(60), 'kiln')).toBe(14);
    expect(period(levelFor(60), 'slow')).toBe(34);

    // --- the one-step fixture: two buffers, one row per chip ------------------
    // Chips stacked at x4 on rows 13 and 14, timer at one: the expiry drops
    // the lower chip one row against the old board. The upper chip stands —
    // packing the column or following the freed space would lose the seam.
    const stacked = board();
    fill(stacked, 4, 13);
    fill(stacked, 4, 14);
    const oneStep = well({ board: stacked, phase: 'settle', remaining: 1 });
    const dropped = settleTick(oneStep);
    expect(dropped.phase).toBe('settle');
    expect(dropped.remaining).toBe(5); // moved, no full row: settle again
    expect(dropped.board[9 * 13 + 4]).toBe(1); // y13 stands
    expect(dropped.board[9 * 14 + 4]).toBe(0);
    expect(dropped.board[9 * 15 + 4]).toBe(1); // y15 x4: one row down
    expect(occupied(dropped.board)).toBe(2);
  });
});

describe('cascade step and replay', () => {
  // Count the filled bytes of a board.
  const occupied = (b) => {
    let count = 0;
    for (let i = 0; i < b.length; i += 1) if (b[i] !== 0) count += 1;
    return count;
  };

  // The seeded replay's six choices: no commands at all, left, right, turn,
  // down and slam, indexed uniformly by the random stream.
  const CHOICES = Object.freeze([
    Object.freeze([]),
    Object.freeze(['left']),
    Object.freeze(['right']),
    Object.freeze(['turn']),
    Object.freeze(['down']),
    Object.freeze(['slam']),
  ]);

  // Deterministic PRNG (mulberry32), the same one test/modes.test.js uses,
  // so the replay is reproducible from seed 1.
  function makeRng(seed) {
    let a = seed >>> 0;
    return function rng() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Freeze every plain part of a run state so any write by the reducer
  // throws. The board stays out of the freeze: a populated typed array
  // cannot be frozen, so its bytes get a saved copy the tick compares
  // against instead.
  const freezeState = (state) => {
    if (state.active !== null) Object.freeze(state.active);
    Object.freeze(state.marked);
    return Object.freeze(state);
  };

  it('replays the opening without leaking fracture input', () => {
    // --- the gate's opening: kiln seed 1, slam on tick 1 -----------------------
    let state = initial({ pace: 'kiln', seed: 1 });

    // Tick 1: the B at (3,0) slams fifteen rows down onto the shelf the
    // funnel floor leaves — two points a row — and locks into a full row 15.
    state = step(state, ['slam']);
    expect(state.score).toBe(30); // 2 x 15 rows
    expect(state.marked).toEqual([15]);
    expect(state.phase).toBe('crack');
    expect(state.remaining).toBe(12);
    expect(state.pieces).toBe(1);

    // Ticks 2..40 send [turn, slam] every tick. Crack and settle ignore all
    // of it — the fracture input never leaks into the batch or the drop.
    for (let tick = 2; tick <= 40; tick += 1) {
      state = step(state, ['turn', 'slam']);
      if (tick === 13) {
        // The twelfth crack tick pays: 30 + 1 x 1 x (10 x 7 + 40 x 1²) = 140.
        expect(state.score).toBe(140);
        expect(state.seams).toBe(1);
        expect(state.phase).toBe('settle');
      }
      if (tick === 18) {
        // The settle generation drops the lone (2,14) chip one row: the
        // gate's blue (2,15) — byte 2, the E, standing on the funnel shelf.
        expect(state.board[9 * 15 + 2]).toBe(2);
        expect(state.phase).toBe('settle');
      }
      if (tick === 23) {
        // The next generation drops (2,15) into (2,16) and row 16 fills.
        expect(state.marked).toEqual([16]);
        expect(state.phase).toBe('crack');
      }
      if (tick === 35) {
        // 140 + 1 x 2 x (10 x 5 + 40 x 1²) = 320.
        expect(state.score).toBe(320);
        expect(state.seams).toBe(2);
        expect(state.maxChain).toBe(2);
      }
    }

    // Tick 40's readings: the empty well, the next piece centred at the top,
    // and every counter where the fracture left it.
    expect(state.phase).toBe('fall');
    expect(state.active).toEqual(piece(2, 3, 0)); // E, width 2, centred: floor((9-2)/2)
    expect(state.active.rotation).toBe(0);
    expect(state.fall).toBe(0);
    expect(Number(state.grounded)).toBe(0);
    expect(occupied(state.board)).toBe(0);
    expect(state.pieces).toBe(1);
    expect(state.seams).toBe(2);
    expect(state.maxChain).toBe(2);
    expect(state.wave).toBe(2); // the wave rides through the spawn until the next lock

    // --- the untouched start: gravity alone ------------------------------------
    // No commands at all. The B rides the period-50 gravity down fifteen
    // rows — one row every fiftieth tick — grounds out, and locks at 784.
    state = initial({ pace: 'kiln', seed: 1 });
    for (let tick = 1; tick <= 823; tick += 1) {
      state = step(state);
      if (tick === 784) {
        // 750 + 34: fifteen descents of fifty ticks, then the thirty-fifth
        // grounded tick. The lock pays nothing; the score stands at zero.
        expect(state.pieces).toBe(1);
        expect(state.score).toBe(0);
        expect(state.marked).toEqual([15]);
        expect(state.phase).toBe('crack');
      }
      if (tick === 823) {
        // The batch behind the lock pays 110, the seam it uncovers pays 180
        // more: 290 by the time the next piece spawns.
        expect(state.score).toBe(290);
        expect(state.seams).toBe(2);
      }
    }

    // --- the seeded replay: 500 ticks, twice ------------------------------------
    // One run, tick by tick: the frozen plain input and the saved board copy
    // must both survive the tick, the pieces and seams deltas are the only
    // lock and batch signals, and the occupancy invariant — nine floor bytes
    // plus every stamp minus every erased span — holds on every board.
    const runReplay = () => {
      const rng = makeRng(1);
      let live = initial({ pace: 'kiln', seed: 1 });
      let stamped = 0; // bytes the locks have added
      let erased = 0; // bytes the batches have taken away
      const saved = []; // one frame per tick: the input and its saved copy
      for (let tick = 1; tick <= 500; tick += 1) {
        const actions = CHOICES[Math.floor(rng() * CHOICES.length)];
        const frozen = freezeState(live);
        const bytes = new Uint8Array(frozen.board); // the saved byte copy
        const piecesBefore = frozen.pieces;
        const seamsBefore = frozen.seams;
        saved.push({
          state: frozen,
          bytes,
          score: frozen.score,
          pieces: frozen.pieces,
          seams: frozen.seams,
          maxChain: frozen.maxChain,
          level: frozen.level,
          marked: [...frozen.marked],
        });

        const next = step(frozen, actions);

        // The frozen input survived the tick: the saved bytes still match.
        expect(Array.from(frozen.board)).toEqual(Array.from(bytes));

        // The pieces delta is the unique lock signal: the piece that was
        // falling was stamped whole, whatever pose the tick ended it in.
        if (next.pieces > piecesBefore) {
          stamped += MASKS[frozen.active.id].orientations[0].cells.length;
        }
        // The seams delta is the unique batch signal: the rows marked before
        // the tick were erased whole, span width per row.
        if (next.seams > seamsBefore) {
          for (const y of frozen.marked) {
            const [lo, hi] = span(y);
            erased += hi - lo + 1;
          }
        }

        // The occupancy invariant, on every board of every tick.
        expect(occupied(next.board)).toBe(9 + stamped - erased);

        live = next;
      }

      // After all 500 ticks, every snapshot saved along the way is untouched.
      for (const frame of saved) {
        expect(Array.from(frame.state.board)).toEqual(Array.from(frame.bytes));
        expect(frame.state.score).toBe(frame.score);
        expect(frame.state.pieces).toBe(frame.pieces);
        expect(frame.state.seams).toBe(frame.seams);
        expect(frame.state.maxChain).toBe(frame.maxChain);
        expect(frame.state.level).toBe(frame.level);
        expect(frame.state.marked).toEqual(frame.marked);
      }
      return saved;
    };

    // The replay runs twice; every snapshot of the second run is identical
    // to the first, tick for tick.
    const first = runReplay();
    const second = runReplay();
    for (let i = 0; i < first.length; i += 1) {
      expect(Array.from(second[i].state.board)).toEqual(Array.from(first[i].state.board));
      expect(second[i].score).toBe(first[i].score);
      expect(second[i].pieces).toBe(first[i].pieces);
      expect(second[i].seams).toBe(first[i].seams);
      expect(second[i].maxChain).toBe(first[i].maxChain);
      expect(second[i].level).toBe(first[i].level);
      expect(second[i].marked).toEqual(first[i].marked);
    }
  });
});