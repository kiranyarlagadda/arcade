/**
 * Echo Orchard pure rules: the fixed call rows, tempo constants, the
 * round-phase partition, the calibration estimator, attempt ownership,
 * harvest arithmetic, the begin/advance/attempt run progression and
 * the recover/step interruption policy. No clocks, DOM, storage or
 * randomness live here.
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

/**
 * One immutable run snapshot: the mode and correction in force, the
 * absolute origin of the current round, the zero-based round, the
 * phase at the last transition, the arrival-ordered attempts of the
 * uncommitted round, one summarize record per committed round and the
 * run stats.
 *
 * @typedef {Object} RunSnapshot
 * @property {'grove'|'dusk'} mode Tempo preset in force.
 * @property {number} offset Calibration offset in integer ms.
 * @property {number} origin Absolute milliseconds where the current
 *   round, or the active calibration, began; fractional part retained
 *   as seeded.
 * @property {number} round Zero-based round index.
 * @property {'count'|'call'|'ready'|'answer'|'review'|'results'|'calibrating'} phase
 *   Phase at the last transition; 'calibrating' stands in for the run
 *   phases while an active calibration is live.
 * @property {readonly (readonly [string, number])[]} attempts
 * @property {readonly number[]=} times Raw calibration sample
 *   milliseconds in dispatch order, present only while the phase is
 *   'calibrating'.
 * @property {readonly object[]} records One summarize result per
 *   committed round.
 * @property {{perfect:number,good:number,wrong:number,missed:number,
 *   extras:number,score:number,apples:number,crown:boolean}} stats
 */

/**
 * Live tally of one still-uncommitted round. Attempts are judged
 * through the same gates the commit will apply, and an unclaimed note
 * counts as a missed one only once the corrected elapsed
 * (elapsed − offset) strictly exceeds its center (12 + i)P plus good
 * — never before.
 *
 * @param {'grove'|'dusk'} mode Tempo preset in force.
 * @param {number} offset Calibration offset in integer ms.
 * @param {string} row The round's call row.
 * @param {readonly (readonly [string, number])[]} attempts
 * @param {number} elapsed Integer milliseconds since the round origin.
 * @returns {{perfect:number,good:number,wrong:number,missed:number,
 *   extras:number}} Counts so far; the score waits for the commit.
 */
function liveTally(mode, offset, row, attempts, elapsed) {
  const tempo = TEMPOS[mode];
  const judgment = judge(row, attempts, tempo.P, tempo.perfect, tempo.good, offset);
  let perfect = 0;
  let good = 0;
  let wrong = 0;
  for (const slot of judgment.slots) {
    if (slot === null) continue;
    if (slot[2] === 'perfect') perfect += 1;
    else if (slot[2] === 'good') good += 1;
    else wrong += 1;
  }
  let missed = 0;
  const corrected = elapsed - offset;
  for (let i = 0; i < 8; i += 1) {
    if (
      row[i] !== '.'
      && judgment.slots[i] === null
      && corrected > (12 + i) * tempo.P + tempo.good
    ) {
      missed += 1;
    }
  }
  return { perfect, good, wrong, missed, extras: judgment.extras };
}

/**
 * Run stats: the committed totals plus the live tally of the current
 * round only while that round is still uncommitted. Once the round
 * commits, its record replaces the tally, and past the eighth row the
 * totals alone stand — results absorb all actions.
 *
 * @param {string} mode Tempo preset in force.
 * @param {number} offset Calibration offset in integer ms.
 * @param {number} round Zero-based round index.
 * @param {readonly object[]} records Committed round records.
 * @param {readonly (readonly [string, number])[]} attempts
 * @param {number} elapsed Integer milliseconds since the round origin.
 * @returns {{perfect:number,good:number,wrong:number,missed:number,
 *   extras:number,score:number,apples:number,crown:boolean}}
 */
function runStats(mode, offset, round, records, attempts, elapsed) {
  const base = totals(records);
  if (round >= ROWS.length || records.length !== round) return base;
  const live = liveTally(mode, offset, ROWS[round], attempts, elapsed);
  return {
    perfect: base.perfect + live.perfect,
    good: base.good + live.good,
    wrong: base.wrong + live.wrong,
    missed: base.missed + live.missed,
    extras: base.extras + live.extras,
    score: base.score,
    apples: base.apples,
    crown: base.crown,
  };
}

/**
 * Begin one run at the current instant. `now` is a monotonic absolute
 * millisecond value and seeds the round-zero origin exactly — the
 * fractional part is retained, never rounded. The run opens at count
 * with empty attempts, empty records and the empty totals as stats.
 *
 * @param {'grove'|'dusk'} mode Tempo preset name.
 * @param {number} offset Calibration offset in integer ms.
 * @param {number} now Monotonic absolute milliseconds.
 * @returns {RunSnapshot} A fresh snapshot; no shared state.
 */
export function begin(mode, offset, now) {
  return {
    mode,
    offset,
    origin: now,
    round: 0,
    phase: 'count',
    attempts: [],
    records: [],
    stats: totals([]),
  };
}

/**
 * Advance one snapshot to `now`, the dispatch clock. Elapsed is
 * derived once per origin. At elapsed ≥ 20P the uncommitted round
 * commits through judge and summarize, but only while one record per
 * earlier round exists, so the phrase commits exactly once; at
 * elapsed ≥ 22P the roll is ensured first, then the round index
 * increments, the origin gains exactly 22P and the attempts clear —
 * or, past the eighth row, the run enters terminal 'results' with the
 * summed totals. A single call may cross several round boundaries.
 * Once 'results' is reached the snapshot is fixed; the returned
 * snapshot is otherwise new, or the same one when nothing moved.
 *
 * @param {RunSnapshot} s Current snapshot.
 * @param {number} now Monotonic absolute milliseconds.
 * @returns {RunSnapshot}
 */
export function advance(s, now) {
  if (s.phase === 'results') return s;
  const tempo = TEMPOS[s.mode];
  const span = 22 * tempo.P;
  const commit = (round, attempts) => summarize(
    ROWS[round],
    judge(ROWS[round], attempts, tempo.P, tempo.perfect, tempo.good, s.offset),
  );
  let { origin, round, attempts, records } = s;
  for (;;) {
    const elapsed = Math.round(now - origin);
    if (elapsed >= 20 * tempo.P && records.length === round) {
      records = records.concat(commit(round, attempts));
    }
    if (elapsed >= span) {
      if (records.length === round) records = records.concat(commit(round, attempts));
      round += 1;
      origin += span;
      attempts = [];
      if (round >= ROWS.length) {
        return {
          mode: s.mode,
          offset: s.offset,
          origin,
          round,
          phase: 'results',
          attempts,
          records,
          stats: totals(records),
        };
      }
      continue;
    }
    const phase = phaseAt(elapsed, tempo.P);
    if (
      origin === s.origin
      && round === s.round
      && attempts === s.attempts
      && records === s.records
      && phase === s.phase
      && phase !== 'answer'
    ) {
      return s;
    }
    return {
      mode: s.mode,
      offset: s.offset,
      origin,
      round,
      phase,
      attempts,
      records,
      stats: runStats(s.mode, s.offset, round, records, attempts, elapsed),
    };
  }
}

/**
 * Deliver one tap. The snapshot is advanced to the dispatch time
 * `now` first — dispatch time governs phase closure — and only the
 * 'ready' and 'answer' phases of an uncommitted round accept, and
 * only events at or after the current origin whose corrected time
 * x = eventTime − origin − 12P − offset falls inside −good ≤ x <
 * 8P − good. The stored elapsed is Math.round(eventTime − origin),
 * derived once. A pre-close timestamp delivered after review can
 * never reopen a score, and results absorb all actions.
 *
 * @param {RunSnapshot} s Current snapshot.
 * @param {string} key One of A, S, D or F.
 * @param {number} eventTime Absolute milliseconds of the tap.
 * @param {number} now Monotonic absolute milliseconds at dispatch.
 * @returns {RunSnapshot}
 */
export function attempt(s, key, eventTime, now) {
  if (s.phase === 'results') return s;
  const t = advance(s, now);
  if (t.phase !== 'ready' && t.phase !== 'answer') return t;
  const tempo = TEMPOS[t.mode];
  if (eventTime < t.origin) return t;
  const elapsed = Math.round(eventTime - t.origin);
  const x = elapsed - 12 * tempo.P - t.offset;
  if (x < -tempo.good || x >= 8 * tempo.P - tempo.good) return t;
  const attempts = t.attempts.concat([[key, elapsed]]);
  return {
    ...t,
    attempts,
    stats: runStats(
      t.mode, t.offset, t.round, t.records, attempts,
      Math.round(now - t.origin),
    ),
  };
}

/**
 * Recover one snapshot after an interruption, resuming at `now` from
 * the last observed state and never from the last input. An
 * uncommitted row ('count', 'call', 'ready' or 'answer') loses its
 * attempts and starts count at `now`. A committed 'review' retains
 * both strips and rewinds the origin to now − 20P so its two pulses
 * replay without rescoring. Active calibration clears its samples and
 * resets its origin to `now`. Results and every other phase stay put,
 * and the calibration estimator is left untouched. Pure: no
 * mutation, and `now` is the only clock value read.
 *
 * @param {RunSnapshot} s Current snapshot.
 * @param {number} now Monotonic absolute milliseconds at resume.
 * @returns {RunSnapshot} The recovered snapshot.
 */
export function recover(s, now) {
  if (s.phase === 'calibrating') {
    return { ...s, origin: now, times: [] };
  }
  if (
    s.phase === 'count'
    || s.phase === 'call'
    || s.phase === 'ready'
    || s.phase === 'answer'
  ) {
    return {
      ...s,
      phase: 'count',
      origin: now,
      attempts: [],
      stats: runStats(s.mode, s.offset, s.round, s.records, [], 0),
    };
  }
  if (s.phase === 'review') {
    return { ...s, origin: now - 20 * TEMPOS[s.mode].P };
  }
  return s;
}

/**
 * Advance one snapshot through one dispatch frame. The interruption
 * gap is measured against the last successful frame or, on a fresh
 * start with no frame yet, the origin, and never against the last
 * input, so a quiet player is never mistaken for a stall. Within
 * 250 ms the snapshot advances normally and reports no replay; past
 * it the interrupted work is recovered at `now` through recover and
 * reported as replayed. An explicit resume calls recover itself,
 * regardless of any gap.
 *
 * @param {RunSnapshot} s Current snapshot.
 * @param {number} lastFrame Monotonic absolute milliseconds of the
 *   last successful frame, or nullish on a fresh start.
 * @param {number} now Monotonic absolute milliseconds of this frame.
 * @returns {{state: RunSnapshot, replayed: boolean}} The advanced or
 *   recovered snapshot, and whether interrupted work replayed.
 */
export function step(s, lastFrame, now) {
  const since = lastFrame ?? s.origin;
  if (now - since > 250) {
    return { state: recover(s, now), replayed: true };
  }
  return { state: advance(s, now), replayed: false };
}