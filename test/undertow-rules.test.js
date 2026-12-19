import { expect, it } from 'vitest';
import { CHARTS, cellIndex, chart, species } from '../src/games/undertow/charts.js';
import { forecast, move } from '../src/games/undertow/motion.js';
import { cargo, collect, initial, launch, settle } from '../src/games/undertow/rules.js';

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

it('UNDERTOW-02 swims before signed paired pulses and clamps twice', () => {
  // Glass is dive 1: period 3, upper sign +1. From the pre-step tick the
  // upper sign flips after every two completed pulses, and each of these
  // ticks sits exactly one stroke from the next pulse.
  expect([2, 5, 8, 11, 14].map(tick => forecast(1, tick).upper)).toEqual([1, 1, -1, -1, 1]);
  expect([2, 5, 8, 11, 14].map(tick => forecast(1, tick).inTicks)).toEqual([1, 1, 1, 1, 1]);

  // Tick 6 sits on a pulse; in field order {inTicks, upper, deep} it
  // forecasts [3, -1, 1]: three strokes to pulse three, whose sign is -1.
  const six = forecast(1, 6);
  expect([six.inTicks, six.upper, six.deep]).toEqual([3, -1, 1]);

  // Glass from 44 at tick 2, Down: the swim crosses into 45, then deep
  // water at row 5 pushes against S one column into 35.
  expect(move(1, 2, 4, 4, 'D')).toEqual({ swimX: 4, swimY: 5, x: 3, y: 5, pushed: true });

  // Glass from 83 at tick 8, Right: the swim clamps at the wall first, then
  // the drift of pulse three carries to 73. Combining the offsets before
  // clamping would wrongly leave 83.
  expect(move(1, 8, 8, 3, 'R')).toEqual({ swimX: 8, swimY: 3, x: 7, y: 3, pushed: true });

  // Glass from 83 at tick 2, Right: the drift presses into the wall clamp,
  // so the stroke ends at 83 with pushed still true.
  expect(move(1, 2, 8, 3, 'R')).toEqual({ swimX: 8, swimY: 3, x: 8, y: 3, pushed: true });

  // Glass from 51 at tick 2, Up: row 1 outside column 4 is ice, so the swim
  // stays at 51 and slack row 1 never drifts - pushed stays false.
  expect(move(1, 2, 5, 1, 'U')).toEqual({ swimX: 5, swimY: 1, x: 5, y: 1, pushed: false });

  // Mirror is dive 2: period 2, upper sign -1. From 41 at tick 1, Down
  // swims to row 2 and the upper stream follows S into 32.
  expect(move(2, 1, 4, 1, 'D')).toEqual({ swimX: 4, swimY: 2, x: 3, y: 2, pushed: true });
});

it('UNDERTOW-03 charges each new chamber from the third exactly once', () => {
  // Glass, starting post-cost air 12 with mask 0. Each feed places the
  // diver on one isolated cell and carries forward just the air and mask
  // from the previous result, so no further tick costs enter the run.
  const wet = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 0, tick: 0, air: 12, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const feed = (state, cell) => Object.freeze({ ...state, x: Number(cell[0]), y: Number(cell[1]) });

  const firstIn = feed(wet, '28');
  const first = collect(firstIn);
  const secondIn = feed(first, '42');
  const second = collect(secondIn);
  const thirdIn = feed(second, '46');
  const third = collect(thirdIn);
  const fourthIn = feed(third, '46');
  const fourth = collect(fourthIn);
  const fifthIn = feed(fourth, '14');
  const fifth = collect(fifthIn);

  // mask and air after each feed: the third and fifth catches press three
  // air each, and the repeated 46 presses nothing.
  expect([first, second, third, fourth, fifth].map((s) => [s.taken, s.air]))
    .toEqual([[64, 12], [65, 12], [69, 9], [69, 9], [85, 6]]);

  // A pickup returns a fresh record; the repeated cell returns the record
  // it was handed back unchanged.
  expect(first).not.toBe(firstIn);
  expect(fourth).toBe(fourthIn);

  // Four chambers held: 20 + 50 + 100 + 180 base points plus the pair bonus.
  expect(cargo(1, 85)).toEqual({ n: 4, base: 350, pairs: 60, subtotal: 410 });

  // An unoccupied cell changes nothing at all.
  const emptyIn = feed(fifth, '43');
  const empty = collect(emptyIn);
  expect(empty).toBe(emptyIn);
  expect([empty.taken, empty.air]).toEqual([85, 6]);

  // With air 1 and mask 65, the press at 46 saturates at zero air and the
  // phase stays wet: phase decisions belong to ticket 05.
  const pressed = collect(feed({ ...wet, air: 1, taken: 65 }, '46'));
  expect([pressed.taken, pressed.air, pressed.phase]).toEqual([69, 0, 'wet']);
});

it('UNDERTOW-04 settles once and advances only on fresh launch', () => {
  // Launch from deck enters wet at hatch cell 40 with tick 0, the Glass
  // tank refilled, mask and award cleared, and the zero totals preserved.
  const launched = launch(initial());
  expect([launched.phase, launched.dive, launched.x, launched.y]).toEqual(['wet', 1, 4, 0]);
  expect([launched.tick, launched.air, launched.taken, launched.lastAward]).toEqual([0, 32, 0, 0]);
  expect([launched.bank, launched.landed, launched.returns]).toEqual([0, 0, 0]);

  // Settling immediately at tick 0 is invalid: the very same wet object
  // comes back and no return has been counted.
  const settledEarly = settle(launched);
  expect(settledEarly).toBe(launched);
  expect(settledEarly.returns).toBe(0);

  // A Glass wet at 40, tick 8, air 24, mask 3 and zero totals settles into
  // a receipt on dive 1: 70 base + 10 pairs + 48 air = 128, two landed,
  // one return, with the tank and mask kept for display.
  const glass = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 0, tick: 8, air: 24, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const receipt = settle(glass);
  expect(receipt.phase).toBe('receipt');
  expect(receipt.dive).toBe(1);
  expect(receipt.lastAward).toBe(128);
  expect(receipt.bank).toBe(128);
  expect(receipt.landed).toBe(2);
  expect(receipt.returns).toBe(1);
  expect([receipt.air, receipt.taken]).toEqual([24, 3]);

  // Settling twice more is invalid: the identical receipt comes back.
  const again = settle(receipt);
  expect(again).toBe(receipt);
  expect(settle(again)).toBe(receipt);

  // Two launches: the fresh launch from the receipt enters Mirror at 40
  // with tick 0, air 29, cleared mask and award, and the totals preserved;
  // the second launch from wet is invalid and changes nothing.
  const wetMirror = launch(receipt);
  const mirrorAgain = launch(wetMirror);
  expect(mirrorAgain).toBe(wetMirror);
  expect([wetMirror.phase, wetMirror.dive, wetMirror.x, wetMirror.y]).toEqual(['wet', 2, 4, 0]);
  expect([wetMirror.tick, wetMirror.air, wetMirror.taken, wetMirror.lastAward]).toEqual([0, 29, 0, 0]);
  expect([wetMirror.bank, wetMirror.landed, wetMirror.returns]).toEqual([128, 2, 1]);

  // An empty Mirror return at tick 2 with 27 air banks nothing: no free
  // oxygen points, and the totals advance by the return only.
  const emptyIn = Object.freeze({ phase: 'wet', dive: 2, x: 4, y: 0, tick: 2, air: 27, taken: 0, bank: 128, landed: 2, returns: 1, lastAward: 0 });
  const emptyReceipt = settle(emptyIn);
  expect(emptyReceipt.phase).toBe('receipt');
  expect(emptyReceipt.lastAward).toBe(0);
  expect([emptyReceipt.bank, emptyReceipt.landed, emptyReceipt.returns]).toEqual([128, 2, 2]);
});