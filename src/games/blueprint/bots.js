// Bots for the open lobby.
//
// A bot is a grunt with a different idea of who the enemy is. It reuses the
// enemy body plan and the grunt behaviour wholesale (makeEnemy, updateEnemy,
// enemyShape, figureShape from enemies.js) so a bot draws and moves exactly
// like the figures in the solo waves. Only three things are new here:
//
//   1. it picks the nearest combatant, human or bot, instead of the player
//   2. when nobody is in range it walks a ring of waypoints
//   3. it dies, waits three seconds, and comes back somewhere far away
//
// Bots belong to the host. When the host leaves, the next host adopts the last
// snapshot it saw (see net/lobby.js) and carries on with the same ids, so the
// figures on the sheet do not blink out and back in.
//
// Fill rule: the room keeps at least MIN_COMBATANTS bodies in it. Bots stand
// down one at a time as humans arrive, so a filling lobby drains smoothly
// rather than emptying all at once.

import { makeEnemy, updateEnemy, damageEnemy, enemyShape, enemyEye, figureShape } from './enemies.js';

export const MIN_COMBATANTS = 4;
export const RESPAWN_SECONDS = 3;
export const ENGAGE_RANGE = 34; // beyond this a bot stops caring and roams
export const WAYPOINT_RADIUS = 12; // close enough, walk to the next one
export const GRAPPLE_MIN_RANGE = 12;
export const GRAPPLE_MAX_RANGE = 40;
export const GRAPPLE_CHANCE = 0.35; // per opportunity, once the cooldown is up
export const GRAPPLE_COOLDOWN = [6, 12];

/**
 * Bot ids live at the top of the uint16 space so they never collide with the
 * relay ids handed to humans, which start at 1 and count up.
 */
export const BOT_ID_BASE = 0xff00;

const DEFAULT_DIFFICULTY = { hp: 1, speed: 1, damage: 1 };
const BOT_NAMES = ['DRAFT-A', 'DRAFT-B', 'DRAFT-C', 'DRAFT-D', 'DRAFT-E', 'DRAFT-F', 'DRAFT-G'];

/** How many bots the room wants, given the humans in it. */
export function desiredBotCount(humanCount, minCombatants = MIN_COMBATANTS) {
  return Math.max(0, minCombatants - Math.max(0, humanCount));
}

function randomBetween(rng, [lo, hi]) {
  return lo + rng() * (hi - lo);
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Pick the spawn point that is furthest from everyone currently alive, so a
 * respawning bot does not land in somebody's crosshair.
 */
export function farthestSpawn(spawns, combatants) {
  let best = spawns[0];
  let bestScore = -Infinity;
  for (const spawn of spawns) {
    let nearest = Infinity;
    for (const other of combatants) {
      if (other.dead) continue;
      nearest = Math.min(nearest, distance(spawn, other));
    }
    if (nearest > bestScore) {
      bestScore = nearest;
      best = spawn;
    }
  }
  return best ?? { x: 0, y: 0, z: 0 };
}

/**
 * Make one bot.
 *
 * @param {{ x: number, y: number, z: number }} at
 * @param {object} options
 * @param {number} options.id
 * @param {string} [options.name]
 * @param {number} [options.slot]   which waypoint ring offset it starts on
 * @param {object} [options.difficulty]
 * @param {() => number} [options.rng]
 */
export function makeBot(at, { id, name, slot = 0, difficulty = DEFAULT_DIFFICULTY, rng = Math.random } = {}) {
  const enemy = makeEnemy('grunt', at, difficulty);
  enemy.id = id;
  // makeEnemy seeds two fields from Math.random. Overwrite them from the
  // injected rng so a bot is reproducible in a test.
  enemy.phase = rng() * Math.PI * 2;
  enemy.losT = 0;
  return {
    id,
    name: name ?? BOT_NAMES[slot % BOT_NAMES.length],
    bot: true,
    slot,
    enemy,
    targetId: 0,
    roaming: true,
    waypoint: slot,
    respawnT: 0,
    grappleCool: randomBetween(rng, GRAPPLE_COOLDOWN),
    grappling: false,
    anchor: null,
  };
}

/** The nearest live combatant that is not this bot. */
export function nearestCombatant(bot, combatants) {
  let best = null;
  let bestDist = Infinity;
  for (const other of combatants) {
    if (!other || other.id === bot.id || other.dead) continue;
    const d = distance(bot.enemy, other);
    if (d < bestDist) {
      bestDist = d;
      best = other;
    }
  }
  return best ? { target: best, dist: bestDist } : null;
}

/**
 * Advance every bot one frame.
 *
 * @param {Array<object>} bots
 * @param {object} ctx
 * @param {Array<{ id: number, x: number, y: number, z: number, dead?: boolean }>} ctx.combatants
 *   everyone in the round including the bots themselves, so bots fight bots
 * @param {{ boxes: Array, half: number }} ctx.level
 * @param {object} [ctx.difficulty]
 * @param {Array<{ x: number, y: number, z: number }>} ctx.waypoints  roam ring
 * @param {Array<{ x: number, y: number, z: number }>} ctx.spawns     respawn points
 * @param {() => number} [ctx.rng]
 * @param {(bot: object, target: object) => ({ x: number, y: number, z: number }|null|void)} [ctx.grapple]
 *   optional hook. Return an anchor point to show the rope, or nothing to skip.
 * @param {number} dt
 * @returns {Array<object>} events: shoot, respawn, grapple
 */
export function updateBots(bots, ctx, dt) {
  const events = [];
  const rng = ctx.rng ?? Math.random;
  const difficulty = ctx.difficulty ?? DEFAULT_DIFFICULTY;
  const waypoints = ctx.waypoints?.length ? ctx.waypoints : ctx.spawns ?? [];

  for (const bot of bots) {
    const enemy = bot.enemy;

    if (enemy.state === 'dead') {
      bot.respawnT += dt;
      bot.grappling = false;
      bot.anchor = null;
      if (bot.respawnT >= RESPAWN_SECONDS) {
        const at = farthestSpawn(ctx.spawns ?? waypoints, ctx.combatants);
        respawnBot(bot, at, difficulty, rng);
        events.push({ kind: 'respawn', id: bot.id, at: { x: at.x, y: at.y, z: at.z } });
      }
      continue;
    }

    const near = nearestCombatant(bot, ctx.combatants);
    const engaged = near !== null && near.dist <= ENGAGE_RANGE;
    bot.roaming = !engaged;
    bot.targetId = engaged ? near.target.id : 0;

    let aimAt;
    if (engaged) {
      aimAt = near.target;
    } else {
      // Roam: walk the ring. The grunt stops at 11 m from whatever it is
      // heading for, so the waypoint is retired a shade before that.
      if (waypoints.length === 0) continue;
      let wp = waypoints[bot.waypoint % waypoints.length];
      if (distance(enemy, wp) <= WAYPOINT_RADIUS) {
        bot.waypoint = (bot.waypoint + 1) % waypoints.length;
        wp = waypoints[bot.waypoint];
      }
      aimAt = wp;
    }

    const raised = updateEnemy(enemy, aimAt, ctx.level, difficulty, dt, rng);
    for (const ev of raised) {
      // A roaming bot walks toward a spot on the ground. It must not shoot at it.
      if (!engaged && (ev.kind === 'shoot' || ev.kind === 'melee')) continue;
      events.push({ ...ev, id: bot.id, targetId: bot.targetId });
    }

    // Grapple occasionally, and only when the hook exists. Phase 1 owns the
    // grapple itself; this just asks for one.
    bot.grappleCool -= dt;
    if (engaged && bot.grappleCool <= 0 && typeof ctx.grapple === 'function'
      && near.dist >= GRAPPLE_MIN_RANGE && near.dist <= GRAPPLE_MAX_RANGE) {
      bot.grappleCool = randomBetween(rng, GRAPPLE_COOLDOWN);
      if (rng() < GRAPPLE_CHANCE) {
        const anchor = ctx.grapple(bot, near.target) ?? null;
        bot.grappling = Boolean(anchor);
        bot.anchor = anchor;
        events.push({ kind: 'grapple', id: bot.id, targetId: near.target.id, anchor });
      }
    }
  }
  return events;
}

function respawnBot(bot, at, difficulty, rng) {
  const fresh = makeEnemy('grunt', at, difficulty);
  fresh.id = bot.id;
  fresh.phase = rng() * Math.PI * 2;
  fresh.losT = 0;
  bot.enemy = fresh;
  bot.respawnT = 0;
  bot.roaming = true;
  bot.targetId = 0;
  bot.grappling = false;
  bot.anchor = null;
  bot.grappleCool = randomBetween(rng, GRAPPLE_COOLDOWN);
  return bot;
}

/** Damage a bot. Returns true when this killed it. */
export function damageBot(bot, amount, fromDir) {
  const killed = damageEnemy(bot.enemy, amount, fromDir);
  if (killed) bot.respawnT = 0;
  return killed;
}

/**
 * Bring the bot roster in line with the human count, one change per call.
 * The caller ticks this once a second or on every join and leave; either way
 * bots arrive and stand down one at a time rather than in a block.
 *
 * @returns {{ kind: 'bot-added'|'bot-removed', id: number, bot?: object }|null}
 */
export function reconcileBots(bots, humanCount, ctx = {}) {
  const want = desiredBotCount(humanCount, ctx.minCombatants ?? MIN_COMBATANTS);
  if (bots.length === want) return null;
  if (bots.length > want) {
    // Newest out first, so the veterans of the round stay.
    const removed = bots.pop();
    return { kind: 'bot-removed', id: removed.id };
  }
  const slot = nextFreeSlot(bots);
  const spawns = ctx.spawns ?? ctx.waypoints ?? [{ x: 0, y: 0, z: 0 }];
  const at = farthestSpawn(spawns, ctx.combatants ?? []);
  const bot = makeBot(at, {
    id: BOT_ID_BASE + slot,
    slot,
    difficulty: ctx.difficulty ?? DEFAULT_DIFFICULTY,
    rng: ctx.rng ?? Math.random,
  });
  bots.push(bot);
  return { kind: 'bot-added', id: bot.id, bot };
}

function nextFreeSlot(bots) {
  const used = new Set(bots.map((bot) => bot.slot));
  let slot = 0;
  while (used.has(slot)) slot++;
  return slot;
}

// --------------------------------------------------------------------------
// Handoff and wire shapes
// --------------------------------------------------------------------------

/**
 * The smallest description a new host needs to carry a bot on. Broadcast by
 * the host every couple of seconds and stashed by everyone else, so whoever
 * inherits the room can rebuild the roster where it stood.
 */
export function botSeeds(bots) {
  return bots.map((bot) => ({
    id: bot.id,
    slot: bot.slot,
    name: bot.name,
    x: bot.enemy.x,
    y: bot.enemy.y,
    z: bot.enemy.z,
    hp: bot.enemy.hp,
    dead: bot.enemy.state === 'dead',
    waypoint: bot.waypoint,
  }));
}

/** Rebuild a roster from seeds. Used on host migration. */
export function restoreBots(seeds, { difficulty = DEFAULT_DIFFICULTY, rng = Math.random } = {}) {
  return seeds.map((seed) => {
    const bot = makeBot({ x: seed.x, y: seed.y, z: seed.z }, {
      id: seed.id,
      slot: seed.slot ?? 0,
      name: seed.name,
      difficulty,
      rng,
    });
    bot.waypoint = seed.waypoint ?? bot.waypoint;
    bot.enemy.hp = Math.max(1, Math.min(bot.enemy.maxHp, seed.hp ?? bot.enemy.maxHp));
    // Adopted bots skip the draft-in animation; they are already on the sheet.
    bot.enemy.state = seed.dead ? 'dead' : 'hunt';
    bot.enemy.t = 0;
    if (seed.dead) bot.enemy.hp = 0;
    return bot;
  });
}

/** A bot in the shape codec.packState wants. */
export function botToActor(bot) {
  const enemy = bot.enemy;
  return {
    id: bot.id,
    x: enemy.x,
    y: enemy.y,
    z: enemy.z,
    yaw: enemy.facing,
    pitch: 0,
    vx: enemy.vx,
    vy: enemy.vy,
    vz: enemy.vz,
    hp: enemy.hp,
    weapon: 'rifle',
    grounded: true,
    grappling: bot.grappling && Boolean(bot.anchor),
    sprinting: false,
    dead: enemy.state === 'dead',
    bot: true,
    firing: false,
    anchor: bot.anchor,
  };
}

export { enemyShape, enemyEye, figureShape };
