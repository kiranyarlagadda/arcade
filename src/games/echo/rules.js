/**
 * Echo Orchard pure rules: the fixed call rows, tempo constants, the
 * round-phase partition, the calibration estimator, attempt ownership
 * and harvest arithmetic. No clocks, DOM, storage or randomness live
 * here.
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

/**
 * Attempt ownership over one round's answer window. Each attempt is a
 * [key, elapsed] pair in arrival order, elapsed counted from the round
 * origin. An attempt converts to x = elapsed − 12P − offset and is
 * accepted only inside −good ≤ x < 8P − good; it then maps to the
 * nearest pocket i = floor((x + P/2)/P) with signed error e = x − iP.
 * A tap reaching pocket 8, drifting beyond good, falling on a rest or
 * landing on an already claimed pocket counts as an extra and claims
 * nothing; otherwise the pocket is claimed as [key, e, grade], where
 * grade is 'wrong' against the row, 'perfect' within the perfect
 * radius and 'good' within good otherwise. Arrival order owns every
 * claim — a later matching key never displaces an earlier wrong tap —
 * and misses are not produced here. The caller validates keys.
 *
 * @param {string} row Eight-character call row; '.' marks a rest.
 * @param {readonly (readonly [string, number])[]} attempts [key,
 *   elapsed] pairs in arrival order from the round origin.
 * @param {number} P Pulse length in integer milliseconds.
 * @param {number} perfect Perfect radius in integer milliseconds.
 * @param {number} good Good radius in integer milliseconds.
 * @param {number} offset Calibration offset in integer milliseconds.
 * @returns {{slots: Array<readonly [string, number, string] | null>,
 *   extras: number}} Eight slots, null until claimed, and the extra
 *   count.
 */
export function judge(row, attempts, P, perfect, good, offset) {
  /** @type {Array<readonly [string, number, string] | null>} */
  const slots = new Array(8).fill(null);
  let extras = 0;
  for (const [key, elapsed] of attempts) {
    const x = elapsed - 12 * P - offset;
    if (x < -good || x >= 8 * P - good) continue;
    const i = Math.floor((x + P / 2) / P);
    const e = x - i * P;
    if (i >= 8 || Math.abs(e) > good || row[i] === '.' || slots[i] !== null) {
      extras += 1;
      continue;
    }
    const grade =
      key !== row[i]
        ? 'wrong'
        : Math.abs(e) <= perfect
          ? 'perfect'
          : 'good';
    slots[i] = [key, e, grade];
  }
  return { slots, extras };
}

/**
 * Harvest arithmetic over one closed round; the review-time caller is
 * the only one that finalizes an answer set here. Every claimed
 * pocket contributes its grade exactly once — perfect, good or wrong —
 * and every null pocket over a non-rest character becomes a missed
 * note. A round is clean only when perfect plus good equals the row's
 * note count and extras is zero; gold additionally demands zero good
 * rounds. The penalty-adjusted earnings floor at zero before the
 * clean bonus is added, so a negative balance never survives the
 * round.
 *
 * @param {string} row Eight-character call row; '.' marks a rest.
 * @param {{slots: Array<readonly [string, number, string] | null>,
 *   extras: number}} judgment The judge result for this round.
 * @returns {{perfect:number,good:number,wrong:number,missed:number,
 *   extras:number,clean:boolean,gold:boolean,score:number}} The
 *   round summary with boolean flags.
 */
export function summarize(row, judgment) {
  let perfect = 0;
  let good = 0;
  let wrong = 0;
  let missed = 0;
  for (let i = 0; i < 8; i += 1) {
    const slot = judgment.slots[i];
    if (slot === null) {
      if (row[i] !== '.') missed += 1;
    } else if (slot[2] === 'perfect') {
      perfect += 1;
    } else if (slot[2] === 'good') {
      good += 1;
    } else {
      wrong += 1;
    }
  }
  const extras = judgment.extras;
  const notes = row.replace(/\./g, '').length;
  const clean = perfect + good === notes && extras === 0;
  const gold = clean && good === 0;
  const score =
    Math.max(0, 100 * perfect + 60 * good - 25 * extras) + (clean ? 100 : 0);
  return { perfect, good, wrong, missed, extras, clean, gold, score };
}

/**
 * Run totals over one summary per round, in any order. The numeric
 * fields are summed across records; because every round's score is
 * already floored at zero, the summed balance never goes negative.
 * The boolean flags are replaced by apples, the count of clean
 * records, and crown, won at eight apples.
 *
 * @param {readonly {perfect:number,good:number,wrong:number,missed:number,
 *   extras:number,clean:boolean,gold:boolean,score:number}} records One
 *   summarize result per round.
 * @returns {{perfect:number,good:number,wrong:number,missed:number,
 *   extras:number,score:number,apples:number,crown:boolean}}
 */
export function totals(records) {
  const sum = { perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0, score: 0 };
  let apples = 0;
  for (const r of records) {
    sum.perfect += r.perfect;
    sum.good += r.good;
    sum.wrong += r.wrong;
    sum.missed += r.missed;
    sum.extras += r.extras;
    sum.score += r.score;
    if (r.clean) apples += 1;
  }
  return { ...sum, apples, crown: apples >= 8 };
}