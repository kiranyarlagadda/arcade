// The player: a cylinder with an eye on top. Movement is WASD relative to
// yaw, with a jump, a double jump, and sprint. Nothing here reads the DOM;
// the game feeds it a set of held keys and a delta time.

import { moveBody, damp, clamp } from './math.js';

export const EYE_HEIGHT = 1.6;
export const PLAYER_SHAPE = { radius: 0.4, height: 1.75 };
export const MAX_HP = 100;

const WALK_SPEED = 6.2;
const SPRINT_SPEED = 9;
const JUMP_SPEED = 7.4;
const GRAVITY = 22;
const GROUND_ACCEL = 14;
const AIR_ACCEL = 3.5;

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
  };
}

/**
 * @param {ReturnType<typeof makePlayer>} p
 * @param {{ forward: number, strafe: number, sprint: boolean, jump: boolean }} input  jump is an edge, true on the frame the key went down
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
  const speed = p.sprinting ? SPRINT_SPEED : WALK_SPEED;
  const accel = p.grounded ? GROUND_ACCEL : AIR_ACCEL;
  p.vx = damp(p.vx, dx * speed, accel, dt);
  p.vz = damp(p.vz, dz * speed, accel, dt);

  if (input.jump && p.jumpsLeft > 0) {
    p.vy = JUMP_SPEED;
    p.jumpsLeft--;
    p.grounded = false;
  }
  p.vy -= GRAVITY * dt;

  const moved = moveBody(p, PLAYER_SHAPE, level, dt);
  p.x = moved.x;
  p.y = moved.y;
  p.z = moved.z;
  p.vy = moved.vy;
  if (moved.blockedX) p.vx = 0;
  if (moved.blockedZ) p.vz = 0;
  if (moved.grounded && !p.grounded) p.jumpsLeft = 2;
  p.grounded = moved.grounded;
  if (p.grounded) p.jumpsLeft = 2;

  p.speedNow = Math.hypot(p.vx, p.vz);
  if (p.grounded && p.speedNow > 0.5) p.bobPhase += dt * p.speedNow * 1.7;
  return p;
}

export function lookBy(p, dYaw, dPitch) {
  p.yaw += dYaw;
  p.pitch = clamp(p.pitch + dPitch, -Math.PI / 2 + 0.05, Math.PI / 2 - 0.05);
}

export function eyePosition(p) {
  return { x: p.x, y: p.y + EYE_HEIGHT, z: p.z };
}
