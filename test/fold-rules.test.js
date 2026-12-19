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