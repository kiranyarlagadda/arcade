import { expect, it } from 'vitest';
import { COURSES, GATES } from '../src/games/drift/course.js';
import { newRun, wrap } from '../src/games/drift/rules.js';

it('creates isolated starts and eight signed salt gates', () => {
  // Each row is [x, y, nx, ny, cue]; normals must have exact zeros.
  const rows = [
    [60, 0, 1, 0, 'Straight'],
    [150, 0, 1, 0, 'Right'],
    [185, 100, 0, 1, 'Right'],
    [120, 175, -1, 0, 'Straight'],
    [0, 175, -1, 0, 'Right'],
    [-50, 80, 0, -1, 'Left'],
    [-120, 20, -1, 0, 'Straight'],
    [-240, 20, -1, 0, 'Finish'],
  ];

  expect(GATES).toHaveLength(8);
  for (let i = 0; i < rows.length; i += 1) {
    const [x, y, nx, ny, cue] = rows[i];
    expect(GATES[i].x).toBe(x);
    expect(GATES[i].y).toBe(y);
    expect(GATES[i].nx).toBe(nx);
    expect(GATES[i].ny).toBe(ny);
    expect(GATES[i].cue).toBe(cue);
  }
  expect(Object.isFrozen(GATES)).toBe(true);
  for (let i = 0; i < GATES.length; i += 1) {
    expect(Object.isFrozen(GATES[i])).toBe(true);
  }

  expect(COURSES.wide).toEqual({ halfWidth: 14, gold: 1800, silver: 2160 });
  expect(COURSES.needle).toEqual({ halfWidth: 5, gold: 1650, silver: 1860 });
  expect(Object.isFrozen(COURSES)).toBe(true);

  // Fresh import: two calls give isolated runs with the exact start state.
  const first = newRun();
  const second = newRun();
  const start = {
    ticks: 0,
    x: 0,
    y: 0,
    h: 0,
    a: 0,
    v: 0,
    next: 0,
    splits: [],
    recoveries: 0,
    outcome: 'live',
  };
  expect(first).toEqual(start);
  expect(second).toEqual(start);

  // Push 145 onto the first splits; the second stays empty.
  first.splits.push(145);
  expect(first.splits).toEqual([145]);
  expect(second.splits).toEqual([]);
  expect(first.splits).not.toBe(second.splits);

  // JS remainder alone breaks negative inputs; positive modulo wins.
  const degrees = [-541, -180, 180, 540];
  const expected = [179, -180, -180, -180];
  for (let i = 0; i < degrees.length; i += 1) {
    expect(wrap(degrees[i])).toBe(expected[i]);
  }
});