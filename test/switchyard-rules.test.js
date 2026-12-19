import { it, expect } from 'vitest';

import { schedule, initial, command } from '../src/games/switchyard/rules.js';

// Freezes a yard and its blocks so an accidental mutation inside a test throws.
function freezeYard(yard) {
  Object.freeze(yard.blocks);
  return Object.freeze(yard);
}

it('builds three immutable timetables and independent empty yards', () => {
  const dusk = schedule('dusk');
  const midnight = schedule('midnight');
  const dawn = schedule('dawn');

  // Dusk: ACBCABCA, releases [1,5,7,9,11,13,15,17], slack 2.
  expect(dusk.ms).toBe(2000);
  expect(dusk.tickets).toHaveLength(8);
  expect(dusk.tickets.map((ticket) => ticket.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(dusk.tickets.map((ticket) => ticket.dest)).toEqual([1, 3, 2, 3, 1, 2, 3, 1]);
  expect(dusk.tickets.map((ticket) => ticket.release)).toEqual([1, 5, 7, 9, 11, 13, 15, 17]);
  expect(dusk.tickets.map((ticket) => ticket.due)).toEqual([5, 11, 12, 15, 15, 18, 21, 21]);

  // Midnight: CBACABBCACBA, odd releases 1 through 23, slack 1.
  expect(midnight.ms).toBe(1450);
  expect(midnight.tickets).toHaveLength(12);
  expect(midnight.tickets.map((ticket) => ticket.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(midnight.tickets.map((ticket) => ticket.dest)).toEqual([3, 2, 1, 3, 1, 2, 2, 3, 1, 3, 2, 1]);
  expect(midnight.tickets.map((ticket) => ticket.release)).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23]);
  expect(midnight.tickets.map((ticket) => ticket.due)).toEqual([6, 7, 8, 12, 12, 15, 17, 20, 20, 24, 25, 26]);
  expect(midnight.tickets[11]).toEqual({ id: 12, dest: 1, release: 23, due: 26 });

  // Dawn: CABBCACBABCCABAC, odd releases 1 through 31, slack 0.
  expect(dawn.ms).toBe(1100);
  expect(dawn.tickets).toHaveLength(16);
  expect(dawn.tickets.map((ticket) => ticket.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  expect(dawn.tickets.map((ticket) => ticket.dest)).toEqual([3, 1, 2, 2, 3, 1, 3, 2, 1, 2, 3, 3, 1, 2, 1, 3]);
  expect(dawn.tickets.map((ticket) => ticket.release)).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31]);
  expect(dawn.tickets.map((ticket) => ticket.due)).toEqual([5, 5, 8, 10, 13, 13, 17, 18, 19, 22, 25, 27, 27, 30, 31, 35]);
  expect(dawn.tickets[0]).toEqual({ id: 1, dest: 3, release: 1, due: 5 });
  expect(dawn.tickets[1]).toEqual({ id: 2, dest: 1, release: 3, due: 5 });

  // [length, limit] pairs for dusk, midnight, dawn.
  expect([
    [dusk.tickets.length, dusk.limit],
    [midnight.tickets.length, midnight.limit],
    [dawn.tickets.length, dawn.limit],
  ]).toEqual([[8, 27], [12, 32], [16, 41]]);

  // The schedule, its tickets array, and every record are frozen.
  for (const sheet of [dusk, midnight, dawn]) {
    expect(Object.isFrozen(sheet)).toBe(true);
    expect(Object.isFrozen(sheet.tickets)).toBe(true);
    for (const ticket of sheet.tickets) {
      expect(Object.isFrozen(ticket)).toBe(true);
    }
  }

  // Two dusk yards deep-equal the empty state but never share containers.
  const yardOne = initial('dusk');
  const yardTwo = initial('dusk');
  const emptyYard = {
    mode: 'dusk',
    tick: 0,
    blocks: [null, null, null, null],
    outMask: 0,
    launched: 0,
    pending: false,
    score: 0,
    streak: 0,
    delivered: 0,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  };
  expect(yardOne).toEqual(emptyYard);
  expect(yardTwo).toEqual(emptyYard);
  expect(yardOne).not.toBe(yardTwo);
  expect(yardOne.blocks).not.toBe(yardTwo.blocks);

  // No shared reset template: writing into one yard leaves the other clean.
  yardOne.blocks[0] = 9;
  yardOne.score = 500;
  expect(yardTwo.blocks).toEqual([null, null, null, null]);
  expect(yardTwo.score).toBe(0);
});

it('arms only the next release and preserves ordered point changes', () => {
  const frozen = freezeYard(initial('dusk'));

  // Two dispatches from the empty yard: the request arms, then clears.
  const armed = command(frozen, 'dispatch');
  expect(armed).not.toBe(frozen);
  expect(armed.pending).toBe(true);
  expect(armed.launched).toBe(0);
  expect(armed.tick).toBe(0);
  expect(armed.blocks).toEqual([null, null, null, null]);
  expect(frozen.pending).toBe(false);
  expect(frozen.outMask).toBe(0);
  expect(frozen.launched).toBe(0);

  const cleared = command(armed, 'dispatch');
  expect(cleared).not.toBe(armed);
  expect(cleared.pending).toBe(false);
  expect(cleared.launched).toBe(0);
  expect(armed.pending).toBe(true);
  expect(armed.launched).toBe(0);

  // Ticket 2 releases at tick 5; at tick 3 the next tick is 4, too early.
  const early = freezeYard({ ...initial('dusk'), tick: 3, launched: 1, delivered: 1 });
  expect(command(early, 'dispatch')).toBe(early);
  expect(early.pending).toBe(false);

  // At tick 4 the release is within reach, so the request arms.
  const ready = freezeYard({ ...early, tick: 4 });
  const armedAgain = freezeYard(command(ready, 'dispatch'));
  expect(armedAgain).not.toBe(ready);
  expect(armedAgain.pending).toBe(true);
  expect(armedAgain.launched).toBe(1);
  expect(armedAgain.delivered).toBe(1);
  expect(ready.pending).toBe(false);
  expect(ready.tick).toBe(4);

  // Ordered presses flip the bits 4, 5, 1, 3 without touching anything else.
  const afterC = command(armedAgain, 'C');
  expect(afterC.outMask).toBe(4);
  expect(afterC.pending).toBe(true);

  const afterA = command(afterC, 'A');
  expect(afterA.outMask).toBe(5);
  expect(afterA.pending).toBe(true);

  const afterC2 = command(afterA, 'C');
  expect(afterC2.outMask).toBe(1);
  expect(afterC2.pending).toBe(true);

  const afterB = command(afterC2, 'B');
  expect(afterB.outMask).toBe(3);
  expect(afterB.pending).toBe(true);
  expect(afterB.tick).toBe(4);
  expect(afterB.blocks).toEqual([null, null, null, null]);
  expect(afterB.launched).toBe(1);
  expect(afterB.delivered).toBe(1);
  expect(afterB.score).toBe(0);
  expect(afterB.streak).toBe(0);
  expect(afterB.late).toBe(0);
  expect(afterB.wrong).toBe(0);
  expect(afterB.jam).toBe(0);
  expect(afterB.outcome).toBeNull();
  expect(afterC2.pending).toBe(true);

  const disarmed = command(afterB, 'dispatch');
  expect(disarmed.pending).toBe(false);
  expect(disarmed.outMask).toBe(3);
  expect(afterB.pending).toBe(true);

  // Repeat with engine 1 waiting at the gate: the request still arms.
  const atGate = freezeYard({
    ...initial('dusk'),
    tick: 4,
    launched: 1,
    blocks: [1, null, null, null],
    outMask: 3,
    pending: false,
  });
  const gateArmed = command(atGate, 'dispatch');
  expect(gateArmed).not.toBe(atGate);
  expect(gateArmed.pending).toBe(true);
  expect(gateArmed.launched).toBe(1);
  expect(gateArmed.blocks).toEqual([1, null, null, null]);
  expect(gateArmed.tick).toBe(4);
  expect(atGate.pending).toBe(false);

  // Once every ticket has launched there is nothing left to arm.
  const full = { ...initial('dusk'), tick: 19, launched: 8 };
  expect(command(full, 'dispatch')).toBe(full);

  // Every original survives the whole trace: still frozen, same blocks, same counters.
  for (const original of [frozen, early, ready, armedAgain, atGate]) {
    expect(Object.isFrozen(original)).toBe(true);
    expect(Object.isFrozen(original.blocks)).toBe(true);
  }
  expect(frozen).toEqual({
    mode: 'dusk',
    tick: 0,
    blocks: [null, null, null, null],
    outMask: 0,
    launched: 0,
    pending: false,
    score: 0,
    streak: 0,
    delivered: 0,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  });
  expect(early).toEqual({
    mode: 'dusk',
    tick: 3,
    blocks: [null, null, null, null],
    outMask: 0,
    launched: 1,
    pending: false,
    score: 0,
    streak: 0,
    delivered: 1,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  });
  expect(ready).toEqual({
    mode: 'dusk',
    tick: 4,
    blocks: [null, null, null, null],
    outMask: 0,
    launched: 1,
    pending: false,
    score: 0,
    streak: 0,
    delivered: 1,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  });
  expect(armedAgain).toEqual({
    mode: 'dusk',
    tick: 4,
    blocks: [null, null, null, null],
    outMask: 0,
    launched: 1,
    pending: true,
    score: 0,
    streak: 0,
    delivered: 1,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  });
  expect(atGate).toEqual({
    mode: 'dusk',
    tick: 4,
    blocks: [1, null, null, null],
    outMask: 3,
    launched: 1,
    pending: false,
    score: 0,
    streak: 0,
    delivered: 0,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  });
});

it.each(['x', 'a', 'D', 'dispatch ', '', 1, null, undefined])('ignores unknown action %p', (action) => {
  const yard = { ...initial('dusk'), tick: 4, launched: 1 };
  expect(command(yard, action)).toBe(yard);
  expect(yard.pending).toBe(false);
  expect(yard.outMask).toBe(0);
});

it.each(['misroutes', 'deadlock', 'clear', 'timeout'])('ignores every action once %s is set', (outcome) => {
  const done = { ...initial('dusk'), tick: 4, launched: 1, outcome };
  expect(command(done, 'dispatch')).toBe(done);
  expect(command(done, 'A')).toBe(done);
  expect(command(done, 'B')).toBe(done);
  expect(command(done, 'C')).toBe(done);
});

it('flips points that already carry a train', () => {
  const loaded = {
    ...initial('dusk'),
    tick: 4,
    launched: 1,
    delivered: 0,
    blocks: [null, 1, null, null],
    outMask: 5,
  };

  const closing = command(loaded, 'A');
  expect(closing.outMask).toBe(4);
  expect(closing.blocks).toEqual([null, 1, null, null]);
  expect(closing.pending).toBe(false);
  expect(closing.tick).toBe(4);
  expect(closing.launched).toBe(1);
  expect(loaded.outMask).toBe(5);

  const opening = command(loaded, 'B');
  expect(opening.outMask).toBe(7);
  expect(opening.blocks).toEqual([null, 1, null, null]);
});