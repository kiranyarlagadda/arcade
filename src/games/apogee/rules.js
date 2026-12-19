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
const point = (x, y) => Object.freeze({ x: clean(x), y: clean(y) });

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
  const E = point(dx / L, dy / L);
  const N = point(-E.y, E.x);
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