// @vitest-environment node
import { expect, it } from 'vitest';
import { levels, level } from '../src/games/fold/levels.js';
import { start, landing, preview, step, moves, undo, won, score } from '../src/games/fold/rules.js';

it('FOLD-01 compiles eight immutable charts in printed order', () => {
  // Eight charts in printed order with the authored pars and titles.
  expect(levels.map((stage) => stage.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(levels.map((stage) => stage.par)).toEqual([1, 2, 4, 6, 8, 10, 10, 12]);
  expect(levels.map((stage) => stage.title)).toEqual([
    'First Press',
    'Elbow',
    'Return Mail',
    'Narrows',
    'Crosswind',
    'Night Post',
    'False Port',
    'Last Collection',
  ]);

  // Level 4 reads back as the printed Narrows chart.
  const narrows = level(4);
  expect(narrows).toBe(levels[3]);
  expect(narrows.start).toEqual([6, 5]);
  expect(narrows.dock).toEqual([1, 2]);
  expect(narrows.offices).toEqual([
    [3, 5],
    [2, 2],
  ]);
  expect(narrows.reefs).toEqual([
    [1, 5],
    [6, 2],
  ]);
  expect(narrows.creases).toEqual(['V2', 'V3', 'V4', 'H2', 'H3']);

  // The first office pair is frozen: the write throws and the value stands.
  expect(() => {
    level(4).offices[0][0] = 9;
  }).toThrow(TypeError);
  expect(level(4).offices[0][0]).toBe(3);

  // Only integer ids from 1 through 8 resolve.
  expect(() => level(0)).toThrow(RangeError);
  expect(() => level(2.5)).toThrow(RangeError);

  // Unique ids, in-bounds distinct landmarks and valid crease lists.
  const seenIds = new Set();
  for (const stage of levels) {
    expect(seenIds.has(stage.id)).toBe(false);
    seenIds.add(stage.id);
    expect(stage.creases.length).toBeGreaterThan(0);
    expect(new Set(stage.creases).size).toBe(stage.creases.length);
    for (const crease of stage.creases) {
      expect(crease).toMatch(/^[VH][1-5]$/);
    }
    const landmarks = new Set();
    for (const cell of [stage.start, stage.dock, ...stage.offices, ...stage.reefs]) {
      const [x, y] = cell;
      expect(x).toBeGreaterThanOrEqual(1);
      expect(x).toBeLessThanOrEqual(6);
      expect(y).toBeGreaterThanOrEqual(1);
      expect(y).toBeLessThanOrEqual(6);
      const key = `${x},${y}`;
      expect(landmarks.has(key)).toBe(false);
      landmarks.add(key);
    }
  }
  expect(seenIds.size).toBe(8);
});

it('FOLD-02 mirrors across half cells and rejects only invalid landings', () => {
  // Launch 4 — Narrows opens at F5; launch 3 — Return Mail opens at A1;
  // launch 1 — First Press opens at A3.
  const narrows = start(4);
  const mail = start(3);
  const press = start(1);

  expect(narrows).toEqual({ id: 4, frames: [{ cell: [6, 5], punches: 0, via: null }] });
  expect(mail).toEqual({ id: 3, frames: [{ cell: [1, 1], punches: 0, via: null }] });
  expect(press).toEqual({ id: 1, frames: [{ cell: [1, 3], punches: 0, via: null }] });
  for (const run of [narrows, mail, press]) {
    expect(Object.isFrozen(run)).toBe(true);
    expect(Object.isFrozen(run.frames)).toBe(true);
    expect(Object.isFrozen(run.frames[0])).toBe(true);
    expect(Object.isFrozen(run.frames[0].cell)).toBe(true);
  }

  // From launch 4, V2 reflects x through 2*2+1 = 5, so 5 - 6 = -1: edge.
  expect(landing(level(4), narrows.frames[0].cell, 'V2')).toEqual({ ok: false, reason: 'edge' });

  // From launch 4, H3 reflects y through 2*3+1 = 7, so 7 - 5 = 2: reef F2.
  expect(landing(level(4), narrows.frames[0].cell, 'H3')).toEqual({ ok: false, reason: 'reef' });

  // From launch 4, V4 reflects x through 2*4+1 = 9, so 9 - 6 = 3: C5.
  const widened = landing(level(4), narrows.frames[0].cell, 'V4');
  expect(widened).toEqual({ ok: true, cell: [3, 5] });
  expect(Object.isFrozen(widened.cell)).toBe(true);

  // Reflecting that landing back through V4 returns to the launch cell.
  expect(landing(level(4), widened.cell, 'V4')).toEqual({ ok: true, cell: [6, 5] });

  // From launch 3, V2 lands on reef D1 ...
  expect(landing(level(3), mail.frames[0].cell, 'V2')).toEqual({ ok: false, reason: 'reef' });
  // ... while V3 crosses D1 to F1, because only the landing is judged.
  expect(landing(level(3), mail.frames[0].cell, 'V3')).toEqual({ ok: true, cell: [6, 1] });

  // From launch 1, H3 is not a listed crease, so it is unknown even though
  // the reflection would fit at A4.
  expect(landing(level(1), press.frames[0].cell, 'H3')).toEqual({ ok: false, reason: 'unknown' });

  // Geometry never writes history: all three launch frames stand unchanged.
  expect(narrows.frames).toEqual([{ cell: [6, 5], punches: 0, via: null }]);
  expect(mail.frames).toEqual([{ cell: [1, 1], punches: 0, via: null }]);
  expect(press.frames).toEqual([{ cell: [1, 3], punches: 0, via: null }]);
});

it('FOLD-03 stamps only the next office once per route', () => {
  // Stage 3 — Return Mail — opens at A1 with office F1 and reef D1.
  const mail = start(3);

  // Preview stage 3 V3 twice: both predicted frames stamp F1 once and the
  // original run keeps its single launch frame.
  const first = preview(mail, 'V3');
  const second = preview(mail, 'V3');
  expect(first.frame).toEqual({ cell: [6, 1], punches: 1, via: 'V3' });
  expect(second.frame).toEqual({ cell: [6, 1], punches: 1, via: 'V3' });
  expect(mail.frames.length).toBe(1);

  // Commit V3 three times: F1, back to A1, then F1 again. The office is
  // stamped on the first crossing only and the count never climbs again.
  let routed = step(mail, 'V3');
  routed = step(routed, 'V3');
  routed = step(routed, 'V3');
  expect(routed.frames).toEqual([
    { cell: [1, 1], punches: 0, via: null },
    { cell: [6, 1], punches: 1, via: 'V3' },
    { cell: [1, 1], punches: 1, via: 'V3' },
    { cell: [6, 1], punches: 1, via: 'V3' },
  ]);

  // Fresh stage 5 — Crosswind — opens at B6. H4 V2 V4 V4 V4 drifts through
  // B3 C3 F3 C3 F3 without a punch: F3 is the second office, so it hands no
  // credit while C6 is still first in line.
  const crosswind = start(5);
  let drifted = step(crosswind, 'H4');
  drifted = step(drifted, 'V2');
  drifted = step(drifted, 'V4');
  drifted = step(drifted, 'V4');
  drifted = step(drifted, 'V4');
  expect(drifted.frames).toEqual([
    { cell: [2, 6], punches: 0, via: null },
    { cell: [2, 3], punches: 0, via: 'H4' },
    { cell: [3, 3], punches: 0, via: 'V2' },
    { cell: [6, 3], punches: 0, via: 'V4' },
    { cell: [3, 3], punches: 0, via: 'V4' },
    { cell: [6, 3], punches: 0, via: 'V4' },
  ]);

  // Stage 3 launch V2 reflects onto reef D1, so the step hands back the
  // identical run object by reference.
  expect(step(mail, 'V2')).toBe(mail);
});

it('FOLD-04 restores the previous frame across a stamp and a branch', () => {
  // Stage 2 — Elbow — opens at B2 with office E2; stage 1 — First Press —
  // opens at A3 with no offices.
  const launch = start(2);
  const stamped = step(launch, 'V3');
  const returned = step(stamped, 'V3');

  // The stated setup: L is the launch, P is the first V3 result and Q is
  // another V3 result stepped on top of P.
  expect(launch.frames.length).toBe(1);
  expect(moves(launch)).toBe(0);
  expect(stamped.frames.length).toBe(2);
  expect(moves(stamped)).toBe(1);
  expect(returned.frames.length).toBe(3);

  // Q is B2 with one punch in two moves: the E2 stamp travels with the
  // route and no fold ever decrements a punch arithmetically.
  expect(returned.frames[2]).toEqual({ cell: [2, 2], punches: 1, via: 'V3' });
  expect(moves(returned)).toBe(2);

  // Undoing Q restores P's actual last frame E2/1/V3 by identity: the
  // immutable frame is reused, not rebuilt.
  const backToOne = undo(returned);
  expect(backToOne).not.toBe(returned);
  expect(backToOne.frames[1]).toBe(stamped.frames[1]);
  expect(backToOne.frames[1]).toEqual({ cell: [5, 2], punches: 1, via: 'V3' });
  expect(moves(backToOne)).toBe(1);

  // Undoing again lands on B2/0/null with zero moves.
  const atLaunch = undo(backToOne);
  expect(atLaunch.frames[0]).toEqual({ cell: [2, 2], punches: 0, via: null });
  expect(moves(atLaunch)).toBe(0);

  // Undoing a launch run returns the same object by reference.
  expect(undo(atLaunch)).toBe(atLaunch);

  // Branching from the untouched launch with H3 lands at B5/0/H3.
  const branch = step(launch, 'H3');
  expect(branch.frames[1]).toEqual({ cell: [2, 5], punches: 0, via: 'H3' });

  // The undo and the branch left the saved runs intact: Q still contains
  // B2 E2 B2 and P still has length 2.
  expect(returned.frames.map((frame) => frame.cell)).toEqual([
    [2, 2],
    [5, 2],
    [2, 2],
  ]);
  expect(stamped.frames.length).toBe(2);

  // A winning run refuses to rewind and returns the identical reference.
  const winning = step(start(1), 'V3');
  expect(won(winning)).toBe(true);
  expect(undo(winning)).toBe(winning);
});

it('FOLD-05 locks paid tickets and prices only surviving folds', () => {
  // Stage 2 — Elbow — opens at B2 with office E2 and par 2. H3 V3 lands
  // the closed gate E5 with zero punches at move 2: a valid square that
  // costs one fold, unfinished and therefore unpriced.
  let closed = step(start(2), 'H3');
  closed = step(closed, 'V3');
  expect(closed.frames[2]).toEqual({ cell: [5, 5], punches: 0, via: 'V3' });
  expect(moves(closed)).toBe(2);
  expect(won(closed)).toBe(false);
  expect(score(closed)).toBe(0);

  // H3 stamps E2/1 and the next H3 docks E5/1: four surviving folds, won,
  // priced at 1000 - 75 * (4 - 2) = 850.
  const stamped = step(closed, 'H3');
  expect(stamped.frames[3]).toEqual({ cell: [5, 2], punches: 1, via: 'H3' });
  const paid = step(stamped, 'H3');
  expect(paid.frames[4]).toEqual({ cell: [5, 5], punches: 1, via: 'H3' });
  expect(moves(paid)).toBe(4);
  expect(won(paid)).toBe(true);
  expect(score(paid)).toBe(850);

  // The paid ticket is locked: preview answers 'finished' even for an
  // unlisted label, and a legal step and an undo both hand back the
  // identical run with the price intact.
  expect(preview(paid, 'V9')).toEqual({ ok: false, reason: 'finished' });
  const lockedStep = step(paid, 'H3');
  expect(lockedStep).toBe(paid);
  expect(score(lockedStep)).toBe(850);
  const lockedUndo = undo(paid);
  expect(lockedUndo).toBe(paid);
  expect(score(lockedUndo)).toBe(850);

  // Undo is free: the wasted H3 fold leaves no trace, so V3 H3 still
  // docks in two surviving folds and prices at par.
  let route = step(start(2), 'H3');
  route = undo(route);
  expect(moves(route)).toBe(0);
  route = step(route, 'V3');
  route = step(route, 'H3');
  expect(moves(route)).toBe(2);
  expect(score(route)).toBe(1000);

  // Fourteen H3 folds bounce between B2 and B5 and come home to B2/0;
  // V3 H3 then wins in sixteen folds, where 1000 - 75 * 14 = -50 floors
  // to 100.
  let bouncing = start(2);
  for (let fold = 0; fold < 14; fold += 1) {
    bouncing = step(bouncing, 'H3');
  }
  expect(bouncing.frames[14]).toEqual({ cell: [2, 2], punches: 0, via: 'H3' });
  expect(moves(bouncing)).toBe(14);
  let floored = step(bouncing, 'V3');
  floored = step(floored, 'H3');
  expect(moves(floored)).toBe(16);
  expect(score(floored)).toBe(100);

  // Stage 1 — First Press — docks F3 in one fold; the second V3 is
  // refused and the route stands at F3, one move, 1000.
  const press = step(start(1), 'V3');
  const twice = step(press, 'V3');
  expect(twice.frames[1]).toEqual({ cell: [6, 3], punches: 0, via: 'V3' });
  expect(moves(twice)).toBe(1);
  expect(score(twice)).toBe(1000);
});

// The cartridge's printed chart rows, copied as test-private literal
// fixtures: each crossing's launch, dock, creases, offices, reefs and par
// plus its last two columns, the fold trace and the position trace. The
// position trace of every crossing starts at its launch cell.
const TRACES = [
  {
    id: 1,
    launch: 'A3',
    dock: 'F3',
    creases: ['V3'],
    offices: [],
    reefs: [],
    par: 1,
    fold: ['V3'],
    positions: ['A3', 'F3'],
  },
  {
    id: 2,
    launch: 'B2',
    dock: 'E5',
    creases: ['V3', 'H3'],
    offices: ['E2'],
    reefs: [],
    par: 2,
    fold: ['V3', 'H3'],
    positions: ['B2', 'E2', 'E5'],
  },
  {
    id: 3,
    launch: 'A1',
    dock: 'D6',
    creases: ['V2', 'V3', 'H3'],
    offices: ['F1'],
    reefs: ['D1'],
    par: 4,
    fold: ['V3', 'V3', 'H3', 'V2'],
    positions: ['A1', 'F1', 'A1', 'A6', 'D6'],
  },
  {
    id: 4,
    launch: 'F5',
    dock: 'A2',
    creases: ['V2', 'V3', 'V4', 'H2', 'H3'],
    offices: ['C5', 'B2'],
    reefs: ['A5', 'F2'],
    par: 6,
    fold: ['V4', 'V2', 'H3', 'V2', 'V3', 'V2'],
    positions: ['F5', 'C5', 'B5', 'B2', 'C2', 'D2', 'A2'],
  },
  {
    id: 5,
    launch: 'B6',
    dock: 'E1',
    creases: ['V2', 'V3', 'V4', 'H2', 'H3', 'H4'],
    offices: ['C6', 'F3'],
    reefs: ['E6', 'C1', 'F4'],
    par: 8,
    fold: ['V2', 'V4', 'H4', 'V3', 'V2', 'V4', 'H3', 'H2'],
    positions: ['B6', 'C6', 'F6', 'F3', 'A3', 'D3', 'E3', 'E4', 'E1'],
  },
  {
    id: 6,
    launch: 'A4',
    dock: 'F1',
    creases: ['V1', 'V3', 'V4', 'H2', 'H3', 'H4'],
    offices: ['B1', 'E6'],
    reefs: ['F4', 'E1', 'B6'],
    par: 10,
    fold: ['V1', 'H2', 'H2', 'V3', 'H3', 'H4', 'V4', 'V3', 'V4', 'H3'],
    positions: ['A4', 'B4', 'B1', 'B4', 'E4', 'E3', 'E6', 'D6', 'C6', 'F6', 'F1'],
  },
  {
    id: 7,
    launch: 'D2',
    dock: 'A5',
    creases: ['V2', 'V3', 'V5', 'H1', 'H3', 'H4'],
    offices: ['A2', 'F5', 'C4'],
    reefs: ['D5', 'F2', 'C5'],
    par: 10,
    fold: ['V2', 'H3', 'V3', 'V3', 'H4', 'V2', 'V3', 'V3', 'V2', 'H4'],
    positions: ['D2', 'A2', 'A5', 'F5', 'A5', 'A4', 'D4', 'C4', 'D4', 'A4', 'A5'],
  },
  {
    id: 8,
    launch: 'A1',
    dock: 'F6',
    creases: ['V1', 'V2', 'V3', 'V4', 'H2', 'H3', 'H5'],
    offices: ['D1', 'C6', 'F3'],
    reefs: ['A6', 'D6', 'C1', 'F1'],
    par: 12,
    fold: ['V2', 'V2', 'V1', 'H3', 'V2', 'V4', 'H5', 'H3', 'H2', 'H2', 'H3', 'H5'],
    positions: ['A1', 'D1', 'A1', 'B1', 'B6', 'C6', 'F6', 'F5', 'F2', 'F3', 'F2', 'F5', 'F6'],
  },
];

// The eight authored minimum fares, in printed order.
const FARES = [1, 2, 4, 6, 8, 10, 10, 12];

/**
 * One printed chart row as a test-private literal fixture.
 * @typedef {Object} ChartFixture
 * @property {string} launch
 * @property {string} dock
 * @property {string[]} creases
 * @property {string[]} offices
 * @property {string[]} reefs
 * @property {number} par
 * @property {string[]} fold
 * @property {string[]} positions
 */

/**
 * Parse one printed chart label such as "F5" into a one-based integer
 * cell. Test-private: the fixtures carry printed labels, never production
 * geometry.
 * @param {string} label
 * @returns {[number, number]}
 */
function cell(label) {
  return [label.charCodeAt(0) - 64, label.charCodeAt(1) - 48];
}

/**
 * Test-private breadth-first oracle: the shortest number of folds from the
 * launch cell to the dock with every office punched. It never calls
 * production geometry, preview, step or won and never reads the production
 * chart book; it searches only the fixture's printed data and reimplements
 * the crossing search itself.
 * @param {ChartFixture} stage
 * @returns {number} the first fully punched dock depth, or Infinity
 */
function shortest(stage) {
  const launch = cell(stage.launch);
  const dock = cell(stage.dock);
  const offices = stage.offices.map(cell);
  const reefs = stage.reefs.map(cell);
  const queue = [[launch[0], launch[1], 0, 0]];
  const seen = new Set([`${launch[0]},${launch[1]},0`]);
  for (let head = 0; head < queue.length; head += 1) {
    const [x, y, punches, depth] = queue[head];
    if (x === dock[0] && y === dock[1] && punches === offices.length) {
      return depth;
    }
    for (const crease of stage.creases) {
      const seam = Number(crease[1]);
      const axis = crease[0] === 'V' ? 0 : 1;
      for (let k = 0; seam - k >= 1 && seam + 1 + k <= 6; k += 1) {
        const low = seam - k;
        const high = seam + 1 + k;
        const coordinate = axis === 0 ? x : y;
        if (coordinate !== low && coordinate !== high) {
          continue;
        }
        const target = [x, y];
        target[axis] = coordinate === low ? high : low;
        let blocked = false;
        for (const reef of reefs) {
          if (reef[0] === target[0] && reef[1] === target[1]) {
            blocked = true;
            break;
          }
        }
        if (blocked) {
          continue;
        }
        let stamped = punches;
        if (
          stamped < offices.length &&
          offices[stamped][0] === target[0] &&
          offices[stamped][1] === target[1]
        ) {
          stamped += 1;
        }
        const key = `${target[0]},${target[1]},${stamped}`;
        if (!seen.has(key)) {
          seen.add(key);
          queue.push([target[0], target[1], stamped, depth + 1]);
        }
      }
    }
  }
  return Infinity;
}

/**
 * Replay one printed fold trace through the production step and hand back
 * the committed run.
 * @param {number} id
 * @param {string[]} trace
 * @returns {import('../src/games/fold/rules.js').Run}
 */
function replay(id, trace) {
  let run = start(id);
  for (const crease of trace) {
    run = step(run, crease);
  }
  return run;
}

it('FOLD-06 proves eight minimum fares and every printed landing', () => {
  // The oracle depths match the authored minimum fares and the authored
  // pars, and every printed fold trace replays through the production step
  // onto its printed landing with no early win and a perfect price.
  for (let index = 0; index < TRACES.length; index += 1) {
    const fixture = TRACES[index];
    expect(shortest(fixture)).toBe(FARES[index]);
    expect(shortest(fixture)).toBe(fixture.par);

    const run = replay(fixture.id, fixture.fold);
    expect(moves(run)).toBe(fixture.fold.length);
    // Every printed landing, launch first: A is 65 and 1 is 49.
    expect(run.frames.map((frame) => frame.cell)).toEqual(
      fixture.positions.map((label) => [label.charCodeAt(0) - 64, label.charCodeAt(1) - 48]),
    );
    // No early win: only the final printed landing locks the ticket.
    for (let move = 0; move < fixture.fold.length; move += 1) {
      expect(won({ id: fixture.id, frames: run.frames.slice(0, move + 1) })).toBe(false);
    }
    expect(won(run)).toBe(true);
    expect(score(run)).toBe(1000);
  }

  // False Port visits the locked dock A5 at moves 2, 4 and 10 carrying one,
  // two and three punches respectively.
  const falsePort = replay(7, TRACES[6].fold);
  expect(falsePort.frames[2]).toEqual({ cell: [1, 5], punches: 1, via: 'H3' });
  expect(falsePort.frames[4]).toEqual({ cell: [1, 5], punches: 2, via: 'V3' });
  expect(falsePort.frames[10]).toEqual({ cell: [1, 5], punches: 3, via: 'H4' });

  // Last Collection visits the dock F6 at moves 6 and 12 carrying two and
  // then three punches.
  const lastCollection = replay(8, TRACES[7].fold);
  expect(lastCollection.frames[6]).toEqual({ cell: [6, 6], punches: 2, via: 'V4' });
  expect(lastCollection.frames[12]).toEqual({ cell: [6, 6], punches: 3, via: 'H5' });
});