import { expect, it } from 'vitest';
import { CHARTS, cellIndex, chart, species } from '../src/games/undertow/charts.js';
import { initial } from '../src/games/undertow/rules.js';

it('UNDERTOW-01 preserves chart slots and fresh deck records', () => {
  // Two fresh deck records: distinct objects, each equal to the literal deck state.
  const first = initial();
  const second = initial();
  expect(first).not.toBe(second);
  expect(first).toEqual({ phase: 'deck', dive: 1, x: 4, y: 0, tick: 0, air: 32, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  expect(second).toEqual({ phase: 'deck', dive: 1, x: 4, y: 0, tick: 0, air: 32, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });

  // One-based dives read zero-based slots; each tuple lists tank, period, upper sign and cells.
  expect(chart(1)).toBe(CHARTS[0]);
  expect(chart(2)).toBe(CHARTS[1]);
  expect(chart(3)).toBe(CHARTS[2]);
  expect(CHARTS).toEqual([
    [32, 3, 1, ['42', '53', '46', '48', '14', '76', '28']],
    [29, 2, -1, ['32', '25', '08', '63', '44', '57', '78']],
    [26, 2, 1, ['52', '64', '88', '13', '34', '26', '47']],
  ]);

  // Mirror lookups concatenate String(x) and String(y); missing cells return -1.
  expect([cellIndex(2, 0, 8), cellIndex(2, 8, 0), cellIndex(2, 7, 8)]).toEqual([2, -1, 6]);

  // Depth sets shape and base points: rows 2 to 8 map to species and points.
  expect([2, 3, 4, 5, 6, 7, 8].map(species)).toEqual([
    ['pearl', 20],
    ['fan', 50],
    ['fan', 50],
    ['eel', 100],
    ['eel', 100],
    ['crown', 180],
    ['crown', 180],
  ]);

  // Seven unique legal cells per chart, held in deeply frozen nested arrays.
  expect(Object.isFrozen(CHARTS)).toBe(true);
  for (const tuple of CHARTS) {
    expect(Object.isFrozen(tuple)).toBe(true);
    const cells = tuple[3];
    expect(Object.isFrozen(cells)).toBe(true);
    expect(cells).toHaveLength(7);
    expect(new Set(cells).size).toBe(7);
    for (const cell of cells) {
      expect(cell).toMatch(/^[0-8][0-8]$/);
    }
  }
  expect(() => {
    CHARTS[0][3][0] = '99';
  }).toThrow(TypeError);
  expect(CHARTS[0][3][0]).toBe('42');

  // No animal sits at the hatch.
  for (let dive = 1; dive <= 3; dive += 1) {
    expect(cellIndex(dive, 4, 0)).toBe(-1);
  }
});