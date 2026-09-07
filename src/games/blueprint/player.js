// The player: a cylinder with an eye on top. Movement is WASD relative to
// yaw, with a jump, a double jump, sprint, a slide, an air dash and a
// grapple. Nothing here reads the DOM; the game feeds it a set of held keys
// and a delta time, and everything below is a pure function over numbers so
// the rope and the slide can be tested without a canvas.

import { moveBody, damp, clamp, rayBox } from './math.js';

export const EYE_HEIGHT = 1.6;
export const PLAYER_SHAPE = { radius: 0.4, height: 1.75 };
export const MAX_HP = 100;

const WALK_SPEED = 6.2;
const SPRINT_SPEED = 9;
const JUMP_SPEED = 7.4;
const GRAVITY = 22;
const GROUND_ACCEL = 14;
const AIR_ACCEL = 3.5;

/** Slide: a low burst along the direction you were already running. */
export const SLIDE = {
  seconds: 0.6,
  speed: 13.5,
  friction: 3.2,
  cooldown: 0.75,
  crouch: 0.62, // how far the eye drops, in metres
  minSpeed: 4.5, // you have to be moving to get one
};

/** Air dash: one flat shove per jump, refunded on landing or on a grapple. */
export const DASH = {
  speed: 15,
  seconds: 0.16,
  lift: 1.6,
};

/** The grapple. Distances in metres, speeds in metres per second. */
export const GRAPPLE = {
  range: 40,
  reelSpeed: 18,
  minLength: 3,
  spring: 30, // pull when the rope is stretched past its length
  pull: 22, // extra pull while the reel is held
  swingAssist: 6, // input steer while swinging
  launch: 4.2, // upward kick when you jump off the rope
  arriveDistance: 3.4,
};

export function makePlayer(start) {
  return {
    x: start.x,
    y: start.y,
    z: start.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: start.yaw,
    pitch: 0,
    hp: MAX_HP,
    grounded: true,
    jumpsLeft: 2,
    bobPhase: 0,
    speedNow: 0,
    sprinting: false,
    // slide and dash
    slideT: 0,
    slideCooldown: 0,
    crouch: 0,
    dashUsed: false,
    dashT: 0,
    // grapple
    grapple: null,
    grappleCooldown: 0,
  };
}

// ------------------------------------------------------------------ grapple

/**
 * Cast the grapple along a direction and return where it bites, or null.
 * Any collision box counts, which is what makes the cranes and the scaffold
 * worth aiming at.
 *
 * @param {{x:number,y:number,z:number}} origin
 * @param {{x:number,y:number,z:number}} dir  unit
 * @param {import('./math.js').Box[]} boxes
 * @param {number} range
 * @returns {{ point: {x:number,y:number,z:number}, box: import('./math.js').Box, distance: number } | null}
 */
export function grappleCast(origin, dir, boxes, range = GRAPPLE.range) {
  let best = null;
  for (const box of boxes) {
    const t = rayBox(origin, dir, box, range);
    if (t === null || t <= 0.2) continue;
    if (best === null || t < best.distance) best = { distance: t, box };
  }
  if (!best) return null;
  return {
    box: best.box,
    distance: best.distance,
    point: {
      x: origin.x + dir.x * best.distance,
      y: origin.y + dir.y * best.distance,
      z: origin.z + dir.z * best.distance,
    },
  };
}

/**
 * One step of the rope. The rope is inextensible at `length`: inside that
 * radius it does nothing, at the radius it removes the outward part of the
 * velocity and keeps the tangential part, which is a pendulum. Reeling
 * shortens the rope and adds a pull along it.
 *
 * Pure. Takes and returns plain numbers so it can be tested on its own.
 *
 * @param {{x,y,z,vx,vy,vz}} body
 * @param {{x,y,z}} anchor
 * @param {number} length  current rope length
 * @param {{ reeling?: boolean, dt: number }} opts
 * @returns {{ vx:number, vy:number, vz:number, x:number, y:number, z:number, length:number, distance:number }}
 */
export function ropeStep(body, anchor, length, { reeling = false, dt }) {
  let { x, y, z, vx, vy, vz } = body;
  const dx = anchor.x - x;
  const dy = anchor.y - y;
  const dz = anchor.z - z;
  const distance = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / distance;
  const uy = dy / distance;
  const uz = dz / distance;

  let len = length;
  if (reeling) {
    len = Math.max(GRAPPLE.minLength, len - GRAPPLE.reelSpeed * dt);
    // Pull toward the anchor, but only up to the reel speed. Adding raw
    // acceleration instead sends the player past the anchor like a
    // slingshot, which is fun once and unusable after that.
    const closing = vx * ux + vy * uy + vz * uz;
    if (closing < GRAPPLE.reelSpeed) {
      const add = Math.min(GRAPPLE.pull * dt, GRAPPLE.reelSpeed - closing);
      vx += ux * add;
      vy += uy * add;
      vz += uz * add;
    }
  }
  // Inside the radius the rope is slack and does nothing. Only the reel
  // shortens it, so a swing that comes in close can still go back out.
  if (distance >= len) {
    const over = distance - len;
    const k = GRAPPLE.spring * over * dt;
    vx += ux * k;
    vy += uy * k;
    vz += uz * k;
    // Kill whatever part of the velocity is still pulling away from the
    // anchor. What is left is tangential, so the swing keeps its speed.
    const radial = vx * ux + vy * uy + vz * uz;
    if (radial < 0) {
      vx -= ux * radial;
      vy -= uy * radial;
      vz -= uz * radial;
    }
    // Ease the body back onto the sphere rather than snapping it, or a
    // fast swing reads as a series of jerks.
    const correct = Math.min(1, 10 * dt) * over;
    x += ux * correct;
    y += uy * correct;
    z += uz * correct;
  }

  return { x, y, z, vx, vy, vz, length: len, distance };
}

/** Attach the rope. `hit` is what `grappleCast` returned. */
export function attachGrapple(p, hit) {
  p.grapple = {
    anchor: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    box: hit.box,
    length: Math.max(GRAPPLE.minLength, hit.distance),
    t: 0,
  };
  p.dashUsed = false;
  return p.grapple;
}

/**
 * Let go. Momentum is kept, which is the whole point; `launch` adds the
 * upward kick you get for jumping off the rope.
 */
export function releaseGrapple(p, launch = false) {
  if (!p.grapple) return;
  p.grapple = null;
  p.grappleCooldown = 0.12;
  if (launch) {
    p.vy = Math.max(p.vy + GRAPPLE.launch, GRAPPLE.launch);
    p.jumpsLeft = Math.max(p.jumpsLeft, 1);
  }
}

/** Where the rope leaves the body, roughly chest height. */
export function grappleOrigin(p) {
  return { x: p.x, y: p.y + EYE_HEIGHT - 0.25, z: p.z };
}

// -------------------------------------------------------- platform carrying

/**
 * The box a body is standing on, or null. A body counts as supported when
 * its feet sit on the box top within a small tolerance and its cylinder
 * overlaps the box footprint.
 */
export function findSupport(x, z, feetY, radius, boxes, tolerance = 0.08) {
  for (const box of boxes) {
    const top = box.y + box.h;
    if (feetY < top - tolerance || feetY > top + tolerance) continue;
    const nearestX = Math.max(box.x, Math.min(x, box.x + box.w));
    const nearestZ = Math.max(box.z, Math.min(z, box.z + box.d));
    const dx = x - nearestX;
    const dz = z - nearestZ;
    if (dx * dx + dz * dz <= radius * radius) return box;
  }
  return null;
}

/**
 * Rotate a point about a vertical axis. A slewing jib carries whatever is
 * standing on it, and that is the whole of the transform.
 */
export function rotateAbout(x, z, cx, cz, angle) {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const dx = x - cx;
  const dz = z - cz;
  return { x: cx + dx * c + dz * s, z: cz - dx * s + dz * c };
}

// ------------------------------------------------------------------- update

/**
 * @param {ReturnType<typeof makePlayer>} p
 * @param {{ forward: number, strafe: number, sprint: boolean, jump: boolean, slide?: boolean, reel?: boolean }} input
 *   `jump` and `slide` are edges, true only on the frame the key went down
 * @param {{ boxes: import('./math.js').Box[], half: number }} level
 * @param {number} dt
 */
export function updatePlayer(p, input, level, dt) {
  const sinY = Math.sin(p.yaw);
  const cosY = Math.cos(p.yaw);
  let dx = input.strafe * cosY + input.forward * sinY;
  let dz = -input.strafe * sinY + input.forward * cosY;
  const len = Math.hypot(dx, dz);
  if (len > 1) {
    dx /= len;
    dz /= len;
  }
  const moving = len > 0.01;
  p.sprinting = input.sprint && moving && input.forward > 0;
  p.slideCooldown = Math.max(0, p.slideCooldown - dt);
  p.grappleCooldown = Math.max(0, p.grappleCooldown - dt);
  p.dashT = Math.max(0, p.dashT - dt);
  const grappled = p.grapple !== null;

  // Slide, then air dash: C does whichever the ground state allows.
  if (input.slide && !grappled) {
    if (p.grounded && p.slideT <= 0 && p.slideCooldown <= 0 && p.speedNow > SLIDE.minSpeed) {
      p.slideT = SLIDE.seconds;
      const s = Math.hypot(p.vx, p.vz) || 1;
      p.vx = (p.vx / s) * SLIDE.speed;
      p.vz = (p.vz / s) * SLIDE.speed;
    } else if (!p.grounded && !p.dashUsed) {
      p.dashUsed = true;
      p.dashT = DASH.seconds;
      const ax = moving ? dx : sinY;
      const az = moving ? dz : cosY;
      p.vx = ax * DASH.speed;
      p.vz = az * DASH.speed;
      p.vy = Math.max(p.vy, DASH.lift);
    }
  }

  if (p.slideT > 0) {
    // Sliding: no steering input, just low friction and the crouch.
    p.slideT -= dt;
    const decay = Math.exp(-SLIDE.friction * dt);
    p.vx *= decay;
    p.vz *= decay;
    if (p.slideT <= 0 || !p.grounded) {
      p.slideT = 0;
      p.slideCooldown = SLIDE.cooldown;
    }
  } else if (p.dashT > 0) {
    // The dash holds its own velocity for a moment, then normal air control.
  } else {
    const speed = p.sprinting ? SPRINT_SPEED : WALK_SPEED;
    const accel = p.grounded ? GROUND_ACCEL : AIR_ACCEL;
    if (grappled) {
      // On the rope you steer rather than drive: a nudge, so the swing is
      // still the thing that moves you.
      p.vx += dx * GRAPPLE.swingAssist * dt;
      p.vz += dz * GRAPPLE.swingAssist * dt;
    } else {
      p.vx = damp(p.vx, dx * speed, accel, dt);
      p.vz = damp(p.vz, dz * speed, accel, dt);
    }
  }
  p.crouch = damp(p.crouch, p.slideT > 0 ? SLIDE.crouch : 0, 14, dt);

  if (input.jump) {
    if (grappled) {
      releaseGrapple(p, true);
    } else if (p.jumpsLeft > 0) {
      p.vy = JUMP_SPEED;
      p.jumpsLeft--;
      p.grounded = false;
      p.slideT = 0;
    }
  }
  p.vy -= GRAVITY * dt;

  if (p.grapple) {
    p.grapple.t += dt;
    const step = ropeStep(p, p.grapple.anchor, p.grapple.length, { reeling: !!input.reel, dt });
    p.x = step.x;
    p.y = step.y;
    p.z = step.z;
    p.vx = step.vx;
    p.vy = step.vy;
    p.vz = step.vz;
    p.grapple.length = step.length;
    p.grapple.distance = step.distance;
    if (step.distance <= GRAPPLE.arriveDistance && input.reel) releaseGrapple(p, false);
  }

  const moved = moveBody(p, PLAYER_SHAPE, level, dt);
  p.x = moved.x;
  p.y = moved.y;
  p.z = moved.z;
  p.vy = moved.vy;
  if (moved.blockedX) p.vx = 0;
  if (moved.blockedZ) p.vz = 0;
  if (moved.grounded && !p.grounded) {
    p.jumpsLeft = 2;
    p.dashUsed = false;
  }
  p.grounded = moved.grounded;
  if (p.grounded) {
    p.jumpsLeft = 2;
    p.dashUsed = false;
    if (p.grapple) releaseGrapple(p, false);
  }

  p.speedNow = Math.hypot(p.vx, p.vz);
  if (p.grounded && p.speedNow > 0.5 && p.slideT <= 0) p.bobPhase += dt * p.speedNow * 1.7;
  return p;
}

export function lookBy(p, dYaw, dPitch) {
  p.yaw += dYaw;
  p.pitch = clamp(p.pitch + dPitch, -Math.PI / 2 + 0.05, Math.PI / 2 - 0.05);
}

export function eyePosition(p) {
  return { x: p.x, y: p.y + EYE_HEIGHT - (p.crouch ?? 0), z: p.z };
}
