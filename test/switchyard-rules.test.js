import { it, expect } from 'vitest';

import { schedule, initial } from '../src/games/switchyard/rules.js';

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