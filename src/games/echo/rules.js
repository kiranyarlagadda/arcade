/**
 * Echo Orchard pure rules: the fixed call rows, tempo constants and the
 * round-phase partition. No clocks, DOM, storage or randomness live here.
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