// Enemies: figures drafted onto the sheet. Four types share one body plan
// (a stick figure that always faces the player) and differ in numbers and
// in what they hold. Movement is the same slide-along-boxes as the player,
// with a detour reflex when a wall blocks the straight line.

import { moveBody, hasLineOfSight, sub, length, scale, forwardVector, wrapAngle } from './math.js';
import { EYE_HEIGHT, PLAYER_SHAPE } from './player.js';

export const SPAWN_SECONDS = 0.8;
export const DEATH_SECONDS = 0.9;
const LOS_INTERVAL = 0.15;
const DETOUR_SECONDS = 0.7;

export const TYPES = {
  grunt: {
    name: 'GRUNT', hp: 100, speed: 4.4, scale: 1, bodyW: 1,
    range: 24, stop: 11, burst: 3, burstInterval: 0.14, cool: [1.4, 2.4],
    damage: 7, spread: 0.06, projectileSpeed: 34, score: 100, hat: 'cap',
  },
  rusher: {
    name: 'RUSHER', hp: 70, speed: 7, scale: 0.95, bodyW: 0.85,
    melee: true, reach: 2, windup: 0.35, cool: [0.9, 1.3],
    damage: 16, score: 120, hat: 'band',
  },
  heavy: {
    name: 'HEAVY', hp: 320, speed: 2.9, scale: 1.3, bodyW: 1.6,
    range: 16, stop: 8, burst: 1, pellets: 6, burstInterval: 0, cool: [2.2, 3],
    damage: 6, spread: 0.13, projectileSpeed: 30, score: 260, hat: 'helmet',
  },
  sniper: {
    name: 'SNIPER', hp: 60, speed: 3.4, scale: 1, bodyW: 0.8,
    range: 80, stop: 34, aimTime: 1.7, cool: [2.6, 3.4],
    damage: 24, spread: 0.004, projectileSpeed: 90, score: 180, hat: 'hood',
  },
};

let nextId = 1;

export function makeEnemy(type, at, difficulty) {
  const def = TYPES[type];
  const hp = Math.round(def.hp * difficulty.hp);
  return {
    id: nextId++,
    type,
    def,
    x: at.x,
    y: at.y,
    z: at.z,
    vx: 0,
    vy: 0,
    vz: 0,
    hp,
    maxHp: hp,
    state: 'spawn',
    t: 0, // time in the current state
    cool: def.cool[0],
    burstLeft: 0,
    burstT: 0,
    aimT: 0,
    windupT: -1,
    phase: Math.random() * Math.PI * 2,
    facing: 0,
    detour: { x: 0, z: 0, t: 0 },
    los: false,
    losT: Math.random() * LOS_INTERVAL,
    flash: 0,
    dist: Infinity,
    fallDir: 1,
  };
}

export function enemyShape(e) {
  return { radius: 0.32 * e.def.scale, height: 1.5 * e.def.scale };
}

export function enemyHead(e) {
  const s = e.def.scale;
  return { center: { x: e.x, y: e.y + 1.62 * s, z: e.z }, radius: 0.22 * s };
}

export function enemyEye(e) {
  return { x: e.x, y: e.y + 1.55 * e.def.scale, z: e.z };
}

function randomBetween(rng, [lo, hi]) {
  return lo + rng() * (hi - lo);
}

/**
 * Advance one enemy. Returns a list of events for the game to act on:
 *   { kind: 'shoot', from, dir, speed, damage }   one projectile
 *   { kind: 'melee', damage }                      landed a melee hit
 *
 * @param {ReturnType<typeof makeEnemy>} e
 * @param {{ x: number, y: number, z: number }} player  feet position
 * @param {{ boxes: import('./math.js').Box[], half: number }} level
 * @param {{ speed: number, damage: number }} difficulty
 * @param {number} dt
 * @param {() => number} rng
 */
export function updateEnemy(e, player, level, difficulty, dt, rng) {
  const events = [];
  e.t += dt;
  e.flash = Math.max(0, e.flash - dt);

  if (e.state === 'spawn') {
    if (e.t >= SPAWN_SECONDS) {
      e.state = 'hunt';
      e.t = 0;
    }
    return events;
  }
  if (e.state === 'dead') return events;

  const def = e.def;
  const dx = player.x - e.x;
  const dz = player.z - e.z;
  const dist = Math.hypot(dx, dz);
  e.dist = dist;
  e.facing = Math.atan2(dx, dz);
  const ux = dist > 1e-6 ? dx / dist : 0;
  const uz = dist > 1e-6 ? dz / dist : 1;

  e.losT -= dt;
  if (e.losT <= 0) {
    e.losT = LOS_INTERVAL;
    e.los = hasLineOfSight(enemyEye(e), { x: player.x, y: player.y + EYE_HEIGHT, z: player.z }, level.boxes);
  }

  // Where to go.
  let wantMove = false;
  if (def.melee) wantMove = dist > def.reach * 0.8;
  else wantMove = dist > def.stop || !e.los;

  let mx = 0;
  let mz = 0;
  if (e.detour.t > 0) {
    e.detour.t -= dt;
    mx = e.detour.x;
    mz = e.detour.z;
  } else if (wantMove) {
    mx = ux;
    mz = uz;
  }
  const speed = def.speed * difficulty.speed;
  e.vx = mx * speed;
  e.vz = mz * speed;
  e.vy -= 22 * dt;
  const moved = moveBody(e, enemyShape(e), level, dt);
  e.x = moved.x;
  e.y = moved.y;
  e.z = moved.z;
  e.vy = moved.vy;
  if ((moved.blockedX || moved.blockedZ) && e.detour.t <= 0 && wantMove) {
    // Slide sideways around whatever is in the way, picking the side that
    // is closer to the direction we were already heading.
    const sign = rng() < 0.5 ? 1 : -1;
    e.detour = { x: uz * sign, z: -ux * sign, t: DETOUR_SECONDS };
  }
  if (mx !== 0 || mz !== 0) e.phase += dt * speed * 1.6;

  // What to do about the player.
  e.cool -= dt;
  if (def.melee) {
    if (e.windupT >= 0) {
      e.windupT += dt;
      if (e.windupT >= def.windup) {
        e.windupT = -1;
        e.cool = randomBetween(rng, def.cool);
        if (dist <= def.reach + 0.4) events.push({ kind: 'melee', damage: def.damage * difficulty.damage });
      }
    } else if (dist <= def.reach && e.cool <= 0) {
      e.windupT = 0;
    }
    return events;
  }

  const canShoot = e.los && dist <= def.range;
  if (def.aimTime) {
    // Snipers telegraph: a growing aim line, then one accurate shot.
    if (canShoot && e.cool <= 0) {
      e.aimT += dt;
      if (e.aimT >= def.aimTime) {
        e.aimT = 0;
        e.cool = randomBetween(rng, def.cool);
        events.push(projectileToward(e, player, def, difficulty, rng));
      }
    } else {
      e.aimT = Math.max(0, e.aimT - dt * 2);
    }
    return events;
  }

  if (e.burstLeft > 0) {
    e.burstT -= dt;
    if (e.burstT <= 0) {
      e.burstLeft--;
      e.burstT = def.burstInterval;
      const pellets = def.pellets ?? 1;
      for (let i = 0; i < pellets; i++) events.push(projectileToward(e, player, def, difficulty, rng));
    }
  } else if (canShoot && e.cool <= 0) {
    e.burstLeft = def.burst;
    e.burstT = 0;
    e.cool = randomBetween(rng, def.cool);
  }
  return events;
}

function projectileToward(e, player, def, difficulty, rng) {
  const from = enemyEye(e);
  const target = { x: player.x, y: player.y + EYE_HEIGHT * 0.75, z: player.z };
  const d = sub(target, from);
  const dist = length(d) || 1;
  const yaw = Math.atan2(d.x, d.z) + (rng() - 0.5) * 2 * def.spread;
  const pitch = Math.asin(d.y / dist) + (rng() - 0.5) * 2 * def.spread;
  return {
    kind: 'shoot',
    from,
    dir: forwardVector(yaw, pitch),
    speed: def.projectileSpeed,
    damage: def.damage * difficulty.damage,
  };
}

/** Apply damage. Returns true if this shot killed it. */
export function damageEnemy(e, amount, fromDir) {
  if (e.state === 'dead') return false;
  e.hp -= amount;
  e.flash = 0.09;
  if (e.hp > 0) return false;
  e.state = 'dead';
  e.t = 0;
  e.hp = 0;
  // Fall away from the shot, judged by which side of the figure it came from.
  const right = { x: Math.cos(e.facing), z: -Math.sin(e.facing) };
  e.fallDir = fromDir && fromDir.x * right.x + fromDir.z * right.z > 0 ? 1 : -1;
  return true;
}

/**
 * Advance one projectile. Returns 'box' if it hit level geometry, 'player'
 * if it hit the player, 'expired' when it ran out, or null while flying.
 */
export function updateProjectile(pr, player, level, dt) {
  pr.life -= dt;
  if (pr.life <= 0) return 'expired';
  const step = pr.speed * dt;
  const nx = pr.x + pr.dir.x * step;
  const ny = pr.y + pr.dir.y * step;
  const nz = pr.z + pr.dir.z * step;
  // Level hit along this frame's travel.
  for (const box of level.boxes) {
    const t = rayBoxSegment(pr, box, step);
    if (t !== null) return 'box';
  }
  if (ny < 0) return 'box';
  if (Math.abs(nx) > level.half || Math.abs(nz) > level.half) return 'box';
  // Player hit: closest approach of the travel segment to the player's axis.
  if (pr.from !== 'player') {
    const hit = segmentHitsCylinder(pr, { x: nx, y: ny, z: nz }, player, PLAYER_SHAPE.radius + 0.1, PLAYER_SHAPE.height);
    if (hit) return 'player';
  }
  pr.x = nx;
  pr.y = ny;
  pr.z = nz;
  return null;
}

function rayBoxSegment(pr, box, step) {
  // Cheap slab test restricted to the segment length.
  let tmin = 0;
  let tmax = step;
  const o = [pr.x, pr.y, pr.z];
  const d = [pr.dir.x, pr.dir.y, pr.dir.z];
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

function segmentHitsCylinder(a, b, base, radius, height) {
  // Sample the segment; projectiles move at most ~1.5 m per frame so a few
  // samples catch a 0.5 m radius body.
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z + (b.z - a.z) * t;
    if (y < base.y || y > base.y + height) continue;
    const dx = x - base.x;
    const dz = z - base.z;
    if (dx * dx + dz * dz <= radius * radius) return true;
  }
  return false;
}

/**
 * The figure as segments and circles in a local (u, v) frame: u to the
 * figure's right as seen by the viewer, v up, both in metres. The renderer
 * maps these onto a billboard facing the camera. Kept here so the body plan
 * lives with the numbers that describe it.
 *
 * @returns {{ lines: number[][], circles: Array<{ u: number, v: number, r: number }>, aim?: boolean }}
 */
export function figureShape(e) {
  const def = e.def;
  const s = def.scale;
  const w = def.bodyW;
  const lines = [];
  const circles = [];
  const walking = e.state === 'hunt' && (e.vx !== 0 || e.vz !== 0);
  const swing = walking ? Math.sin(e.phase) * 0.55 : 0;

  const headV = 1.62 * s;
  const neckV = 1.42 * s;
  const shoulderV = 1.34 * s;
  const hipV = 0.86 * s;
  const shoulderU = 0.27 * s * w;
  const hipU = 0.16 * s * w;
  const legL = 0.86 * s;
  const armL = 0.62 * s;

  circles.push({ u: 0, v: headV, r: 0.2 * s });
  lines.push([0, neckV, 0, hipV]);
  lines.push([-shoulderU, shoulderV, shoulderU, shoulderV]);
  lines.push([-hipU, hipV, hipU, hipV]);

  // Legs, opposite phase.
  const l1 = swing;
  const l2 = -swing;
  lines.push([-hipU, hipV, -hipU + Math.sin(l1) * legL, hipV - Math.cos(l1) * legL]);
  lines.push([hipU, hipV, hipU + Math.sin(l2) * legL, hipV - Math.cos(l2) * legL]);

  // Arms and whatever they hold.
  if (def.melee) {
    // Left arm swings, right arm holds the blade up; the windup pulls it back.
    const a = -swing * 0.8;
    lines.push([-shoulderU, shoulderV, -shoulderU + Math.sin(a) * armL, shoulderV - Math.cos(a) * armL]);
    const wind = e.windupT >= 0 ? Math.min(1, e.windupT / def.windup) : 0;
    const bladeAngle = -0.5 - wind * 1.2; // radians from vertical, leaning outward then back
    const handU = shoulderU + 0.28 * s;
    const handV = shoulderV + 0.25 * s;
    lines.push([shoulderU, shoulderV, handU, handV]);
    const bl = 0.8 * s;
    lines.push([handU, handV, handU + Math.sin(bladeAngle) * bl, handV + Math.cos(bladeAngle) * bl]);
  } else if (def.aimTime) {
    // Long rifle held across the body, barrel out to the right.
    lines.push([-shoulderU, shoulderV, 0.1 * s, shoulderV - 0.3 * s]);
    lines.push([shoulderU, shoulderV, 0.25 * s, shoulderV - 0.35 * s]);
    lines.push([-0.2 * s, shoulderV - 0.2 * s, 0.9 * s, shoulderV - 0.45 * s]);
  } else {
    // Gun held in both hands, pointed at the viewer: a short stub below the chest.
    lines.push([-shoulderU, shoulderV, -0.08 * s, shoulderV - 0.35 * s]);
    lines.push([shoulderU, shoulderV, 0.12 * s, shoulderV - 0.35 * s]);
    const gw = def.pellets ? 0.16 * s : 0.09 * s;
    lines.push([-gw, shoulderV - 0.35 * s, gw, shoulderV - 0.35 * s]);
    lines.push([-gw, shoulderV - 0.35 * s, -gw, shoulderV - 0.5 * s]);
    lines.push([gw, shoulderV - 0.35 * s, gw, shoulderV - 0.5 * s]);
  }

  // Hats tell the types apart at a distance.
  const r = 0.2 * s;
  if (def.hat === 'cap') {
    lines.push([-r, headV + r * 0.5, r * 1.4, headV + r * 0.5]);
  } else if (def.hat === 'helmet') {
    lines.push([-r * 1.25, headV + r * 0.2, r * 1.25, headV + r * 0.2]);
    lines.push([-r * 1.25, headV + r * 0.2, -r * 0.9, headV + r * 1.15]);
    lines.push([r * 1.25, headV + r * 0.2, r * 0.9, headV + r * 1.15]);
  } else if (def.hat === 'hood') {
    lines.push([-r * 1.2, headV - r * 0.6, 0, headV + r * 1.5]);
    lines.push([r * 1.2, headV - r * 0.6, 0, headV + r * 1.5]);
  } else if (def.hat === 'band') {
    lines.push([-r, headV + r * 0.35, r, headV + r * 0.35]);
    lines.push([r, headV + r * 0.35, r * 1.8, headV + r * 0.9]);
  }

  return { lines, circles };
}

export { wrapAngle, scale };
