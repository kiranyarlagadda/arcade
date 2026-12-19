import { describe, expect, it } from 'vitest';

import { ROWS, TEMPOS, phaseAt } from '../src/games/echo/rules.js';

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
});