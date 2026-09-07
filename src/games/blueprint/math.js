// Vector and camera math for the blueprint shooter. Everything here is a pure
// function over plain objects so the projection and the hit tests can be
// unit tested without a canvas.
//
// World space: x right, y up, z forward at yaw 0. Yaw turns right for positive
// values, pitch looks up for positive values.

/** @typedef {{ x: number, y: number, z: number }} Vec3 */
/** @typedef {{ x: number, y: number, z: number, w: number, h: number, d: number }} Box  min corner plus size */

export const NEAR = 0.08;

export function vec(x, y, z) {
  return { x, y, z };
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function length(a) {
  return Math.hypot(a.x, a.y, a.z);
}

export function normalize(a) {
  const len = length(a) || 1;
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Unit vector the camera is looking along. */
export function forwardVector(yaw, pitch) {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}

/** Unit vector to the camera's right, flat on the ground. */
export function rightVector(yaw) {
  return { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
}

/**
 * A camera is a position, a look direction, and the screen it projects to.
 * `fov` is the horizontal field of view in radians.
 */
export function makeCamera({ pos, yaw, pitch, fov, width, height }) {
  const focal = width / 2 / Math.tan(fov / 2);
  return {
    pos,
    yaw,
    pitch,
    focal,
    cx: width / 2,
    cy: height / 2,
    width,
    height,
    cosYaw: Math.cos(yaw),
    sinYaw: Math.sin(yaw),
    cosPitch: Math.cos(pitch),
    sinPitch: Math.sin(pitch),
  };
}

/** World point to camera space: x right, y up, z depth in front of the eye. */
export function toCamera(cam, p) {
  const dx = p.x - cam.pos.x;
  const dy = p.y - cam.pos.y;
  const dz = p.z - cam.pos.z;
  const x1 = dx * cam.cosYaw - dz * cam.sinYaw;
  const z1 = dx * cam.sinYaw + dz * cam.cosYaw;
  const y2 = dy * cam.cosPitch - z1 * cam.sinPitch;
  const z2 = dy * cam.sinPitch + z1 * cam.cosPitch;
  return { x: x1, y: y2, z: z2 };
}

/** Camera-space point to screen pixels. Caller guarantees z > 0. */
export function toScreen(cam, c) {
  const k = cam.focal / c.z;
  return { x: cam.cx + c.x * k, y: cam.cy - c.y * k, k };
}

/** Project a world point, or null if it is behind the near plane. */
export function project(cam, p) {
  const c = toCamera(cam, p);
  if (c.z < NEAR) return null;
  return toScreen(cam, c);
}

/**
 * Project a world segment, clipping it against the near plane so a line that
 * passes behind the eye still draws its visible part. Returns null when the
 * whole segment is behind the camera.
 * @returns {{ ax: number, ay: number, bx: number, by: number } | null}
 */
export function projectSegment(cam, a, b) {
  let ca = toCamera(cam, a);
  let cb = toCamera(cam, b);
  if (ca.z < NEAR && cb.z < NEAR) return null;
  if (ca.z < NEAR) ca = clipToNear(cb, ca);
  else if (cb.z < NEAR) cb = clipToNear(ca, cb);
  const sa = toScreen(cam, ca);
  const sb = toScreen(cam, cb);
  return { ax: sa.x, ay: sa.y, bx: sb.x, by: sb.y };
}

function clipToNear(inside, outside) {
  const t = (NEAR - inside.z) / (outside.z - inside.z);
  return {
    x: inside.x + (outside.x - inside.x) * t,
    y: inside.y + (outside.y - inside.y) * t,
    z: NEAR,
  };
}

/** The twelve edges of a box as pairs of world points. */
export function boxEdges(box) {
  const x0 = box.x;
  const y0 = box.y;
  const z0 = box.z;
  const x1 = box.x + box.w;
  const y1 = box.y + box.h;
  const z1 = box.z + box.d;
  const c = [
    vec(x0, y0, z0), vec(x1, y0, z0), vec(x1, y0, z1), vec(x0, y0, z1),
    vec(x0, y1, z0), vec(x1, y1, z0), vec(x1, y1, z1), vec(x0, y1, z1),
  ];
  return [
    [c[0], c[1]], [c[1], c[2]], [c[2], c[3]], [c[3], c[0]],
    [c[4], c[5]], [c[5], c[6]], [c[6], c[7]], [c[7], c[4]],
    [c[0], c[4]], [c[1], c[5]], [c[2], c[6]], [c[3], c[7]],
  ];
}

/**
 * Ray against an axis-aligned box. Returns the entry distance along the ray
 * or null. A ray starting inside the box reports 0.
 */
export function rayBox(origin, dir, box, maxT = Infinity) {
  let tmin = 0;
  let tmax = maxT;
  const o = [origin.x, origin.y, origin.z];
  const d = [dir.x, dir.y, dir.z];
  const lo = [box.x, box.y, box.z];
  const hi = [box.x + box.w, box.y + box.h, box.z + box.d];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < lo[i] || o[i] > hi[i]) return null;
      continue;
    }
    const inv = 1 / d[i];
    let t1 = (lo[i] - o[i]) * inv;
    let t2 = (hi[i] - o[i]) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return tmin;
}

/** Nearest box hit along a ray, or null. */
export function rayBoxes(origin, dir, boxes, maxT = Infinity) {
  let best = null;
  for (const box of boxes) {
    const t = rayBox(origin, dir, box, maxT);
    if (t !== null && (best === null || t < best.t)) best = { t, box };
  }
  return best;
}

/**
 * Ray against a vertical cylinder standing on `base` with the given radius
 * and height. Returns the entry distance or null. Only the curved surface is
 * tested, which is all a stick figure needs.
 */
export function rayCylinder(origin, dir, base, radius, height, maxT = Infinity) {
  const ox = origin.x - base.x;
  const oz = origin.z - base.z;
  const a = dir.x * dir.x + dir.z * dir.z;
  if (a < 1e-9) return null;
  const b = 2 * (ox * dir.x + oz * dir.z);
  const c = ox * ox + oz * oz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const t0 = (-b - root) / (2 * a);
  const t1 = (-b + root) / (2 * a);
  for (const t of [t0, t1]) {
    if (t < 0 || t > maxT) continue;
    const y = origin.y + dir.y * t;
    if (y >= base.y && y <= base.y + height) return t;
  }
  return null;
}

/** Ray against a sphere. Returns the entry distance or null. */
export function raySphere(origin, dir, center, radius, maxT = Infinity) {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;
  const b = 2 * (ox * dir.x + oy * dir.y + oz * dir.z);
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const t0 = (-b - root) / 2;
  if (t0 >= 0 && t0 <= maxT) return t0;
  const t1 = (-b + root) / 2;
  if (t1 >= 0 && t1 <= maxT) return t1;
  return null;
}

/** Whether a vertical cylinder overlaps a box, the shape every mover uses. */
export function cylinderOverlapsBox(cx, cz, feetY, radius, height, box) {
  if (feetY + height <= box.y || feetY >= box.y + box.h) return false;
  const nearestX = Math.max(box.x, Math.min(cx, box.x + box.w));
  const nearestZ = Math.max(box.z, Math.min(cz, box.z + box.d));
  const dx = cx - nearestX;
  const dz = cz - nearestZ;
  // Strictly less, with a small tolerance: moveBody parks a body exactly
  // radius away from a face it just hit, and without the epsilon the other
  // axis's check can read that contact as an overlap and catch on the corner.
  return dx * dx + dz * dz < radius * radius - 1e-6;
}

/**
 * Move a cylinder through the level, sliding along boxes and stopping at the
 * arena wall. Returns the new position and whether it ended up standing on
 * something. Axis by axis, which is all a game of boxes needs.
 *
 * @param {{ x: number, y: number, z: number, vx: number, vy: number, vz: number }} body   y is the feet
 * @param {{ radius: number, height: number }} shape
 * @param {{ boxes: Box[], half: number }} level
 * @param {number} dt
 */
export function moveBody(body, shape, level, dt) {
  const { radius, height } = shape;
  const limit = level.half - radius;
  let { x, y, z } = body;
  let grounded = false;
  let blockedX = false;
  let blockedZ = false;
  let vy = body.vy;

  const nx = Math.max(-limit, Math.min(limit, x + body.vx * dt));
  if (nx !== x + body.vx * dt) blockedX = true;
  x = nx;
  for (const box of level.boxes) {
    if (!cylinderOverlapsBox(x, z, y, radius, height, box)) continue;
    blockedX = true;
    x = body.vx > 0 ? box.x - radius : box.x + box.w + radius;
  }

  const nz = Math.max(-limit, Math.min(limit, z + body.vz * dt));
  if (nz !== z + body.vz * dt) blockedZ = true;
  z = nz;
  for (const box of level.boxes) {
    if (!cylinderOverlapsBox(x, z, y, radius, height, box)) continue;
    blockedZ = true;
    z = body.vz > 0 ? box.z - radius : box.z + box.d + radius;
  }

  y += vy * dt;
  if (y <= 0) {
    y = 0;
    vy = 0;
    grounded = true;
  }
  for (const box of level.boxes) {
    if (!cylinderOverlapsBox(x, z, y, radius, height, box)) continue;
    if (vy <= 0) {
      y = box.y + box.h;
      vy = 0;
      grounded = true;
    } else {
      y = box.y - height;
      vy = 0;
    }
  }

  return { x, y, z, vy, grounded, blockedX, blockedZ };
}

/** True when nothing in `boxes` sits between two points. */
export function hasLineOfSight(a, b, boxes) {
  const d = sub(b, a);
  const dist = length(d);
  if (dist < 1e-6) return true;
  const dir = scale(d, 1 / dist);
  return rayBoxes(a, dir, boxes, dist) === null;
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Exponential approach, frame-rate independent. */
export function damp(current, target, rate, dt) {
  return lerp(current, target, 1 - Math.exp(-rate * dt));
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
