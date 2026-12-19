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