import { it, expect } from 'vitest';

import { schedule, initial, command, step } from '../src/games/switchyard/rules.js';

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

it('routes against old occupancy before admitting one pending train', () => {
  // Tick 6, [2,1,–,–], launched 2, pending, A open. Train 1 leaves through
  // A while train 2 holds the gate: routing reads the old occupancy, so
  // train 2 does not follow the exiting train into the vacated block.
  const yard = freezeYard({
    ...initial('dusk'),
    tick: 6,
    blocks: [2, 1, null, null],
    launched: 2,
    pending: true,
    outMask: 1,
  });

  const afterFirst = step(yard);
  expect(afterFirst).not.toBe(yard);
  expect(afterFirst.tick).toBe(7);
  expect(afterFirst.blocks).toEqual([2, null, null, null]);
  expect(afterFirst.launched).toBe(2);
  expect(afterFirst.pending).toBe(true);
  expect(afterFirst.outMask).toBe(1);

  // The gate frees up, so the pending ticket 3 (release 7) is admitted.
  const afterSecond = step(afterFirst);
  expect(afterSecond.tick).toBe(8);
  expect(afterSecond.blocks).toEqual([3, 2, null, null]);
  expect(afterSecond.launched).toBe(3);
  expect(afterSecond.pending).toBe(false);
  expect(afterSecond.outMask).toBe(1);

  // SWITCHYARD-04 settles the tick-7 exit above: ticket 1 (due 5) left
  // A at r = −2, paying 40 late. The second step only moves and admits,
  // so the counters carry over untouched.
  expect(afterSecond.score).toBe(40);
  expect(afterSecond.streak).toBe(0);
  expect(afterSecond.delivered).toBe(1);
  expect(afterSecond.late).toBe(1);
  expect(afterSecond.wrong).toBe(0);
  expect(afterSecond.jam).toBe(0);
  expect(afterSecond.outcome).toBeNull();

  // The frozen input survives both steps untouched.
  expect(yard.tick).toBe(6);
  expect(yard.blocks).toEqual([2, 1, null, null]);
  expect(yard.pending).toBe(true);
  expect(yard.launched).toBe(2);

  // Independently at tick 4, [–,–,–,1], launched 1: the request arms for
  // ticket 2, then C wins the gate before admission can fire.
  const waiting = freezeYard({
    ...initial('dusk'),
    tick: 4,
    blocks: [null, null, null, 1],
    launched: 1,
  });
  const requested = freezeYard(command(waiting, 'dispatch'));
  expect(requested.tick).toBe(4);
  expect(requested.pending).toBe(true);
  expect(requested.blocks).toEqual([null, null, null, 1]);

  const moved = freezeYard(step(requested));
  expect(moved.tick).toBe(5);
  expect(moved.blocks).toEqual([1, null, null, null]);
  expect(moved.pending).toBe(true);
  expect(moved.launched).toBe(1);

  // Cancelled, the next step rolls the train Gate -> B.
  const cancelled = freezeYard(command(moved, 'dispatch'));
  expect(cancelled.pending).toBe(false);
  const afterCancel = freezeYard(step(cancelled));
  expect(afterCancel.tick).toBe(6);
  expect(afterCancel.blocks).toEqual([null, 1, null, null]);
  expect(afterCancel.launched).toBe(1);
  expect(afterCancel.pending).toBe(false);

  for (const original of [yard, waiting, requested, moved, cancelled, afterCancel]) {
    expect(Object.isFrozen(original)).toBe(true);
    expect(Object.isFrozen(original.blocks)).toBe(true);
  }
});

it.each([
  ['a train never moves twice in one step', { tick: 0, launched: 1, blocks: [1, null, null, null] }, [null, 1, null, null]],
  ['a full board never rotates', { tick: 0, launched: 4, blocks: [1, 2, 3, 4] }, [1, 2, 3, 4]],
  ['a train does not follow an exiting train', { tick: 0, launched: 2, blocks: [1, 2, null, null], outMask: 1 }, [1, null, null, null]],
  ['an incoming train is not ejected from the gate', { tick: 0, launched: 0, pending: true, blocks: [null, null, null, null] }, [1, null, null, null]],
])('%s', (name, overrides, expected) => {
  const yard = freezeYard({ ...initial('dusk'), ...overrides });
  const after = step(yard);
  expect(after.tick).toBe(1);
  expect(after.blocks).toEqual(expected);
  expect(yard.blocks).toEqual(overrides.blocks);
});

it.each(['misroutes', 'deadlock', 'clear', 'timeout'])('returns a terminal yard %s unchanged', (outcome) => {
  const done = freezeYard({ ...initial('dusk'), tick: 4, launched: 1, outcome });
  expect(step(done)).toBe(done);
});

it('settles each siding in station order with an immediate floor', () => {
  // Synthetic tick 8, [–,2,–,4], launched 4, delivered 2, score 20,
  // streak 3, mask 5. A is wrong and floors 20 to 0; C then earns
  // 100 + 5×6. Counters land on [130, 1, 3, 1] — never 75.
  const yard = freezeYard({
    ...initial('dusk'),
    tick: 8,
    blocks: [null, 2, null, 4],
    launched: 4,
    delivered: 2,
    score: 20,
    streak: 3,
    outMask: 5,
  });
  const after = step(yard);
  expect(after).not.toBe(yard);
  expect(after.tick).toBe(9);
  expect(after.blocks).toEqual([null, null, null, null]);
  expect([after.score, after.wrong, after.delivered, after.streak]).toEqual([130, 1, 3, 1]);
  expect(yard.score).toBe(20);
  expect(yard.streak).toBe(3);
  expect(yard.wrong).toBe(0);
  expect(yard.delivered).toBe(2);

  // Reverse ticket order, still station order: tick 12, [–,5,–,4],
  // launched 5, delivered 3, streak 3, score 360, mask 5. A earns 140
  // (due 15, tick 13, streak 3), C earns 150 (streak 4). 360 + 140 + 150
  // = 650 with the streak at 5.
  const reversed = freezeYard({
    ...initial('dusk'),
    tick: 12,
    blocks: [null, 5, null, 4],
    launched: 5,
    delivered: 3,
    streak: 3,
    score: 360,
    outMask: 5,
  });
  const afterReversed = step(reversed);
  expect(afterReversed.tick).toBe(13);
  expect([afterReversed.score, afterReversed.wrong, afterReversed.delivered, afterReversed.streak]).toEqual([650, 0, 5, 5]);
  expect(afterReversed.late).toBe(0);

  // Sorting by id would settle ticket 3 at C before ticket 5 at A: C is
  // wrong and floors 20 to 0, then A pays 100 + 5×2 with an empty
  // streak, landing on 110. Station order settles A first (+140) and
  // only then subtracts 75, landing on 85 with the streak reset.
  const mixed = freezeYard({
    ...initial('dusk'),
    tick: 12,
    blocks: [null, 5, null, 3],
    launched: 5,
    delivered: 3,
    streak: 3,
    score: 20,
    outMask: 5,
  });
  const afterMixed = step(mixed);
  expect([afterMixed.score, afterMixed.wrong, afterMixed.delivered, afterMixed.streak]).toEqual([85, 1, 4, 0]);

  // SWITCHYARD-03's first exit pays 40 and increments late once: tick 6,
  // [2,1,–,–], launched 2, pending, A open. Ticket 1 (due 5) leaves at
  // tick 7 with r = −2, paying max(10, 60 + 10×(−2)) = 40.
  const third = freezeYard({
    ...initial('dusk'),
    tick: 6,
    blocks: [2, 1, null, null],
    launched: 2,
    pending: true,
    outMask: 1,
  });
  const afterThird = step(third);
  expect(afterThird.tick).toBe(7);
  expect(afterThird.blocks).toEqual([2, null, null, null]);
  expect(afterThird.score).toBe(40);
  expect(afterThird.late).toBe(1);
  expect(afterThird.delivered).toBe(1);
  expect(afterThird.streak).toBe(0);

  // Zero streak and zero counters, ticket 1 at A with the point open:
  // stepping from ticks 4, 5 and 10 pays 100, 50 and 10, and only the
  // last two are late.
  const payouts = [];
  const lates = [];
  for (const from of [4, 5, 10]) {
    const solo = freezeYard({
      ...initial('dusk'),
      tick: from,
      launched: 1,
      blocks: [null, 1, null, null],
      outMask: 1,
    });
    const afterSolo = step(solo);
    payouts.push(afterSolo.score);
    lates.push(afterSolo.late);
  }
  expect(payouts).toEqual([100, 50, 10]);
  expect(lates).toEqual([0, 1, 1]);
});

it.each([
  [
    'a wrong exit at B floors the score and clears the streak',
    { tick: 4, launched: 1, delivered: 3, streak: 4, score: 30, blocks: [null, null, 1, null], outMask: 2 },
    { score: 0, wrong: 1, delivered: 3, streak: 0, late: 0 },
  ],
  [
    'two wrong exits finish the tick even once wrong reaches two',
    { tick: 6, launched: 2, streak: 2, score: 200, blocks: [null, 3, 1, null], outMask: 3 },
    { score: 50, wrong: 2, delivered: 0, streak: 0, late: 0 },
  ],
  [
    'a correct A exit pays before a wrong B exit floors the score',
    { tick: 3, launched: 2, streak: 0, score: 0, blocks: [null, 5, 2, null], outMask: 3 },
    { score: 80, wrong: 1, delivered: 1, streak: 0, late: 0 },
  ],
])('%s', (name, overrides, expected) => {
  const yard = freezeYard({ ...initial('dusk'), ...overrides });
  const after = step(yard);
  expect(after.tick).toBe(overrides.tick + 1);
  expect(after.blocks).toEqual([null, null, null, null]);
  for (const key of Object.keys(expected)) {
    expect(after[key]).toBe(expected[key]);
  }
  expect(yard.score).toBe(overrides.score);
  expect(yard.streak).toBe(overrides.streak);
});

it('caps the streak bonus at five but never caps the streak counter', () => {
  // Ticket 1 at A, tick 4 → 5, r = 0, streak 7 going in: the bonus is
  // 10×min(5,7) = 50 and the counter still climbs to 8.
  const yard = freezeYard({
    ...initial('dusk'),
    tick: 4,
    launched: 1,
    blocks: [null, 1, null, null],
    outMask: 1,
    streak: 7,
    score: 100,
  });
  const after = step(yard);
  expect(after.score).toBe(250);
  expect(after.streak).toBe(8);
});