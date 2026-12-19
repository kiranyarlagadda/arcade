/**
 * Echo Orchard pure rules: the fixed call rows, tempo constants, the
 * round-phase partition and the calibration estimator. No clocks, DOM,
 * storage or randomness live here.
 *
 * @module games/echo/rules
 */

/**
 * The eight call rows played in order across one run. Each character
 * occupies one pulse; '.' is a rest that takes a full pulse.
 * @type {readonly string[]}
 */
export const ROWS = Object.freeze([
  'A.S.A...',
  'D.D.F.S.',
  'AS..D.F.',
  'F.DD.S.A',
  'S.A.FD.S',
  'AD.S.FFA',
  'F.SAD.SD',
  'DSFAA.DS',
]);

/**
 * Tempo presets. P is the pulse length in integer milliseconds;
 * perfect and good are hit radii in integer milliseconds.
 * @type {{grove:{P:number,perfect:number,good:number},dusk:{P:number,perfect:number,good:number}}}
 */
export const TEMPOS = Object.freeze({
  grove: Object.freeze({ P: 600, perfect: 55, good: 140 }),
  dusk: Object.freeze({ P: 420, perfect: 40, good: 100 }),
});

/**
 * Map round-elapsed milliseconds to the phase name. Pulse k covers
 * [kP, (k+1)P): count 0–1, call 2–9, ready 10–11, answer 12–19 and
 * review 20–21. Everything at or past pulse 22 is the 'end' sentinel;
 * the partition never wraps.
 *
 * @param {number} t Nonnegative integer milliseconds since the round origin.
 * @param {number} P Pulse length in integer milliseconds.
 * @returns {'count'|'call'|'ready'|'answer'|'review'|'end'}
 */
export function phaseAt(t, P) {
  const pulse = Math.floor(t / P);
  if (pulse < 2) return 'count';
  if (pulse < 10) return 'call';
  if (pulse < 12) return 'ready';
  if (pulse < 20) return 'answer';
  if (pulse < 22) return 'review';
  return 'end';
}

/**
 * Calibration estimator over raw elapsed milliseconds in dispatch
 * order, independent of mode and any saved correction. Each tap maps
 * to the nearest flash center among 1200 + 600i for i in 0…7; only
 * the first tap within ±220 ms of a center counts, so a duplicate
 * can never replace an earlier eligible sample. With at least six
 * distinct centers the candidate is the median of the signed
 * differences, rounded and clamped to ±90 ms. Pure: no mutation, no
 * persistence.
 *
 * @param {readonly number[]} times Raw elapsed integer milliseconds.
 * @returns {{count:number,candidate:number|null}} Sample count and the
 *   clamped median correction, or null below six samples.
 */
export function calibrate(times) {
  const samples = new Map();
  for (const t of times) {
    const i = Math.round((t - 1200) / 600);
    const d = t - (1200 + 600 * i);
    if (i >= 0 && i < 8 && Math.abs(d) <= 220 && !samples.has(i)) {
      samples.set(i, d);
    }
  }
  const a = [...samples.values()].sort((x, y) => x - y);
  const n = a.length;
  if (n < 6) return { count: n, candidate: null };
  const m = (a[Math.floor((n - 1) / 2)] + a[Math.floor(n / 2)]) / 2;
  const candidate = Math.min(90, Math.max(-90, Math.round(m))) || 0;
  return { count: n, candidate };
}