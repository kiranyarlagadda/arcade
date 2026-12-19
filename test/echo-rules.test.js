import { describe, expect, it } from 'vitest';

import { ROWS, TEMPOS, calibrate, judge, phaseAt } from '../src/games/echo/rules.js';

describe('echo rules', () => {
  it('ECHO-01 partitions both orchards without drift', () => {
    // Exports are frozen.
    expect(Object.isFrozen(ROWS)).toBe(true);
    expect(Object.isFrozen(TEMPOS)).toBe(true);
    expect(Object.isFrozen(TEMPOS.grove)).toBe(true);
    expect(Object.isFrozen(TEMPOS.dusk)).toBe(true);

    // Grove (P = 600) lands exactly on the exclusive pulse limits
    // 2, 10, 12, 20, 22: count 0–1, call 2–9, ready 10–11,
    // answer 12–19, review 20–21, end from 22 on.
    const groveTimes = [0, 1199, 1200, 5999, 6000, 7199, 7200, 11999, 12000, 13199, 13200];
    const grovePhases = [
      'count', 'count', 'call', 'call', 'ready', 'ready',
      'answer', 'answer', 'review', 'review', 'end',
    ];
    expect(groveTimes.map((t) => phaseAt(t, 600))).toEqual(grovePhases);

    // Dusk (P = 420): pulse 20 opens at 8400 ms, the pulse-22 sentinel at 9240 ms.
    expect(phaseAt(8399, 420)).toBe('answer');
    expect(phaseAt(8400, 420)).toBe('review');
    expect(phaseAt(9240, 420)).toBe('end');

    // Named tempo fields with the literal spec values.
    expect(TEMPOS.grove).toEqual({ P: 600, perfect: 55, good: 140 });
    expect(TEMPOS.dusk).toEqual({ P: 420, perfect: 40, good: 100 });

    // Eight rows of eight characters drawn only from ASDF and dots,
    // copied in order.
    expect(ROWS).toEqual([
      'A.S.A...',
      'D.D.F.S.',
      'AS..D.F.',
      'F.DD.S.A',
      'S.A.FD.S',
      'AD.S.FFA',
      'F.SAD.SD',
      'DSFAA.DS',
    ]);
    const noteCounts = [];
    for (const row of ROWS) {
      expect(row).toMatch(/^[ASDF.]{8}$/);
      noteCounts.push(row.replace(/\./g, '').length);
    }
    expect(noteCounts).toEqual([3, 4, 4, 5, 5, 6, 6, 7]);

    // Whole-run durations: 8 rounds × 22 pulses at each tempo.
    expect(8 * 22 * TEMPOS.grove.P).toBe(105600);
    expect(8 * 22 * TEMPOS.dusk.P).toBe(73920);
  });

  it('ECHO-02 keeps the first eligible tap per flash', () => {
    // Start empty: the first seven inputs alone fall one sample short.
    expect(calibrate([979, 980, 1200, 1770, 2410, 3021, 3680])).toEqual({
      count: 5,
      candidate: null,
    });

    // Full dispatch order. 979 lands 221 ms before center 0 and is
    // rejected; 980 anchors center 0 at −220; the centered 1200
    // duplicate cannot replace it. Deltas: −220, −30, 10, 21, 80, 220.
    // Median (10 + 21) / 2 = 15.5 rounds to +16.
    expect(
      calibrate([979, 980, 1200, 1770, 2410, 3021, 3680, 4420, 5021, 6000]),
    ).toEqual({ count: 6, candidate: 16 });

    // Six centers from 1200 spaced 600 with uniform +150 errors:
    // median +150 clamps to +90.
    expect(calibrate([1350, 1950, 2550, 3150, 3750, 4350])).toEqual({
      count: 6,
      candidate: 90,
    });

    // The same centers with independent uniform −150 errors clamp to −90.
    expect(calibrate([1050, 1650, 2250, 2850, 3450, 4050])).toEqual({
      count: 6,
      candidate: -90,
    });

    // Errors −21, −20, −16, −15, 0, 1: the median pair averages to
    // −15.5, which Math.round carries to −15, not −16.
    expect(calibrate([1179, 1780, 2384, 2985, 3600, 4201])).toEqual({
      count: 6,
      candidate: -15,
    });
  });

  it('ECHO-03 gates before assigning the nearest pocket', () => {
    // Grove's first row with the literal grove numbers and offset 0.
    const row = 'A.S.A...';
    const P = 600;
    const perfect = 55;
    const good = 140;

    // Arrival-order dispatch. A7059 sits 141 ms before answer zero,
    // past the −good gate, and disappears without counting; F11860
    // lands exactly on 8P − good and disappears the same way.
    // D7060 claims pocket 0 before the matching A7060 arrives, so
    // that tap is an occupied extra — nothing sorts attempts for a
    // best match. S7800 falls on the rest in pocket 1 and F11859
    // maps to index 8: three extras in all.
    const attempts = [
      ['A', 7059],
      ['D', 7060],
      ['A', 7060],
      ['S', 7800],
      ['S', 8455],
      ['A', 9656],
      ['F', 11859],
      ['F', 11860],
    ];
    expect(judge(row, attempts, P, perfect, good, 0)).toEqual({
      slots: [
        ['D', -140, 'wrong'],
        null,
        ['S', 55, 'perfect'],
        null,
        ['A', 56, 'good'],
        null,
        null,
        null,
      ],
      extras: 3,
    });

    // Fresh trial at offset +80: A7280 corrects to x = 0.
    expect(judge(row, [['A', 7280]], P, perfect, good, 80)).toEqual({
      slots: [['A', 0, 'perfect'], null, null, null, null, null, null, null],
      extras: 0,
    });

    // Fresh trial at offset −90: A6970 corrects to x = −140 while the
    // round is still Ready — pocket 0 is claimable before answer zero.
    expect(phaseAt(6970, P)).toBe('ready');
    expect(judge(row, [['A', 6970]], P, perfect, good, -90)).toEqual({
      slots: [['A', -140, 'good'], null, null, null, null, null, null, null],
      extras: 0,
    });
  });
});