// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  ROWS, TEMPOS, advance, attempt, begin, calibrate, judge, phaseAt, recover, step, summarize, totals,
} from '../src/games/echo/rules.js';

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

  it('ECHO-04 floors rest penalties before adding the next apple', () => {
    // Fresh first row for every sequence; the helper adds the 12P
    // answer lead to each relative time — 7200 in grove, 5040 in
    // dusk — then judges at offset 0 and summarizes the closed round.
    const harvest = (tempo, answers) => {
      const row = ROWS[0];
      const { P, perfect, good } = TEMPOS[tempo];
      const attempts = answers.map(([key, x]) => [key, 12 * P + x]);
      return summarize(row, judge(row, attempts, P, perfect, good, 0));
    };

    // A−55, S1255 and A2400 land dead-center: three perfects, clean
    // and gold, 300 + 100 bonus = 400.
    const first = harvest('grove', [['A', -55], ['S', 1255], ['A', 2400]]);
    expect(first).toEqual({
      perfect: 3, good: 0, wrong: 0, missed: 0, extras: 0,
      clean: true, gold: true, score: 400,
    });

    // The same three notes at the good boundary: three goods, clean
    // but not gold, 180 + 100 = 280.
    const second = harvest('grove', [['A', -140], ['S', 1340], ['A', 2344]]);
    expect(second).toEqual({
      perfect: 0, good: 3, wrong: 0, missed: 0, extras: 0,
      clean: true, gold: false, score: 280,
    });

    // A−141 falls past the −good gate and vanishes without counting;
    // S1059 and A2541 each drift 141 ms past good into extras,
    // leaving all three notes untouched. −50 floors to 0.
    const third = harvest('grove', [['A', -141], ['S', 1059], ['A', 2541]]);
    expect(third).toEqual({
      perfect: 0, good: 0, wrong: 0, missed: 3, extras: 2,
      clean: false, gold: false, score: 0,
    });

    // D0 claims pocket 0 wrong before the matching A0 can, so A0 is
    // an occupied extra: 200 − 25 = 175 with one wrong, one extra.
    const fourth = harvest('grove', [['D', 0], ['A', 0], ['S', 1200], ['A', 2400]]);
    expect(fourth).toEqual({
      perfect: 2, good: 0, wrong: 1, missed: 0, extras: 1,
      clean: false, gold: false, score: 175,
    });

    // S600 rests and F4659 maps to pocket 8: two extras. F4660 sits
    // exactly on 8P − good and is excluded by the gate. 300 − 50 = 250,
    // no clean apple despite three perfects.
    const fifth = harvest('grove', [
      ['A', 0], ['S', 600], ['S', 1200], ['A', 2400], ['F', 4659], ['F', 4660],
    ]);
    expect(fifth).toEqual({
      perfect: 3, good: 0, wrong: 0, missed: 0, extras: 2,
      clean: false, gold: false, score: 250,
    });

    // Dusk lead is 5040: A40 is perfect (|40| ≤ 40), S941 drifts 101
    // ms past the dusk good radius into an extra, A1580 lands −100
    // for good; pocket 2 stays missed. 100 + 60 − 25 = 135.
    const dusk = harvest('dusk', [['A', 40], ['S', 941], ['A', 1580]]);
    expect(dusk).toEqual({
      perfect: 1, good: 1, wrong: 0, missed: 1, extras: 1,
      clean: false, gold: false, score: 135,
    });

    // A0 is perfect; F600 through F604 all fall on the pocket-1 rest
    // for five extras. 100 − 125 floors to 0 with pockets 2 and 4 missed.
    const seventh = harvest('grove', [
      ['A', 0], ['F', 600], ['F', 601], ['F', 602], ['F', 603], ['F', 604],
    ]);
    expect(seventh).toEqual({
      perfect: 1, good: 0, wrong: 0, missed: 2, extras: 5,
      clean: false, gold: false, score: 0,
    });

    // Last record then first: 0 + 400, one clean apple, no crown.
    const pair = totals([seventh, first]);
    expect(pair).toEqual({
      perfect: 4, good: 0, wrong: 0, missed: 2, extras: 5,
      score: 400, apples: 1, crown: false,
    });
    expect(pair.score).toBe(400);
    expect(pair.apples).toBe(1);
    expect(pair.crown).toBe(false);

    // Eight silent rows miss every note: 3 + 4 + 4 + 5 + 5 + 6 + 6 + 7
    // = 40 misses, score 0, no apples, no crown.
    const silent = ROWS.map((row) => {
      const { P, perfect, good } = TEMPOS.grove;
      return summarize(row, judge(row, [], P, perfect, good, 0));
    });
    const across = totals(silent);
    expect(across).toEqual({
      perfect: 0, good: 0, wrong: 0, missed: 40, extras: 0,
      score: 0, apples: 0, crown: false,
    });
    expect(across.missed).toBe(40);
    expect(across.score).toBe(0);
  });

  it('ECHO-05 commits each phrase exactly once', () => {
    // Grove from origin 1000: pulse 20 opens at 13000, pulse 22 at
    // 14200, and row one's three notes center at 8200, 9400 and
    // 10600. The run begins at count with empty arrays.
    let s = begin('grove', 0, 1000);
    expect(s.mode).toBe('grove');
    expect(s.offset).toBe(0);
    expect(s.origin).toBe(1000);
    expect(s.round).toBe(0);
    expect(s.phase).toBe('count');
    expect(s.attempts).toEqual([]);
    expect(s.records).toEqual([]);
    expect(s.stats).toEqual({
      perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0,
      score: 0, apples: 0, crown: false,
    });

    // Dispatch the three row-one taps at their event times.
    s = attempt(s, 'A', 8200, 8200);
    s = attempt(s, 'S', 9400, 9400);
    s = attempt(s, 'A', 10600, 10600);
    expect(s.attempts).toEqual([['A', 7200], ['S', 8400], ['A', 9600]]);

    // The commit lands exactly at pulse 20, once.
    s = advance(s, 12999);
    expect(s.records).toEqual([]);
    s = advance(s, 13000);
    expect(s.records).toHaveLength(1);
    expect(s.records[0].score).toBe(400);
    s = advance(s, 13001);
    expect(s.records).toHaveLength(1);
    expect(s.records[0].score).toBe(400);

    // A pre-close timestamp delivered after review reopens nothing.
    const closed = s;
    s = attempt(s, 'A', 10600, 13002);
    expect(s).toEqual(closed);

    // Pulse 22 at 14217 rolls the round: the origin gains exactly
    // 13200 and round one begins with empty attempts.
    s = advance(s, 14217);
    expect(s.round).toBe(1);
    expect(s.origin).toBe(14200);
    expect(s.attempts).toEqual([]);

    // A separate run from zero drives every printed note of the grid
    // dead-center at 600 ms spacing — 3+4+4+5+5+6+6+7 = 40 perfect
    // hits, eight clean apples and the full 4800.
    const grid = [
      [[0, 'A'], [2, 'S'], [4, 'A']],
      [[0, 'D'], [2, 'D'], [4, 'F'], [6, 'S']],
      [[0, 'A'], [1, 'S'], [4, 'D'], [6, 'F']],
      [[0, 'F'], [2, 'D'], [3, 'D'], [5, 'S'], [7, 'A']],
      [[0, 'S'], [2, 'A'], [4, 'F'], [5, 'D'], [7, 'S']],
      [[0, 'A'], [1, 'D'], [3, 'S'], [5, 'F'], [6, 'F'], [7, 'A']],
      [[0, 'F'], [2, 'S'], [3, 'A'], [4, 'D'], [6, 'S'], [7, 'D']],
      [[0, 'D'], [1, 'S'], [2, 'F'], [3, 'A'], [4, 'A'], [6, 'D'], [7, 'S']],
    ];
    let t = begin('grove', 0, 0);
    for (let r = 0; r < grid.length; r += 1) {
      for (const [pulse, key] of grid[r]) {
        const at = r * 13200 + 7200 + pulse * 600;
        t = attempt(t, key, at, at);
      }
    }

    // 8 × 22 × 600 = 105600: the eighth round ends into terminal
    // results, and a further pulse changes nothing.
    t = advance(t, 105600);
    expect(t.phase).toBe('results');
    expect(t.round).toBe(8);
    expect(t.records).toHaveLength(8);
    expect(t.stats).toEqual({
      perfect: 40, good: 0, wrong: 0, missed: 0, extras: 0,
      score: 4800, apples: 8, crown: true,
    });
    t = advance(t, 105601);
    expect(t.phase).toBe('results');
    expect(t.stats).toEqual({
      perfect: 40, good: 0, wrong: 0, missed: 0, extras: 0,
      score: 4800, apples: 8, crown: true,
    });
  });

  it('ECHO-06 replays only the interrupted work', () => {
    // An independent interrupted copy: grove, row one at origin 0,
    // A7200 recorded, last successful frame 11900. The factory hands
    // every branch its own fresh snapshot; nothing is shared.
    const interrupted = () => attempt(begin('grove', 0, 0), 'A', 7200, 7200);

    // A gap of exactly 250 ms is not an interruption: advancing to
    // 12150 lands inside review and commits row one for 100 with the
    // two untouched notes missed, reporting no replay.
    const kept = step(interrupted(), 11900, 12150);
    expect(kept.replayed).toBe(false);
    expect(kept.state.phase).toBe('review');
    expect(kept.state.records).toHaveLength(1);
    expect(kept.state.records[0].score).toBe(100);
    expect(kept.state.records[0].missed).toBe(2);

    // One millisecond further is an interruption: the uncommitted row
    // loses its attempt, starts count at 12151 and keeps no record.
    const replayed = step(interrupted(), 11900, 12151);
    expect(replayed.replayed).toBe(true);
    expect(replayed.state.phase).toBe('count');
    expect(replayed.state.origin).toBe(12151);
    expect(replayed.state.attempts).toHaveLength(0);
    expect(replayed.state.records).toHaveLength(0);

    // The committed copy recovers at 30000: review keeps both strips,
    // the origin rewinds to 18000 so the two review pulses replay, and
    // the committed 100 stands.
    const reviewed = recover(kept.state, 30000);
    expect(reviewed.origin).toBe(18000);
    expect(reviewed.phase).toBe('review');
    expect(reviewed.attempts).toEqual([['A', 7200]]);
    expect(reviewed.records[0].score).toBe(100);

    // Two normal frames across the pulse-22 boundary: one millisecond
    // before the roll the review still stands; at the roll round one
    // counts in with the single record intact.
    const near = step(reviewed, 31198, 31199);
    expect(near.replayed).toBe(false);
    expect(near.state.phase).toBe('review');
    const rolled = step(near.state, 31199, 31200);
    expect(rolled.replayed).toBe(false);
    expect(rolled.state.phase).toBe('count');
    expect(rolled.state.round).toBe(1);
    expect(rolled.state.records).toHaveLength(1);

    // Active calibration carries its origin and raw sample times;
    // recovery clears the samples and restarts the origin at the
    // resume instant.
    const calibrating = {
      mode: 'grove',
      offset: 0,
      round: 0,
      phase: 'calibrating',
      origin: 0,
      times: [1200, 1800],
      attempts: [],
      records: [],
      stats: {
        perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0,
        score: 0, apples: 0, crown: false,
      },
    };
    const resumed = recover(calibrating, 4000);
    expect(resumed.origin).toBe(4000);
    expect(resumed.times).toEqual([]);
  });
});
it('updates live misses between phases and gates rounded integer times', () => {
  const s = begin('grove', 0, 500.25);
  const answer = advance(s, 7700.25);
  expect(advance(answer, 7840.25).stats.missed).toBe(0);
  expect(advance(answer, 7841.25).stats.missed).toBe(1);
  expect(attempt(s, 'A', 7560.05, 7561).attempts).toEqual([['A', 7060]]);
  expect(attempt(s, 'A', 12360.05, 12361).attempts).toEqual([]);
});
