/**
 * Apogee route geometry: twelve zero-based legs around four stations,
 * grouped into three laps with shrinking periods, radii and signed bows.
 * Pure data and helpers only; no player state lives here yet.
 */

/**
 * @typedef {object} Point
 * @property {number} x
 * @property {number} y
 */

/**
 * @typedef {object} Leg
 * @property {Point} S source station centre
 * @property {Point} T destination station centre
 * @property {Point} E unit tangent (T - S) / L
 * @property {Point} N unit normal (-Ey, Ex)
 * @property {number} L leg length in logical units
 * @property {number} P lap period in ticks
 * @property {number} H signed bow amplitude
 * @property {number} parcelRadius pickup radius around the parcel point
 * @property {number} chuteRadius landing radius around the chute point
 */

/** Station centres A, B, C, D in screen order (x right, y down). */
const STATIONS = Object.freeze([
  Object.freeze({ x: 200, y: 140 }),
  Object.freeze({ x: 520, y: 140 }),
  Object.freeze({ x: 520, y: 340 }),
  Object.freeze({ x: 200, y: 340 }),
]);

/** Lap tuples: (P, parcelRadius, chuteRadius, H in AB/BC/CD/DA order). */
const LAPS = Object.freeze([
  Object.freeze({ P: 360, parcelRadius: 24, chuteRadius: 56, H: Object.freeze([60, -40, 60, -40]) }),
  Object.freeze({ P: 300, parcelRadius: 18, chuteRadius: 32, H: Object.freeze([-60, 40, -60, 40]) }),
  Object.freeze({ P: 240, parcelRadius: 14, chuteRadius: 24, H: Object.freeze([60, 40, -60, -40]) }),
]);

/** Map -0 to +0 so rows compare equal structurally. */
const clean = (value) => (value === 0 ? 0 : value);

/**
 * @param {number} x
 * @param {number} y
 * @returns {Point}
 */
const makePoint = (x, y) => Object.freeze({ x: clean(x), y: clean(y) });

/**
 * @param {number} leg zero-based leg index
 * @returns {Leg}
 */
function buildLeg(leg) {
  const lap = LAPS[Math.floor(leg / 4)];
  const S = STATIONS[leg % 4];
  const T = STATIONS[(leg + 1) % 4];
  const dx = T.x - S.x;
  const dy = T.y - S.y;
  const L = Math.hypot(dx, dy);
  const E = makePoint(dx / L, dy / L);
  const N = makePoint(-E.y, E.x);
  return Object.freeze({
    S,
    T,
    E,
    N,
    L,
    P: lap.P,
    H: lap.H[leg % 4],
    parcelRadius: lap.parcelRadius,
    chuteRadius: lap.chuteRadius,
  });
}

/** Immutable twelve-row route: leg i runs from station i%4 to station (i+1)%4. */
export const ROUTE = Object.freeze(
  Array.from({ length: 12 }, (_, leg) => buildLeg(leg)),
);

/**
 * @param {number} leg zero-based leg index, 0 to 11
 * @returns {Leg}
 */
export function route(leg) {
  if (!Number.isInteger(leg) || leg < 0 || leg >= ROUTE.length) {
    throw new RangeError(`route leg must be an integer 0..${ROUTE.length - 1}, got ${String(leg)}`);
  }
  return ROUTE[leg];
}

/**
 * Signed orbit error: age - P/4 wrapped into [-P/2, P/2) with positive modulo.
 * @param {number} age orbit age in ticks
 * @param {number} P lap period in ticks
 * @returns {number} signed offset k
 */
export function offset(age, P) {
  const z = age - P / 4 + P / 2;
  return ((z % P) + P) % P - P / 2;
}

/**
 * Gate points for a leg: the parcel saddle at the crest of the bow and the
 * mail chute parked one arm-radius past the destination station.
 * @param {number} row zero-based leg index, 0 to 11
 * @returns {{parcel: Point, chute: Point}}
 */
export function targets(row) {
  const { S, T, N, H } = route(row);
  return {
    parcel: makePoint((S.x + T.x) / 2 + (H - 40) * N.x, (S.y + T.y) / 2 + (H - 40) * N.y),
    chute: makePoint(T.x - 40 * N.x, T.y - 40 * N.y),
  };
}

/**
 * Analytic flight position for a launch frozen at signed error k. Only the
 * arm and tangent rotate with the orbit error; the signed bow keeps bending
 * toward the leg's original normal, so the bow never spins with the launch.
 * @param {number} row zero-based leg index, 0 to 11
 * @param {number} k frozen signed orbit error in ticks
 * @param {number} f flight tick, 0 to 60 inclusive
 * @returns {Point}
 */
export function point(row, k, f) {
  const { S, E, N, L, P, H } = route(row);
  const theta = (2 * Math.PI * k) / P;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const ex = E.x * cos - E.y * sin;
  const ey = E.x * sin + E.y * cos;
  const nx = N.x * cos - N.y * sin;
  const ny = N.x * sin + N.y * cos;
  const u = f / 60;
  const bow = 16 * H * u * u * (1 - u) * (1 - u);
  return makePoint(
    S.x - 40 * nx + L * u * ex + bow * N.x,
    S.y - 40 * ny + L * u * ey + bow * N.y,
  );
}

/**
 * Inclusive containment with 1e-8 slack on the squared distance.
 * @param {Point} p candidate centre
 * @param {Point} center ring centre
 * @param {number} radius ring radius
 * @returns {boolean} true when p is inside or on the ring
 */
export function inside(p, center, radius) {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return dx * dx + dy * dy <= radius * radius + 1e-8;
}

/**
 * @typedef {object} State
 * @property {'idle'|'results'|'orbit'|'flight'} phase current machine phase
 * @property {number} leg zero-based leg index, 0 to 12
 * @property {number} age orbit age in ticks
 * @property {number} k frozen signed orbit error in ticks at release
 * @property {number} f flight tick, 0 to 60
 * @property {boolean} loaded whether the parcel is snagged in the saddle
 * @property {number} seals spare seals remaining, 0 to 3
 * @property {number} score accumulated delivery score
 * @property {number} chain consecutive deliveries in the current shift
 * @property {number} longest longest chain reached in the current shift
 * @property {number} misses failed transfers in the current shift
 * @property {string} receipt last settlement line, empty until one lands
 */

/**
 * A fresh shift: idle on leg 0 with three spare seals and every counter zeroed.
 * Returns a new object on every call, even for an unchanged shift.
 * @returns {State}
 */
export function initial() {
  return {
    phase: 'idle',
    leg: 0,
    age: 0,
    k: 0,
    f: 0,
    loaded: false,
    seals: 3,
    score: 0,
    chain: 0,
    longest: 0,
    misses: 0,
    receipt: '',
  };
}

/**
 * Spend one seal on a failed transfer, then rewind to the next approach.
 * Leg, score and longest survive; chain clears and the receipt records why.
 * @param {State} s state at the moment of failure
 * @param {string} reason EMPTY, WIDE or LATE
 * @returns {State}
 */
function settleFailure(s, reason) {
  const failed = {
    ...s,
    seals: s.seals - 1,
    misses: s.misses + 1,
    chain: 0,
    receipt: reason,
  };
  return resetTransfer(failed);
}

/**
 * Clear the transfer fields and pick the next phase: results when the shift is
 * over (no seals left, or the twelfth delivery landed), orbit otherwise.
 * @param {State} s settled state whose transfer fields are about to clear
 * @returns {State}
 */
function resetTransfer(s) {
  const finished = s.seals === 0 || s.leg === 12;
  return {
    ...s,
    phase: finished ? 'results' : 'orbit',
    age: 0,
    k: 0,
    f: 0,
    loaded: false,
  };
}

/**
 * Bank a delivery: fare plus chain bonus plus the precision tip, advance the
 * route, then rewind to the next approach.
 * @param {State} s flight state settled inside the chute
 * @returns {State}
 */
function deliver(s) {
  const chain = s.chain + 1;
  const award = 100 + 25 * Math.min(4, s.chain) + (Math.abs(s.k) <= 1 ? 50 : 0);
  const paid = {
    ...s,
    score: s.score + award,
    leg: s.leg + 1,
    chain,
    longest: Math.max(s.longest, chain),
    receipt: `PAID ${award}`,
  };
  return resetTransfer(paid);
}

/**
 * Advance the flight one tick. The queued edge is discarded: the courier
 * samples the saddle only at f=30 and settles at f=60, and f=60 is never
 * returned as a running frame.
 * @param {State} s flight state
 * @returns {State}
 */
function advanceFlight(s) {
  const q = { ...s, f: s.f + 1 };
  if (q.f === 30) {
    const { parcel } = targets(s.leg);
    q.loaded = inside(point(s.leg, s.k, 30), parcel, route(s.leg).parcelRadius);
  }
  if (q.f < 60) {
    return q;
  }
  if (!q.loaded) {
    return settleFailure(q, 'EMPTY');
  }
  const { chute } = targets(s.leg);
  if (!inside(point(s.leg, s.k, 60), chute, route(s.leg).chuteRadius)) {
    return settleFailure(q, 'WIDE');
  }
  return deliver(q);
}

/**
 * One orbit tick. A press releases on the tangent and freezes the current
 * error; otherwise the arm advances once and the last orbit edge (2P) fails
 * LATE the instant it is reached.
 * @param {State} s orbit state
 * @param {boolean} press whether a queued edge fires this tick
 * @returns {State}
 */
function stepOrbit(s, press) {
  const { P } = route(s.leg);
  if (press) {
    return { ...s, phase: 'flight', k: offset(s.age, P), loaded: false, f: 0 };
  }
  const nextAge = s.age + 1;
  if (nextAge >= 2 * P) {
    return settleFailure(s, 'LATE');
  }
  return { ...s, age: nextAge };
}

/**
 * Advance the machine one tick, consuming at most one queued edge. Every
 * transition returns a fresh state; the input state is never mutated.
 * @param {State} s current state
 * @param {boolean} press whether a queued edge fires this tick
 * @returns {State}
 */
export function step(s, press) {
  switch (s.phase) {
    case 'idle':
    case 'results':
      // A press starts a fresh orbit; without one the shift is unchanged.
      return press ? { ...initial(), phase: 'orbit' } : { ...s };
    case 'orbit':
      return stepOrbit(s, press);
    case 'flight':
      return advanceFlight(s);
    default:
      throw new RangeError(`unknown apogee phase ${String(s.phase)}`);
  }
}