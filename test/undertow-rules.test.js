// @vitest-environment node
import { expect, it } from 'vitest';
import { CHARTS, cellIndex, chart, species } from '../src/games/undertow/charts.js';
import { forecast, move } from '../src/games/undertow/motion.js';
import { cargo, collect, initial, launch, settle, step } from '../src/games/undertow/rules.js';

/** Superscript digits repeat the stroke before them in a route string. */
const SUPERSCRIPTS = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };

/**
 * Folds step across a route for one already-launched dive: every character
 * is a stroke, '.' waits, and a run of superscript digits repeats the
 * stroke before it that many times. Exactly one launch per dive happens
 * before the fold; the fold never launches on its own.
 * @param {object} s the wet state at the start of the route
 * @param {string} route the strokes, with optional superscript exponents
 * @returns {object} the state after the last stroke of the route
 */
function replay(s, route) {
  const strokes = route.replace(/([DULR.])([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g,
    (all, stroke, exponent) => stroke.repeat([...exponent].map((digit) => SUPERSCRIPTS[digit]).join('')));
  let folded = s;
  for (const stroke of strokes) folded = step(folded, stroke);
  return folded;
}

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

it('UNDERTOW-05 grants the hatch priority and retains fatal catches', () => {
  // The launch forces its own Down: a requested Up at tick 0 still swims
  // out of hatch 40 into 41 on tick one, costing the single mark of air.
  const launched = Object.freeze(launch(initial()));
  const first = step(launched, 'U');
  expect([first.phase, first.x, first.y, first.tick, first.air]).toEqual(['wet', 4, 1, 1, 31]);
  expect(launched).toEqual({ phase: 'wet', dive: 1, x: 4, y: 0, tick: 0, air: 32, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });

  // Tick 2 at 41 with six air and an empty mask, Down: the swim crosses the
  // pearl at 42 and the pulse carries into 52, so that chamber is passed and
  // never taken. The stored column and row are the drifted pair, not the
  // swim's intermediate 42.
  const passIn = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 1, tick: 2, air: 6, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const passed = step(passIn, 'D');
  expect(passed).toEqual({ phase: 'wet', dive: 1, x: 5, y: 2, tick: 3, air: 5, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  expect(passIn).toEqual({ phase: 'wet', dive: 1, x: 4, y: 1, tick: 2, air: 6, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });

  // Tick 12 at 41 with one air and mask 3, Up: the swim reaches hatch 40 on
  // the last mark, so the hatch settles ahead of any loss. 70 base plus 10
  // pairs plus no air bonus banks 80, and the tank stays at zero.
  const hatchIn = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 1, tick: 12, air: 1, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const hatched = step(hatchIn, 'U');
  expect([hatched.phase, hatched.x, hatched.y, hatched.air, hatched.bank]).toEqual(['receipt', 4, 0, 0, 80]);
  expect([hatched.lastAward, hatched.landed, hatched.returns, hatched.taken, hatched.dive]).toEqual([80, 2, 1, 3, 1]);
  expect(hatchIn).toEqual({ phase: 'wet', dive: 1, x: 4, y: 1, tick: 12, air: 1, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });

  // The same stroke at 51 strikes the ice above slack row 1 and stays put,
  // so the depleted mark ends the expedition lost at 51 with the bank and
  // the held mask untouched.
  const iceIn = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 1, tick: 12, air: 1, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const iced = step(iceIn, 'U');
  expect([iced.phase, iced.x, iced.y, iced.air, iced.bank, iced.taken]).toEqual(['lost', 5, 1, 0, 0, 3]);
  expect(iceIn).toEqual({ phase: 'wet', dive: 1, x: 5, y: 1, tick: 12, air: 1, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });

  // Tick 5 at 55 with mask 3, Down: the deep pulse pushes into 46 and the
  // third chamber pressurizes. Starting from four air the press empties the
  // tank; starting from one air the ordinary depletion empties it first and
  // the catch is still recorded. Both end lost at 46 on tick 6, mask 7,
  // with no air left.
  const catchIn = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 4, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const pressed = step(catchIn, 'D');
  expect([pressed.phase, pressed.x, pressed.y, pressed.tick, pressed.taken, pressed.air]).toEqual(['lost', 4, 6, 6, 7, 0]);
  const depletedIn = Object.freeze({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 1, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  const depleted = step(depletedIn, 'D');
  expect([depleted.phase, depleted.x, depleted.y, depleted.tick, depleted.taken, depleted.air]).toEqual(['lost', 4, 6, 6, 7, 0]);
  expect(catchIn).toEqual({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 4, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  expect(depletedIn).toEqual({ phase: 'wet', dive: 1, x: 5, y: 5, tick: 5, air: 1, taken: 3, bank: 0, landed: 0, returns: 0, lastAward: 0 });

  // Nothing underwater ever settles: every depleted stroke below the hatch
  // ends lost and banks, lands and returns nothing, while the hatch stroke
  // above is the only one that reaches a receipt.
  expect([iced.landed, iced.returns, iced.bank]).toEqual([0, 0, 0]);
  expect([pressed.landed, pressed.returns, pressed.bank]).toEqual([0, 0, 0]);
  expect([depleted.landed, depleted.returns, depleted.bank]).toEqual([0, 0, 0]);
  expect([hatched.landed, hatched.returns, hatched.bank]).toEqual([2, 1, 80]);

  // Non-wet calls are rejected by identity: the deck, the receipt, the loss
  // and a finished expedition each hand back the very record they were given.
  const deck = Object.freeze(initial());
  const done = Object.freeze({ phase: 'complete', dive: 3, x: 4, y: 0, tick: 9, air: 4, taken: 127, bank: 1062, landed: 10, returns: 3, lastAward: 288 });
  expect(step(deck, 'D')).toBe(deck);
  expect(step(hatched, 'D')).toBe(hatched);
  expect(step(iced, 'D')).toBe(iced);
  expect(step(done, 'D')).toBe(done);
});

it('UNDERTOW-06 banks 1062 across three charts and protects earlier hauls', () => {
  // Dive 1 Glass: exactly one launch, then the eight Downs of the route.
  // The cargo checkpoints at ticks 3, 6 and 8 read cell, air, mask and
  // subtotal in that order.
  let s = replay(launch(initial()), 'D³');
  expect(s.tick).toBe(3);
  expect([s.x * 10 + s.y, s.air, s.taken, cargo(1, s.taken).subtotal]).toEqual([53, 29, 3, 80]);

  s = replay(s, 'D³');
  expect(s.tick).toBe(6);
  expect([s.x * 10 + s.y, s.air, s.taken, cargo(1, s.taken).subtotal]).toEqual([46, 23, 7, 200]);

  s = replay(s, 'D²');
  expect(s.tick).toBe(8);
  expect([s.x * 10 + s.y, s.air, s.taken, cargo(1, s.taken).subtotal]).toEqual([48, 18, 15, 410]);

  // Ticks 9 to 16: eight Ups ride the reversed pulses home and settle at
  // hatch 40 on tick 16, banking 350 base + 60 pairs + 20 air = 430.
  s = replay(s, 'U⁸');
  expect([s.phase, s.tick, s.air]).toEqual(['receipt', 16, 10]);
  expect([s.lastAward, s.bank]).toEqual([430, 430]);
  const glassAward = cargo(1, s.taken);
  expect([glassAward.base, glassAward.pairs, s.lastAward - glassAward.subtotal]).toEqual([350, 60, 20]);
  const glassReceipt = s;

  // Dive 2 Mirror: the fresh launch keeps the Glass haul, and eight Downs
  // then seven Ups stop at 11 on tick 15 with air 11 and mask 7.
  s = replay(launch(s), 'D⁸U⁷');
  expect(s.tick).toBe(15);
  expect([s.x * 10 + s.y, s.air, s.taken]).toEqual([11, 11, 7]);

  // Ticks 16 to 19: three Rights cross slack row 1 and the last Up settles
  // at hatch 40 on tick 19: 300 base + 30 pairs + 14 air = 344 banks 774.
  s = replay(s, 'RRRU');
  expect([s.phase, s.tick, s.air]).toEqual(['receipt', 19, 7]);
  expect([s.lastAward, s.bank]).toEqual([344, 774]);
  const mirrorAward = cargo(2, s.taken);
  expect([mirrorAward.base, mirrorAward.pairs, s.lastAward - mirrorAward.subtotal]).toEqual([300, 30, 14]);

  // Dive 3 Trench: eight Downs, seven Ups, three Lefts and one Up complete
  // the expedition on tick 19 with 250 base + 30 pairs + 8 air = 288,
  // banking 1062 with ten landed and three returns.
  s = replay(launch(s), 'D⁸U⁷LLLU');
  expect([s.phase, s.tick, s.air]).toEqual(['complete', 19, 4]);
  expect([s.lastAward, s.bank, s.landed, s.returns]).toEqual([288, 1062, 10, 3]);
  const trenchAward = cargo(3, s.taken);
  expect([trenchAward.base, trenchAward.pairs, s.lastAward - trenchAward.subtotal]).toEqual([250, 30, 8]);

  // Fork the Glass receipt: twenty Down strokes fold back the very same
  // receipt, and the frozen fork still reads phase receipt, tick 16.
  const forked = Object.freeze({ ...glassReceipt });
  let echoed = forked;
  for (let i = 0; i < 20; i += 1) echoed = step(echoed, 'D');
  expect(echoed).toEqual(forked);
  expect([forked.phase, forked.tick, forked.bank]).toEqual(['receipt', 16, 430]);

  // A Mirror fork off the same receipt drowns on slack row 1: one Down
  // then twenty-eight waits drain the 29-mark tank, losing at 41 while the
  // earlier hauls stay protected at 430 banked, four landed, one return.
  const drowned = replay(launch(forked), 'D' + '.'.repeat(28));
  expect([drowned.phase, drowned.x * 10 + drowned.y, drowned.air]).toEqual(['lost', 41, 0]);
  expect([drowned.bank, drowned.landed, drowned.returns]).toEqual([430, 4, 1]);

  // Both endings ignore step and launch: the drowned fork and the finished
  // expedition hand back the very record they were given for twenty more
  // strokes and for any launch, while the receipt fork already ignored its
  // twenty Downs above.
  let ignored = drowned;
  for (let i = 0; i < 20; i += 1) ignored = step(ignored, 'R');
  expect(ignored).toEqual(drowned);
  expect(launch(drowned)).toBe(drowned);
  let finished = s;
  for (let i = 0; i < 20; i += 1) finished = step(finished, 'U');
  expect(finished).toEqual(s);
  expect(launch(s)).toBe(s);

  // Glass DDDUUULU: the third Up strikes ice outside column 4 and stays at
  // 51, L walks back to the hatch column, and the eighth stroke banks
  // 70 base + 10 pairs + 48 air = 128.
  const detour = replay(launch(initial()), 'DDDUUULU');
  expect([detour.phase, detour.tick, detour.air, detour.lastAward]).toEqual(['receipt', 8, 24, 128]);

  // Glass at 43 on tick 6 with nine air: the first two waits hold the cell
  // at eight and seven air, and the third wait lands the reversed pulse
  // that drifts into 33 at six air.
  let waiting = Object.freeze({ phase: 'wet', dive: 1, x: 4, y: 3, tick: 6, air: 9, taken: 0, bank: 0, landed: 0, returns: 0, lastAward: 0 });
  waiting = step(waiting, '.');
  expect([waiting.x * 10 + waiting.y, waiting.air]).toEqual([43, 8]);
  waiting = step(waiting, '.');
  expect([waiting.x * 10 + waiting.y, waiting.air]).toEqual([43, 7]);
  waiting = step(waiting, '.');
  expect([waiting.x * 10 + waiting.y, waiting.air]).toEqual([33, 6]);
});