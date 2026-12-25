// Blueprint: a first-person wave shooter drawn as a construction blueprint.
// White lines on a blue sheet, nothing filled. The world is boxes, the
// enemies are stick figures drafted onto the page, and the whole thing is a
// software wireframe projection on one Canvas 2D context.
//
// This file is the glue: canvas, input, the run state machine, and the frame
// loop. Maths lives in math.js, the body plan in enemies.js, drawing in
// render.js, and the level in level.js.

import { makeCamera, forwardVector, rayBoxes, rayCylinder, raySphere, project, clamp, damp } from './math.js';
import {
  LEVEL, BOXES, PLAYER_START, SPAWNS, MOVERS, gridSegments, wallSegments, siteSegments, moverSegments,
  updateMovers, resetMovers, moverOf,
} from './level.js';
import {
  makePlayer, updatePlayer, lookBy, eyePosition, MAX_HP, PLAYER_SHAPE, EYE_HEIGHT, GRAPPLE,
  grappleCast, attachGrapple, releaseGrapple, grappleOrigin, findSupport, rotateAbout,
} from './player.js';
import {
  makeEnemy, updateEnemy, damageEnemy, updateProjectile, enemyShape, enemyHead, enemyEye,
} from './enemies.js';
import { WEAPONS, WEAPON_ORDER, makeWeaponState, spreadShot } from './weapons.js';
import {
  DIFFICULTY, composeWave, spawnInterval, spawnsOneAtATime, firstShotDelay,
  INTERMISSION_SECONDS, WAVE_HEAL,
} from './waves.js';
import { summarize } from './stats.js';
import { loadOptions, saveOptions, loadBest, saveBest } from './options.js';
import {
  PALETTE, FONT_MONO, drawSheet, strokeSegments, strokeSegmentsFaded, drawEnemy, drawAimLine, drawProjectiles, drawImpacts,
  drawViewmodel, drawCrosshair, drawFrame, drawHud, drawDamage, drawBanner, drawCenteredLines, drawLegend,
  makeOccluders, splitHidden, drawRope, drawAnchor, drawGrappleReady,
} from './render.js';
import { makeAudio } from './audio.js';
import { connectRelay, DEFAULT_RELAY_URL } from './net/relay.js';
import {
  packState, unpackState, encodeEvent, decodeEvent, sanitizeName, EVENT,
  evJoin, evLeave, evShot, evHit, evKill, evRound,
} from './net/codec.js';
import { makeLobby } from './net/lobby.js';
import {
  updateBots, reconcileBots, restoreBots, botSeeds, botToActor, damageBot,
  farthestSpawn, MIN_COMBATANTS,
} from './bots.js';
import { TYPES } from './enemies.js';

export const meta = {
  title: 'Blueprint',
  blurb: 'A first-person wave shooter drawn as a blueprint: white lines on a blue sheet, waves of drafted figures.',
  tags: ['shooter', 'canvas', '3d'],
  params: {
    mode: { type: 'select', label: 'Mode', default: 'solo', options: ['solo', 'online'] },
    difficulty: { type: 'select', label: 'Difficulty', default: 'normal', options: ['easy', 'normal', 'hard'] },
    sensitivity: { type: 'number', label: 'Sensitivity', default: 1, min: 0.2, max: 3, step: 0.05 },
    fov: { type: 'number', label: 'Field of view', default: 90, min: 70, max: 110, step: 5 },
    relay: { type: 'string', label: 'Relay', default: DEFAULT_RELAY_URL },
    room: { type: 'string', label: 'Room', default: 'open' },
    name: { type: 'string', label: 'Name', default: '' },
    // The element already owns the `name` attribute, which is how it picks
    // which game to load, so the player's name arrives on `nick` instead.
    // The `name` param stays for the stored option and the default.
    nick: { type: 'string', label: 'Name attribute', default: '' },
  },
};

const LOOK_RATE = 0.0022; // radians per pixel of mouse travel at sensitivity 1
const MAX_DT = 1 / 30;
const BANNER_SECONDS = 2.2;
const ORBIT_SECONDS = 20; // how long the title screen turns before it rests
const ORBIT_EASE_SECONDS = 2; // time to reach full speed, and to stop again
const MAX_PROJECTILES = 200;

// ------------------------------------------------------------------ online
const NET_HZ = 20;
const NET_INTERVAL = 1 / NET_HZ;
const SNAPSHOT_INTERVAL = 2; // bot seeds, so a new host can adopt the roster
const ROUND_BROADCAST_INTERVAL = 2;
const RECONCILE_INTERVAL = 1;
const INTERPOLATION_MS = 100; // draw remotes this far behind, per the net README
const SHOT_EVENT_INTERVAL = 1 / 6; // cosmetic, throttled to stay inside the relay's 40/s
const CONNECT_TIMEOUT_MS = 4000;
const REMOTE_STALE_MS = 6000;
const RESPAWN_SECONDS = 3;

/**
 * The spawn point furthest from everyone else, used when a player comes back
 * after a death. Pure, and exported so the choice can be tested without a
 * canvas or a socket.
 *
 * @param {Array<{x:number,y:number,z:number}>} spawns
 * @param {Array<{x:number,y:number,z:number,dead?:boolean}>} others
 */
export function pickRespawnPoint(spawns, others) {
  return farthestSpawn(spawns, others ?? []);
}

/** The name that goes on the wire and on the tag above the figure. */
export function resolveName(raw) {
  return sanitizeName(raw);
}

/**
 * @param {{ container: HTMLElement, params: Record<string, *>, element: HTMLElement }} args
 */
export function create({ container, params, element }) {
  const stored = loadOptions();
  function initial(key) {
    if (element.hasAttribute(key)) return params[key];
    if (Object.prototype.hasOwnProperty.call(stored, key)) return stored[key];
    return params[key];
  }
  let current = {
    mode: initial('mode'),
    difficulty: initial('difficulty'),
    sensitivity: initial('sensitivity'),
    fov: initial('fov'),
    relay: initial('relay'),
    room: initial('room'),
    name: initial('name'),
  };
  // `name` is also the attribute <arcade-game> uses to pick the game, so an
  // element mounted as name="blueprint" hands us "blueprint" as the player's
  // name. Ignore that, and let a `nick` attribute win when there is one.
  if (current.name === element.getAttribute('name')) current.name = stored.name ?? '';
  const nick = element.getAttribute('nick');
  if (nick) current.name = nick;
  let myName = resolveName(current.name);
  current.name = myName;
  let muted = stored.muted === true;
  const audio = makeAudio({ muted });

  /** Options carry the params plus the two things that are not params. */
  function persistOptions() {
    saveOptions({ ...current, name: myName, muted });
  }

  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'crosshair';
  container.appendChild(canvas);
  let ctx = canvas.getContext('2d');

  let cssW = 1;
  let cssH = 1;

  let reducedMotionQuery = null;
  let reducedMotion = false;
  try {
    reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
    reducedMotion = reducedMotionQuery?.matches ?? false;
  } catch {
    reducedMotionQuery = null;
  }
  const onReducedMotionChange = (e) => {
    reducedMotion = e.matches;
  };
  reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange);

  // Static geometry, projected fresh every frame but built once. The site is
  // drawn from its own segment list, which is far richer than the boxes it
  // collides with: lattice, rebar, railings and hatch have no collision.
  const grid = gridSegments();
  const fence = wallSegments();
  const site = siteSegments();
  const drawn = []; // site plus whatever the movers are showing this frame
  const split = { visible: [], hidden: [] };

  // ----------------------------------------------------------------- state
  let state = 'idle';
  let hostPaused = false;
  let lockPaused = false;
  let locked = false;
  let disposed = false;
  let raf = null;
  let lastFrameTime = null;
  let idleTime = 0;
  let orbitLeft = ORBIT_SECONDS;
  let orbitSpeed = 1;

  let player = makePlayer(PLAYER_START);
  let enemies = [];
  let projectiles = [];
  let impacts = [];
  let wave = 0;
  let spawnQueue = [];
  let spawnTimer = 0;
  let intermission = 0;
  let bannerT = 0;
  let bannerTitle = '';
  let bannerSub = '';
  let score = 0;
  let kills = 0;
  let shots = 0;
  let shotsHit = 0;
  let runSeconds = 0;

  let weapons = { rifle: makeWeaponState('rifle'), shotgun: makeWeaponState('shotgun') };
  let weaponId = 'rifle';
  let firing = false;
  let fireEdge = false;
  let kick = 0;
  let pitchKick = 0;
  let muzzle = 0;
  let hitMarker = 0;
  let hitMarkerKill = false;
  let damageFlash = 0;
  let damageAngle = 0;

  // Online. `online` is the live truth: the mode param says what was asked
  // for, this says whether a relay actually answered.
  let online = false;
  let net = null;
  let lobby = null;
  let bots = [];
  /** @type {Map<number, { actor: object, previous: object|null, at: number, previousAt: number, name: string, figure: object }>} */
  let remotes = new Map();
  let netAccumulator = 0;
  let netSeq = 0;
  let snapshotAccumulator = 0;
  let reconcileAccumulator = 0;
  let roundAccumulator = 0;
  let shotEventCooldown = 0;
  let netStatus = 'idle'; // idle, connecting, joined, offline
  let netMessage = '';
  let connectTimer = null;
  let respawnT = 0;
  let lastAttacker = 0;
  let scoreboardHeld = false;
  let roundPhase = 'running';

  const keys = new Set();
  let jumpEdge = false;
  let slideEdge = false;
  let grappleHeld = false;
  let grappleEdge = false;
  let grappleReady = 0;

  function difficulty() {
    return DIFFICULTY[current.difficulty] ?? DIFFICULTY.normal;
  }

  function bestFor() {
    return loadBest()[current.difficulty] ?? { score: 0, wave: 0 };
  }

  function emitState() {
    element.dispatchEvent(new CustomEvent('game-state', { detail: { state }, bubbles: true, composed: true }));
  }

  // ---------------------------------------------------------------- layout
  function layout() {
    cssW = Math.max(1, container.clientWidth || 1);
    cssH = Math.max(1, container.clientHeight || 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    ctx = canvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawOnce(performance.now());
  }
  const resizeObserver = new ResizeObserver(() => layout());
  resizeObserver.observe(container);

  // ----------------------------------------------------------------- waves
  function startWave(n) {
    wave = n;
    spawnQueue = composeWave(n, current.difficulty);
    spawnTimer = 0.4;
    bannerT = BANNER_SECONDS;
    bannerTitle = `WAVE ${String(n).padStart(2, '0')}`;
    bannerSub = n === 1 ? 'they are being drafted onto the sheet' : `${spawnQueue.length} figures`;
  }

  function pickSpawn() {
    // The farthest few spawn points from the player, then one at random, so
    // nothing appears in the player's face.
    const sorted = SPAWNS.map((s) => ({ s, d: Math.hypot(s.x - player.x, s.z - player.z) }))
      .sort((a, b) => b.d - a.d)
      .slice(0, 6);
    return sorted[Math.floor(Math.random() * sorted.length)].s;
  }

  function updateWaves(dt) {
    if (spawnQueue.length > 0) {
      // Wave 1 holds the next figure back until the last one is gone, so the
      // opening is one grunt at a time.
      const waiting = spawnsOneAtATime(wave) && enemies.some((e) => e.state !== 'dead');
      spawnTimer -= waiting ? 0 : dt;
      if (spawnTimer <= 0) {
        spawnTimer = spawnInterval(wave);
        const type = spawnQueue.shift();
        const enemy = makeEnemy(type, pickSpawn(), difficulty());
        enemy.cool = Math.max(enemy.cool, firstShotDelay(wave));
        enemies.push(enemy);
        audio.draft();
      }
      return;
    }
    const alive = enemies.some((e) => e.state !== 'dead');
    if (alive) return;
    if (intermission <= 0) {
      intermission = INTERMISSION_SECONDS;
      score += wave * 50;
      player.hp = Math.min(MAX_HP, player.hp + WAVE_HEAL);
      bannerT = BANNER_SECONDS;
      bannerTitle = 'SHEET CLEAR';
      bannerSub = `wave ${wave} done, +${wave * 50}`;
      audio.waveClear();
      return;
    }
    intermission -= dt;
    if (intermission <= 0) startWave(wave + 1);
  }

  // -------------------------------------------------------------- shooting
  function currentWeapon() {
    return { def: WEAPONS[weaponId], st: weapons[weaponId] };
  }

  function startReload() {
    const { def, st } = currentWeapon();
    if (st.reloading > 0 || st.ammo === def.magazine) return;
    st.reloading = def.reload;
  }

  function switchWeapon(id) {
    if (!WEAPONS[id] || id === weaponId) return;
    weaponId = id;
    firing = false;
  }

  function fire(now) {
    const { def, st } = currentWeapon();
    if (st.cooldown > 0 || st.reloading > 0) return;
    if (st.ammo <= 0) {
      startReload();
      return;
    }
    st.ammo--;
    st.cooldown = def.interval;
    shots++;
    kick = 1;
    muzzle = 1;
    pitchKick += def.kick;
    audio.shot(weaponId);
    const eye = eyePosition(player);
    const moveSpread = clamp(player.speedNow / 9, 0, 1) * def.moveSpread + (player.grounded ? 0 : 0.02);
    let anyHit = false;
    let lastDir = forwardVector(player.yaw, player.pitch);
    for (let i = 0; i < def.pellets; i++) {
      const aim = spreadShot(player.yaw, player.pitch, def.spread + moveSpread, Math.random);
      const dir = forwardVector(aim.yaw, aim.pitch);
      lastDir = dir;
      const wall = rayBoxes(eye, dir, BOXES, def.range);
      let maxT = wall ? wall.t : def.range;
      let hitHead = false;
      // The nearest of three kinds of body: a wave enemy, a bot we own, or a
      // remote human. Whichever wins the ray gets the damage.
      let hitEnemy = null;
      let hitBot = null;
      let hitRemote = null;
      const takeEnemy = (e, t, head, bot) => {
        maxT = t;
        hitHead = head;
        hitEnemy = e;
        hitBot = bot ?? null;
        hitRemote = null;
      };
      for (const e of enemies) {
        if (e.state === 'dead') continue;
        const head = enemyHead(e);
        const th = raySphere(eye, dir, head.center, head.radius, maxT);
        if (th !== null) {
          takeEnemy(e, th, true, null);
          continue;
        }
        const shape = enemyShape(e);
        const tb = rayCylinder(eye, dir, e, shape.radius, shape.height, maxT);
        if (tb !== null) takeEnemy(e, tb, false, null);
      }
      for (const bot of bots) {
        const e = bot.enemy;
        if (e.state === 'dead') continue;
        const head = enemyHead(e);
        const th = raySphere(eye, dir, head.center, head.radius, maxT);
        if (th !== null) {
          takeEnemy(e, th, true, bot);
          continue;
        }
        const shape = enemyShape(e);
        const tb = rayCylinder(eye, dir, e, shape.radius, shape.height, maxT);
        if (tb !== null) takeEnemy(e, tb, false, bot);
      }
      for (const remote of remotes.values()) {
        if (remote.actor.dead) continue;
        const f = remote.figure;
        const head = { x: f.x, y: f.y + EYE_HEIGHT, z: f.z };
        const th = raySphere(eye, dir, head, 0.24, maxT);
        if (th !== null) {
          maxT = th;
          hitHead = true;
          hitEnemy = null;
          hitBot = null;
          hitRemote = remote;
          continue;
        }
        const tb = rayCylinder(eye, dir, f, PLAYER_SHAPE.radius, PLAYER_SHAPE.height, maxT);
        if (tb !== null) {
          maxT = tb;
          hitHead = false;
          hitEnemy = null;
          hitBot = null;
          hitRemote = remote;
        }
      }
      const at = { x: eye.x + dir.x * maxT, y: eye.y + dir.y * maxT, z: eye.z + dir.z * maxT };
      const dmg = def.damage * (hitHead ? def.headshot : 1);
      if (hitRemote) {
        anyHit = true;
        // Shooter authoritative: we say we hit, they take it and confirm.
        impacts.push({ at, start: now, duration: 220, kill: false });
        hitRemote.figure.flash = 1;
        broadcast(evHit({ id: myId(), target: hitRemote.id, damage: dmg, headshot: hitHead, seq: netSeq }));
      } else if (hitBot) {
        anyHit = true;
        if (lobby?.isHost()) {
          const killed = damageBot(hitBot, dmg, dir);
          impacts.push({ at, start: now, duration: killed ? 420 : 220, kill: killed });
          if (killed) {
            const kill = evKill({ id: myId(), target: hitBot.id, weapon: weaponId, headshot: hitHead });
            broadcast(kill);
            lobby.recordKill(kill.id, kill.target);
            kills++;
            score += 100;
            hitMarkerKill = true;
            audio.kill();
          }
        } else {
          impacts.push({ at, start: now, duration: 220, kill: false });
          broadcast(evHit({ id: myId(), target: hitBot.id, damage: dmg, headshot: hitHead, seq: netSeq }));
        }
      } else if (hitEnemy) {
        anyHit = true;
        const killed = damageEnemy(hitEnemy, dmg, dir);
        impacts.push({ at, start: now, duration: killed ? 420 : 220, kill: killed });
        if (killed) {
          kills++;
          score += hitEnemy.def.score + (hitHead ? 50 : 0);
          hitMarkerKill = true;
          audio.kill();
        }
      } else if (wall || maxT < def.range) {
        impacts.push({ at, start: now, duration: 200, kill: false });
      }
    }
    if (anyHit) {
      shotsHit++;
      hitMarker = 1;
    }
    // The tracer everyone else sees. Throttled: it is cosmetic, and the relay
    // caps a connection at 40 messages a second.
    if (online && net && shotEventCooldown <= 0) {
      shotEventCooldown = SHOT_EVENT_INTERVAL;
      broadcast(evShot({ id: myId(), from: eye, dir: lastDir, weapon: weaponId, seq: netSeq }));
    }
  }

  // ---------------------------------------------------------------- grapple
  function tryGrapple() {
    if (player.grapple || player.grappleCooldown > 0) return;
    const dir = forwardVector(player.yaw, player.pitch);
    const hit = grappleCast(eyePosition(player), dir, BOXES, GRAPPLE.range);
    if (!hit) return;
    attachGrapple(player, hit);
  }

  /**
   * Carry whatever the player is standing on. The slewing jib turns about
   * its mast, so a player on it is rotated by the same angle before anything
   * else moves, which is what makes it feel like a platform and not ice.
   */
  function carryOnMovers(dt) {
    if (!player.grounded) {
      updateMovers(dt);
      return;
    }
    const support = findSupport(player.x, player.z, player.y, PLAYER_SHAPE.radius + 0.05, BOXES);
    const mover = support ? moverOf(support) : null;
    updateMovers(dt);
    if (!mover) return;
    const next = rotateAbout(player.x, player.z, mover.cx, mover.cz, -mover.delta);
    player.x = next.x;
    player.z = next.z;
  }

  // ---------------------------------------------------------------- online
  //
  // Nothing here runs in solo. The relay is opened when an online run starts
  // and closed when it ends, so the idle screen never holds a socket.

  function myId() {
    return net?.id ?? 0;
  }

  function broadcast(event) {
    if (!net) return;
    net.sendEvent(encodeEvent(event));
  }

  /** The local player in the shape the codec wants. */
  function playerToActor() {
    return {
      id: myId(),
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      pitch: player.pitch,
      vx: player.vx,
      vy: player.vy,
      vz: player.vz,
      hp: Math.max(0, Math.round(player.hp)),
      weapon: weaponId,
      grounded: player.grounded,
      grappling: player.grapple !== null,
      sprinting: player.sprinting,
      dead: player.hp <= 0,
      bot: false,
      firing: muzzle > 0.3,
      anchor: player.grapple?.anchor ?? null,
    };
  }

  /** Everyone in the round: me, every remote figure, every bot I own. */
  function combatants() {
    const list = [{ id: myId(), x: player.x, y: player.y, z: player.z, dead: player.hp <= 0 }];
    for (const remote of remotes.values()) {
      const f = remote.figure;
      list.push({ id: remote.id, x: f.x, y: f.y, z: f.z, dead: remote.actor.dead });
    }
    for (const bot of bots) {
      list.push({ id: bot.id, x: bot.enemy.x, y: bot.enemy.y, z: bot.enemy.z, dead: bot.enemy.state === 'dead' });
    }
    return list;
  }

  /** A bot's grapple: cast from its eye toward the target and up. */
  function botGrapple(bot, target) {
    const dx = target.x - bot.enemy.x;
    const dz = target.z - bot.enemy.z;
    const len = Math.hypot(dx, 14, dz) || 1;
    const dir = { x: dx / len, y: 14 / len, z: dz / len };
    const hit = grappleCast({ x: bot.enemy.x, y: bot.enemy.y + 1.55, z: bot.enemy.z }, dir, BOXES, GRAPPLE.range);
    if (!hit) return null;
    bot.enemy.vy = 9;
    return hit.point;
  }

  function botCtx() {
    return {
      level: LEVEL,
      spawns: SPAWNS,
      waypoints: SPAWNS,
      combatants: combatants(),
      difficulty: difficulty(),
      rng: Math.random,
      grapple: botGrapple,
    };
  }

  function makeRemoteFigure(actor) {
    return {
      def: TYPES.grunt,
      id: actor.id,
      x: actor.x,
      y: actor.y,
      z: actor.z,
      vx: actor.vx,
      vz: actor.vz,
      state: actor.dead ? 'dead' : 'hunt',
      t: 0,
      phase: Math.random() * Math.PI * 2,
      facing: actor.yaw,
      fallDir: 1,
      hp: actor.hp,
      maxHp: MAX_HP,
      aimT: 0,
      windupT: -1,
      flash: 0,
    };
  }

  function nameFor(id) {
    if (id === myId()) return myName;
    const remote = remotes.get(id);
    if (remote?.name) return remote.name;
    const row = lobby?.state.board.get(id);
    return row?.name ?? 'DRAFTER';
  }

  /**
   * Advance every remote figure to where it was INTERPOLATION_MS ago, between
   * the last two packets. That lag is what makes a 20 Hz feed look smooth.
   */
  function syncRemotes(now, dt) {
    const at = now - INTERPOLATION_MS;
    for (const [id, remote] of remotes) {
      if (now - remote.at > REMOTE_STALE_MS) {
        remotes.delete(id);
        continue;
      }
      const a = remote.previous ?? remote.actor;
      const b = remote.actor;
      const span = remote.at - remote.previousAt;
      const k = span > 0 ? clamp((at - remote.previousAt) / span, 0, 1) : 1;
      const f = remote.figure;
      f.x = a.x + (b.x - a.x) * k;
      f.y = a.y + (b.y - a.y) * k;
      f.z = a.z + (b.z - a.z) * k;
      f.vx = b.vx;
      f.vz = b.vz;
      f.facing = b.yaw;
      f.hp = b.hp;
      f.phase += Math.hypot(b.vx, b.vz) * dt * 1.6;
      f.flash = Math.max(0, f.flash - dt * 6);
      const dead = b.dead;
      if (dead && f.state !== 'dead') {
        f.state = 'dead';
        f.t = 0;
      } else if (!dead && f.state === 'dead') {
        f.state = 'spawn';
        f.t = 0;
      } else {
        f.t += dt;
        if (f.state === 'spawn' && f.t > 0.8) f.state = 'hunt';
      }
    }
  }

  /** Every figure on the sheet that is not the local player. */
  function figures() {
    const list = [];
    for (const e of enemies) list.push(e);
    for (const bot of bots) list.push(bot.enemy);
    for (const remote of remotes.values()) list.push(remote.figure);
    return list;
  }

  function setNetStatus(status, message = '') {
    netStatus = status;
    netMessage = message;
  }

  function clearConnectTimer() {
    if (connectTimer === null) return;
    clearTimeout(connectTimer);
    connectTimer = null;
  }

  /** The relay never answered. Play the waves instead and say so. */
  function fallBackToSolo(reason) {
    clearConnectTimer();
    closeNet();
    online = false;
    setNetStatus('offline', reason);
    bannerT = BANNER_SECONDS;
    bannerTitle = 'RELAY OFFLINE';
    bannerSub = `${reason}, drafting solo`;
    enemies = [];
    startWave(1);
  }

  function closeNet() {
    clearConnectTimer();
    if (net) {
      const socket = net;
      net = null;
      socket.close();
    }
    lobby = null;
    bots = [];
    remotes = new Map();
  }

  function applyLobbyEvents(events) {
    for (const ev of events) {
      if (ev.kind === 'host-change') {
        bannerT = BANNER_SECONDS;
        bannerTitle = ev.becameHost ? 'YOU ARE HOST' : 'HOST MOVED';
        bannerSub = ev.becameHost ? 'you draft the bots now' : `host is ${nameFor(ev.to)}`;
        if (!ev.becameHost) bots = [];
      } else if (ev.kind === 'adopt-bots') {
        bots = restoreBots(ev.seeds, { difficulty: difficulty() });
        for (const bot of bots) {
          lobby?.addBotRow(bot.id, bot.name);
          remotes.delete(bot.id); // it is ours to simulate now, not somebody's packet
          broadcast(evJoin({ id: bot.id, name: bot.name, bot: true }));
        }
      } else if (ev.kind === 'round-end') {
        roundPhase = 'scoreboard';
        audio.waveClear();
      } else if (ev.kind === 'round-start') {
        roundPhase = 'running';
        bannerT = BANNER_SECONDS;
        bannerTitle = `ROUND ${String(ev.round).padStart(2, '0')}`;
        bannerSub = 'five minutes, bots fill to 4';
      }
    }
  }

  function startNet() {
    online = true;
    setNetStatus('connecting', '');
    remotes = new Map();
    bots = [];
    lobby = null;
    netAccumulator = 0;
    snapshotAccumulator = 0;
    reconcileAccumulator = 0;
    roundAccumulator = 0;
    shotEventCooldown = 0;
    roundPhase = 'running';
    try {
      net = connectRelay({ url: current.relay, room: current.room });
    } catch {
      fallBackToSolo('no socket');
      return;
    }
    connectTimer = setTimeout(() => {
      connectTimer = null;
      if (netStatus !== 'joined') fallBackToSolo('no answer in 4 s');
    }, CONNECT_TIMEOUT_MS);

    net.on('welcome', (msg) => {
      clearConnectTimer();
      setNetStatus('joined', msg.room ?? current.room);
      lobby = makeLobby({ selfId: msg.id, selfOrder: msg.order, selfName: myName });
      for (const peer of msg.peers ?? []) applyLobbyEvents(lobby.addPeer(peer));
      broadcast(evJoin({ id: msg.id, name: myName }));
    });

    net.on('join', (msg) => {
      if (!lobby) return;
      applyLobbyEvents(lobby.addPeer(msg));
      // Re-announce so the newcomer learns our name, and the bots' names too
      // when we are the one drafting them.
      broadcast(evJoin({ id: myId(), name: myName }));
      if (lobby.isHost()) {
        for (const bot of bots) broadcast(evJoin({ id: bot.id, name: bot.name, bot: true }));
      }
    });

    net.on('leave', (msg) => {
      if (!lobby) return;
      remotes.delete(msg.id);
      applyLobbyEvents(lobby.removePeer(msg.id));
    });

    net.on('state', (packet) => {
      const decoded = unpackState(packet.payload);
      if (!decoded) return;
      const now = performance.now();
      for (const actor of decoded.actors) {
        if (actor.id === myId()) continue;
        if (lobby?.isHost() && actor.bot) continue; // our own bots, echoed back
        let remote = remotes.get(actor.id);
        if (!remote) {
          remote = {
            id: actor.id,
            actor,
            previous: null,
            at: now,
            previousAt: now,
            name: nameFor(actor.id),
            figure: makeRemoteFigure(actor),
          };
          remotes.set(actor.id, remote);
          audio.draft();
          if (actor.bot) lobby?.addBotRow(actor.id, remote.name);
        } else {
          remote.previous = remote.actor;
          remote.previousAt = remote.at;
          remote.actor = actor;
          remote.at = now;
        }
      }
    });

    net.on('event', (packet) => {
      const ev = decodeEvent(packet.payload);
      if (!ev) return;
      onNetEvent(ev, packet.from);
    });

    net.on('close', ({ willRetry }) => {
      if (willRetry) {
        setNetStatus('connecting', 'reconnecting');
        return;
      }
      if (netStatus !== 'joined') {
        fallBackToSolo('relay refused us');
        return;
      }
      setNetStatus('offline', 'relay closed');
      if (state === 'running') endRun();
    });
  }

  function onNetEvent(ev, from) {
    if (!lobby) return;
    if (ev.t === EVENT.JOIN) {
      const name = sanitizeName(ev.name);
      applyLobbyEvents(lobby.addPeer({ id: ev.id, order: lobby.state.peers.get(ev.id)?.order ?? from, name, bot: Boolean(ev.bot) }));
      const remote = remotes.get(ev.id);
      if (remote) remote.name = name;
      return;
    }
    if (ev.t === EVENT.LEAVE) {
      remotes.delete(ev.id);
      lobby.removeBotRow(ev.id);
      return;
    }
    if (ev.t === 'seeds') {
      if (!lobby.isHost() && Array.isArray(ev.seeds)) lobby.noteBotSnapshot(ev.seeds);
      return;
    }
    if (ev.t === EVENT.SHOT) {
      // Cosmetic: a scratch where the shot ends, so a fight reads at a distance.
      const at = { x: ev.x + ev.dx * 20, y: ev.y + ev.dy * 20, z: ev.z + ev.dz * 20 };
      impacts.push({ at, start: performance.now(), duration: 140, kill: false });
      return;
    }
    if (ev.t === EVENT.HIT) {
      if (ev.target === myId()) {
        lastAttacker = ev.id;
        const shooter = remotes.get(ev.id)?.figure ?? player;
        hurt(ev.dmg, shooter);
        return;
      }
      // A hit on one of our bots: we own it, so we apply it and confirm.
      const bot = bots.find((b) => b.id === ev.target);
      if (!bot || bot.enemy.state === 'dead') return;
      const shooter = remotes.get(ev.id)?.figure ?? player;
      const dir = { x: bot.enemy.x - shooter.x, y: 0, z: bot.enemy.z - shooter.z };
      if (damageBot(bot, ev.dmg, dir)) {
        const kill = evKill({ id: ev.id, target: bot.id, weapon: 'rifle', headshot: Boolean(ev.head) });
        broadcast(kill);
        lobby.recordKill(kill.id, kill.target);
      }
      return;
    }
    if (ev.t === EVENT.KILL) {
      lobby.recordKill(ev.id, ev.target);
      if (ev.id === myId()) {
        kills++;
        score += 100;
        hitMarkerKill = true;
        hitMarker = 1;
        audio.kill();
      }
      return;
    }
    if (ev.t === EVENT.ROUND && !lobby.isHost()) {
      applyLobbyEvents(lobby.applyRound(ev));
    }
  }

  /** Back on the sheet somewhere far from everybody else. */
  function respawnPlayer() {
    const at = pickRespawnPoint(SPAWNS, combatants().filter((c) => c.id !== myId()));
    const yaw = Math.atan2(-at.x, -at.z);
    player = makePlayer({ x: at.x, y: at.y, z: at.z, yaw });
    weapons = { rifle: makeWeaponState('rifle'), shotgun: makeWeaponState('shotgun') };
    damageFlash = 0;
    respawnT = 0;
    audio.draft();
  }

  function playerDied() {
    const killer = lastAttacker;
    const kill = evKill({ id: killer || myId(), target: myId(), weapon: weaponId });
    broadcast(kill);
    lobby?.recordKill(kill.id, kill.target);
    lastAttacker = 0;
    respawnT = RESPAWN_SECONDS;
    bannerT = BANNER_SECONDS;
    bannerTitle = 'ERASED';
    bannerSub = killer ? `${nameFor(killer)} rubbed you out` : 'redrafting';
  }

  function updateNet(dt, now) {
    if (!net || !lobby) return;

    if (lobby.isHost()) {
      reconcileAccumulator += dt;
      if (reconcileAccumulator >= RECONCILE_INTERVAL) {
        reconcileAccumulator = 0;
        const change = reconcileBots(bots, lobby.humanCount(), {
          spawns: SPAWNS, waypoints: SPAWNS, combatants: combatants(), difficulty: difficulty(),
        });
        if (change?.kind === 'bot-added') {
          lobby.addBotRow(change.id, change.bot.name);
          broadcast(evJoin({ id: change.id, name: change.bot.name, bot: true }));
          audio.draft();
        } else if (change?.kind === 'bot-removed') {
          lobby.removeBotRow(change.id);
          broadcast(evLeave({ id: change.id, reason: 'stood down' }));
        }
      }

      const ctxBots = botCtx();
      for (const ev of updateBots(bots, ctxBots, dt)) {
        if (ev.kind === 'shoot' && projectiles.length < MAX_PROJECTILES) {
          projectiles.push({
            x: ev.from.x, y: ev.from.y, z: ev.from.z, dir: ev.dir, speed: ev.speed,
            damage: ev.damage, life: 3, from: 'enemy', owner: ev.id,
          });
        } else if (ev.kind === 'melee') {
          hurt(ev.damage, bots.find((b) => b.id === ev.id)?.enemy ?? player);
        } else if (ev.kind === 'respawn') {
          audio.draft();
        }
      }
      applyLobbyEvents(lobby.tick(dt));
      roundAccumulator += dt;
      if (roundAccumulator >= ROUND_BROADCAST_INTERVAL) {
        roundAccumulator = 0;
        broadcast(evRound({
          round: lobby.state.round,
          phase: lobby.state.phase,
          remaining: lobby.state.remaining,
          scores: lobby.scores(),
        }));
      }

      snapshotAccumulator += dt;
      if (snapshotAccumulator >= SNAPSHOT_INTERVAL) {
        snapshotAccumulator = 0;
        const seeds = botSeeds(bots);
        lobby.noteBotSnapshot(seeds);
        if (seeds.length > 0) broadcast({ t: 'seeds', seeds });
      }
    }

    shotEventCooldown = Math.max(0, shotEventCooldown - dt);

    netAccumulator += dt;
    if (netAccumulator >= NET_INTERVAL) {
      netAccumulator = 0;
      const actors = [playerToActor()];
      if (lobby.isHost()) for (const bot of bots) actors.push(botToActor(bot));
      net.sendState(packState(actors, netSeq++));
    }

    if (respawnT > 0) {
      respawnT -= dt;
      if (respawnT <= 0) respawnPlayer();
    }
    void now;
  }

  /** A bot's bullet can hit a remote human too, and only the host runs them. */
  function projectileHitsRemote(pr) {
    if (!lobby?.isHost()) return null;
    for (const remote of remotes.values()) {
      if (remote.actor.dead || remote.actor.bot) continue;
      const f = remote.figure;
      if (pr.y < f.y - 0.2 || pr.y > f.y + PLAYER_SHAPE.height + 0.2) continue;
      const dx = pr.x - f.x;
      const dz = pr.z - f.z;
      if (dx * dx + dz * dz <= 0.36) return remote;
    }
    return null;
  }

  // ----------------------------------------------------------------- update
  function update(dt, now) {
    runSeconds += dt;
    if (online) syncRemotes(now, dt);
    carryOnMovers(dt);
    const forward = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const strafe = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    if (grappleEdge) tryGrapple();
    if (!grappleHeld && player.grapple) releaseGrapple(player, false);
    updatePlayer(player, {
      forward,
      strafe,
      sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      jump: jumpEdge,
      slide: slideEdge,
      reel: grappleHeld,
    }, LEVEL, dt);
    jumpEdge = false;
    slideEdge = false;
    grappleEdge = false;

    // The reticle brackets when there is something in grapple range.
    const aimHit = player.grapple
      ? null
      : rayBoxes(eyePosition(player), forwardVector(player.yaw, player.pitch), BOXES, GRAPPLE.range);
    grappleReady = damp(grappleReady, aimHit ? 1 : 0, 12, dt);

    // Weapon timers.
    for (const st of Object.values(weapons)) {
      st.cooldown = Math.max(0, st.cooldown - dt);
      if (st.reloading > 0) {
        st.reloading -= dt;
        if (st.reloading <= 0) {
          st.reloading = 0;
          st.ammo = WEAPONS[st.id].magazine;
        }
      }
    }
    const { def } = currentWeapon();
    if ((def.auto && firing) || fireEdge) fire(now);
    fireEdge = false;
    kick = damp(kick, 0, 18, dt);
    muzzle = Math.max(0, muzzle - dt * 14);
    pitchKick = damp(pitchKick, 0, 10, dt);
    hitMarker = Math.max(0, hitMarker - dt * 4);
    if (hitMarker === 0) hitMarkerKill = false;
    damageFlash = Math.max(0, damageFlash - dt * 1.6);

    // Enemies.
    const diff = difficulty();
    for (const e of enemies) {
      const events = updateEnemy(e, player, LEVEL, diff, dt, Math.random);
      for (const ev of events) {
        if (ev.kind === 'shoot' && projectiles.length < MAX_PROJECTILES) {
          projectiles.push({ x: ev.from.x, y: ev.from.y, z: ev.from.z, dir: ev.dir, speed: ev.speed, damage: ev.damage, life: 3, from: 'enemy' });
        } else if (ev.kind === 'melee') {
          hurt(ev.damage, e);
        }
      }
    }
    enemies = enemies.filter((e) => !(e.state === 'dead' && e.t > 1.2));

    // Projectiles.
    const keep = [];
    for (const pr of projectiles) {
      const result = updateProjectile(pr, player, LEVEL, dt);
      if (result === null) {
        const remote = online && pr.from === 'enemy' ? projectileHitsRemote(pr) : null;
        if (remote) {
          broadcast(evHit({ id: pr.owner ?? myId(), target: remote.id, damage: pr.damage }));
          impacts.push({ at: { x: pr.x, y: pr.y, z: pr.z }, start: now, duration: 160, kill: false });
        } else {
          keep.push(pr);
        }
      } else if (result === 'player') {
        if (pr.owner) lastAttacker = pr.owner;
        hurt(pr.damage, pr);
      } else if (result === 'box') impacts.push({ at: { x: pr.x, y: pr.y, z: pr.z }, start: now, duration: 160, kill: false });
    }
    projectiles = keep;
    impacts = impacts.filter((im) => now - im.start < im.duration);

    if (online) updateNet(dt, now);
    else updateWaves(dt);
    if (bannerT > 0) bannerT -= dt;

    if (player.hp <= 0) {
      if (!online) endRun();
      else if (respawnT <= 0) playerDied();
    }
  }

  function hurt(amount, from) {
    if (state !== 'running') return;
    if (online && (player.hp <= 0 || respawnT > 0)) return;
    player.hp -= amount;
    audio.thud();
    damageFlash = Math.min(1.2, damageFlash + 0.5);
    // Direction on screen the hit came from, relative to where we look.
    const dx = from.x - player.x;
    const dz = from.z - player.z;
    damageAngle = Math.atan2(dx, dz) - player.yaw;
  }

  // ------------------------------------------------------------------ draw
  function camera() {
    const eye = eyePosition(player);
    const bob = reducedMotion || !player.grounded ? 0 : Math.sin(player.bobPhase * 2) * 0.035;
    return makeCamera({
      pos: { x: eye.x, y: eye.y + bob, z: eye.z },
      yaw: player.yaw,
      pitch: player.pitch + pitchKick,
      fov: (current.fov * Math.PI) / 180,
      width: cssW,
      height: cssH,
    });
  }

  function idleCamera() {
    // A slow orbit that keeps the tower and the near crane in frame, high
    // enough to look down on the site the way a plan view does.
    const a = idleTime * 0.1;
    const r = 40;
    const pos = { x: 2 + Math.sin(a) * r, y: 15, z: 2 + Math.cos(a) * r };
    return makeCamera({ pos, yaw: a + Math.PI, pitch: -0.3, fov: (current.fov * Math.PI) / 180, width: cssW, height: cssH });
  }

  function drawWorld(cam) {
    strokeSegments(ctx, cam, grid, PALETTE.grid, 1);
    strokeSegments(ctx, cam, fence, PALETTE.faint, 1);

    drawn.length = 0;
    for (const seg of site) drawn.push(seg);
    for (const mover of MOVERS) {
      for (const seg of moverSegments(mover)) drawn.push(seg);
    }

    // Hidden-line pass: anything entirely behind a collision box is drawn
    // the way a drawing draws a hidden edge, dashed and faint.
    const occluders = makeOccluders(BOXES, cam.pos);
    splitHidden(cam.pos, drawn, occluders, split);
    strokeSegmentsFaded(ctx, cam, split.hidden, PALETTE.faint, 1, 6, 60, [3, 5], 0.5);
    strokeSegmentsFaded(ctx, cam, split.visible, PALETTE.line, 1.5, 6, 60);
  }

  function drawScene(cam, now) {
    drawSheet(ctx, cssW, cssH);
    drawWorld(cam);
    const eye = { x: player.x, y: player.y + 1.6, z: player.z };
    const ordered = figures()
      .map((e) => ({ e, d: (e.x - cam.pos.x) ** 2 + (e.z - cam.pos.z) ** 2 }))
      .sort((a, b) => b.d - a.d);
    for (const { e } of ordered) {
      drawEnemy(ctx, cam, e);
      if (e.def.aimTime && e.aimT > 0 && e.state === 'hunt') drawAimLine(ctx, cam, e, eye, e.aimT / e.def.aimTime);
    }
    if (online) drawRemoteTags(cam);
    drawProjectiles(ctx, cam, projectiles);
    drawImpacts(ctx, cam, impacts, now);
  }

  /** A drafted name tag above every remote figure, and its rope if it has one. */
  function drawRemoteTags(cam) {
    ctx.save();
    ctx.fillStyle = PALETTE.faint;
    ctx.strokeStyle = PALETTE.faint;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const remote of remotes.values()) {
      const f = remote.figure;
      if (remote.actor.dead) continue;
      const p = project(cam, { x: f.x, y: f.y + 2.05, z: f.z });
      if (!p) continue;
      const size = clamp(13 * p.k * 0.06, 8, 13);
      ctx.font = `${size}px ${FONT_MONO}`;
      ctx.fillText(remote.name, p.x, p.y);
      ctx.beginPath();
      ctx.moveTo(p.x - size * 1.6, p.y + 2.5);
      ctx.lineTo(p.x + size * 1.6, p.y + 2.5);
      ctx.stroke();
      if (remote.actor.grappling && remote.actor.anchor) {
        const a = project(cam, { x: f.x, y: f.y + 1.3, z: f.z });
        const b = project(cam, remote.actor.anchor);
        if (a && b) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  /** One line of online status, used on the idle screen and the scoreboard. */
  function netLine() {
    if (current.mode !== 'online') return 'mode  solo';
    if (netStatus === 'connecting') return 'mode  online · connecting to the relay';
    if (netStatus === 'joined') {
      const players = lobby ? lobby.humanCount() : 1;
      return `mode  online · room ${current.room} · ${players} player${players === 1 ? '' : 's'} · bots fill to ${MIN_COMBATANTS}`;
    }
    if (netStatus === 'offline') return `mode  online · relay offline (${netMessage || 'unreachable'}), solo instead`;
    return `mode  online · relay ${current.relay}`;
  }

  function clockText(seconds) {
    const s = Math.max(0, Math.round(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** Tab, and the board between rounds. */
  function drawScoreboard(title) {
    const rows = lobby ? lobby.scores() : [];
    ctx.save();
    ctx.fillStyle = 'rgba(10, 44, 108, 0.72)';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.restore();
    const f = Math.min(w14(), 14);
    const top = Math.max(52, cssH * 0.5 - rows.length * f * 0.9 - 30);
    ctx.save();
    ctx.fillStyle = PALETTE.line;
    ctx.strokeStyle = PALETTE.faint;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = `700 ${f + 6}px ${FONT_MONO}`;
    ctx.fillText(title, cssW / 2, top - f * 1.6);
    const left = Math.max(24, cssW / 2 - 170);
    const right = Math.min(cssW - 24, cssW / 2 + 170);
    ctx.textAlign = 'left';
    ctx.font = `${f}px ${FONT_MONO}`;
    ctx.globalAlpha = 0.7;
    ctx.fillText('NAME', left, top);
    ctx.textAlign = 'right';
    ctx.fillText('K', right - 90, top);
    ctx.fillText('D', right - 50, top);
    ctx.fillText('SCORE', right, top);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(left, top + f * 0.8);
    ctx.lineTo(right, top + f * 0.8);
    ctx.stroke();
    rows.slice(0, 8).forEach((row, i) => {
      const y = top + f * 1.9 + i * f * 1.55;
      ctx.globalAlpha = row.id === myId() ? 1 : 0.82;
      ctx.textAlign = 'left';
      ctx.font = `${row.id === myId() ? '600 ' : ''}${f}px ${FONT_MONO}`;
      ctx.fillText(`${row.bot ? '·' : ' '} ${row.name}`, left, y);
      ctx.textAlign = 'right';
      ctx.fillText(String(row.kills), right - 90, y);
      ctx.fillText(String(row.deaths), right - 50, y);
      ctx.fillText(String(row.score), right, y);
    });
    ctx.globalAlpha = 0.7;
    ctx.textAlign = 'center';
    ctx.font = `${f - 1}px ${FONT_MONO}`;
    ctx.fillText(netLine(), cssW / 2, top + f * 1.9 + Math.min(8, rows.length) * f * 1.55 + f);
    ctx.restore();
  }

  function w14() {
    return Math.min(cssW, cssH) < 420 ? 11 : 14;
  }

  /** The fullscreen button: a square with a diagonal, top right inside the frame. */
  function fullscreenButton() {
    const size = Math.min(cssW, cssH) < 420 ? 12 : 14;
    const running = state === 'running' || state === 'paused';
    return { x: cssW - 20 - size, y: running ? 58 : 18, w: size, h: size };
  }

  function drawFullscreenButton() {
    const b = fullscreenButton();
    ctx.save();
    ctx.strokeStyle = PALETTE.faint;
    ctx.lineWidth = 1;
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h);
    ctx.beginPath();
    if (isFullscreen()) {
      ctx.moveTo(b.x + b.w - 2, b.y + 2);
      ctx.lineTo(b.x + 2, b.y + b.h - 2);
    } else {
      ctx.moveTo(b.x + 2, b.y + 2);
      ctx.lineTo(b.x + b.w - 2, b.y + b.h - 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawRunning(now) {
    const cam = camera();
    drawScene(cam, now);
    if (player.grapple) {
      const tension = clamp((player.grapple.distance ?? 0) / Math.max(1, player.grapple.length), 0, 1);
      drawAnchor(ctx, cam, player.grapple.anchor, player.grapple.t);
      drawRope(ctx, cam, player.grapple.anchor, cssW, cssH, tension);
    }
    const { def, st } = currentWeapon();
    drawViewmodel(ctx, cssW, cssH, weaponId, {
      kick,
      bobPhase: player.bobPhase,
      bobAmount: reducedMotion ? 0 : clamp(player.speedNow / 6, 0, 1),
      reload: st.reloading > 0 ? 1 - st.reloading / def.reload : 0,
      flash: muzzle,
    });
    const moveSpread = clamp(player.speedNow / 9, 0, 1) * def.moveSpread;
    drawCrosshair(ctx, cssW, cssH, (def.spread + moveSpread) * cam.focal * 0.5, hitMarker, hitMarkerKill);
    if (!player.grapple) drawGrappleReady(ctx, cssW, cssH, grappleReady);
    const remaining = online
      ? [...remotes.values()].filter((r) => !r.actor.dead).length + bots.filter((b) => b.enemy.state !== 'dead').length
      : spawnQueue.length + enemies.filter((e) => e.state !== 'dead').length;
    drawHud(ctx, cssW, cssH, {
      wave: online && lobby ? lobby.state.round : wave,
      remaining,
      score,
      best: bestFor().score,
      hp: player.hp,
      maxHp: MAX_HP,
      weaponName: def.name,
      weaponHint: def.hint,
      ammo: st.ammo,
      reloading: st.reloading > 0,
      slots: WEAPON_ORDER.map((id, i) => (id === weaponId ? `[${i + 1}]` : ` ${i + 1} `)).join(''),
    });
    drawDamage(ctx, cssW, cssH, damageFlash + (player.hp < 30 ? 0.25 : 0), damageAngle);
    if (online) {
      const f = w14() - 1;
      const players = lobby ? lobby.humanCount() : 1;
      ctx.save();
      ctx.fillStyle = PALETTE.line;
      ctx.globalAlpha = 0.7;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.font = `${f}px ${FONT_MONO}`;
      ctx.fillText(`room ${current.room} · ${players} player${players === 1 ? '' : 's'}`, 20, 18 + (f + 1) * 2 + 8);
      ctx.fillText(`bots fill to ${MIN_COMBATANTS}`, 20, 18 + (f + 1) * 3 + 12);
      if (lobby) {
        ctx.globalAlpha = 0.9;
        ctx.textAlign = 'center';
        ctx.font = `600 ${f + 3}px ${FONT_MONO}`;
        ctx.fillText(clockText(lobby.state.remaining), cssW / 2, 18);
      }
      if (respawnT > 0) {
        ctx.globalAlpha = 0.8;
        ctx.textAlign = 'center';
        ctx.font = `${f + 1}px ${FONT_MONO}`;
        ctx.fillText(`redrafting in ${Math.ceil(respawnT)}`, cssW / 2, cssH * 0.62);
      }
      ctx.restore();
    }
    if (bannerT > 0) drawBanner(ctx, cssW, cssH, bannerTitle, bannerSub, clamp((BANNER_SECONDS - bannerT) / 0.6, 0, 1) * clamp(bannerT / 0.4, 0, 1));
    if (online && roundPhase === 'scoreboard') drawScoreboard(`ROUND ${String(lobby?.state.round ?? 1).padStart(2, '0')} OVER`);
    else if (online && scoreboardHeld) drawScoreboard('SCOREBOARD');
    drawFrame(ctx, cssW, cssH);
    drawFullscreenButton();

    if (state === 'paused') {
      ctx.save();
      ctx.fillStyle = 'rgba(10, 44, 108, 0.6)';
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.restore();
      drawCenteredLines(ctx, cssW, cssH, ['PAUSED'], cssH / 2 - 12, 24, `700 22px ${FONT_MONO}`);
      drawCenteredLines(ctx, cssW, cssH, [lockPaused ? 'click to take the pointer back' : 'come back to resume'], cssH / 2 + 16, 20, `13px ${FONT_MONO}`);
    }
  }

  function drawIdle(now) {
    drawScene(idleCamera(), now);
    ctx.save();
    ctx.fillStyle = 'rgba(10, 44, 108, 0.35)';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.restore();
    const best = bestFor();
    drawBanner(ctx, cssW, cssH, 'BLUEPRINT', 'a wave shooter, drawn as one', 1);
    // The legend is the one thing that used to collide with the title on a
    // small canvas, so it is anchored to the bottom of the sheet, shrunk to
    // fit the width, and split into more lines when there is no room.
    // The legend carries two more lines than it did before the mode line, so
    // the small-canvas layout kicks in earlier to keep it off the title.
    const tight = cssW < 560 || cssH < 380;
    let lines;
    if (coarsePointer()) {
      lines = ['needs a mouse and keyboard'];
    } else if (tight) {
      lines = [
        'click to start',
        'WASD move · mouse look · shift sprint',
        'space jump ×2 · C slide or air dash',
        'Q or E grapple, hold to reel',
        'click fire · R reload · 1 2 weapons',
        'F fullscreen · M sound · Tab scores',
      ];
    } else {
      lines = [
        'click to start',
        '',
        'WASD move · mouse look · shift sprint · space jump (twice)',
        'C slide on the ground, dash in the air · Q or E grapple, hold to reel',
        'click fire · R reload · 1 2 or wheel weapons · esc pause',
        'F fullscreen · M sound · Tab scoreboard in online',
      ];
    }
    lines.push('', netLine());
    if (!tight) lines.push(`${current.difficulty} · ${muted ? 'sound off' : 'sound on'} · best ${best.score} (wave ${best.wave})`);
    drawLegend(ctx, cssW, cssH, lines, { bottom: cssH - (tight ? 16 : 26), maxSize: tight ? 11 : 13 });
    drawFrame(ctx, cssW, cssH);
    drawFullscreenButton();
  }

  function drawResults(now) {
    drawScene(camera(), now);
    ctx.save();
    ctx.fillStyle = 'rgba(10, 44, 108, 0.55)';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.restore();
    const summary = summarize({ wave, kills, score, shots, shotsHit, seconds: runSeconds });
    const best = bestFor();
    drawBanner(ctx, cssW, cssH, 'ERASED', `you made it to wave ${wave}`, 1);
    drawLegend(ctx, cssW, cssH, [
      `score ${summary.score} · best ${best.score}`,
      `${summary.kills} kills · ${Math.round(summary.accuracy * 100)}% accuracy · ${summary.timeSurvived}`,
      '',
      'click or press space to draft again',
    ], { bottom: cssH - 28 });
    drawFrame(ctx, cssW, cssH);
    drawFullscreenButton();
  }

  function drawOnce(now) {
    if (!ctx) return;
    if (state === 'idle') drawIdle(now);
    else if (state === 'running' || state === 'paused') drawRunning(now);
    else if (state === 'results') drawResults(now);
  }

  // ------------------------------------------------------------------ loop
  function frame(now) {
    const elapsed = lastFrameTime === null ? 0 : (now - lastFrameTime) / 1000;
    const dt = Math.min(MAX_DT, elapsed);
    lastFrameTime = now;
    if (state === 'running') update(dt, now);
    else if (state === 'idle') turnOrbit(dt, elapsed);
    drawOnce(now);
    if (state === 'running' || orbiting()) raf = requestAnimationFrame(frame);
    else raf = null;
  }

  // The title orbit redraws the whole sheet every frame, so on a page nobody
  // is touching it eases to a stop. A pointer, focus, or coming back into
  // view sets it turning again.
  function orbiting() {
    return state === 'idle' && !reducedMotion && (orbitLeft > 0 || orbitSpeed > 0);
  }

  // The rest is timed in real seconds: a machine too slow to keep up is the
  // one that needs it most, and dt is capped there.
  function turnOrbit(dt, elapsed) {
    orbitLeft = Math.max(0, orbitLeft - elapsed);
    orbitSpeed = clamp(orbitSpeed + (orbitLeft > 0 ? elapsed : -elapsed) / ORBIT_EASE_SECONDS, 0, 1);
    idleTime += dt * orbitSpeed;
  }

  function wakeOrbit() {
    if (state !== 'idle' || reducedMotion || hostPaused) return;
    orbitLeft = ORBIT_SECONDS;
    startRaf();
  }

  function startRaf() {
    if (raf !== null) return;
    lastFrameTime = null;
    raf = requestAnimationFrame(frame);
  }

  function stopRaf() {
    if (raf === null) return;
    cancelAnimationFrame(raf);
    raf = null;
  }

  // ------------------------------------------------------------ run control
  function startRun() {
    resetMovers();
    player = makePlayer(PLAYER_START);
    enemies = [];
    projectiles = [];
    impacts = [];
    weapons = { rifle: makeWeaponState('rifle'), shotgun: makeWeaponState('shotgun') };
    weaponId = 'rifle';
    score = 0;
    kills = 0;
    shots = 0;
    shotsHit = 0;
    runSeconds = 0;
    intermission = 0;
    kick = 0;
    pitchKick = 0;
    muzzle = 0;
    hitMarker = 0;
    damageFlash = 0;
    firing = false;
    fireEdge = false;
    jumpEdge = false;
    slideEdge = false;
    grappleEdge = false;
    grappleHeld = false;
    grappleReady = 0;
    keys.clear();
    respawnT = 0;
    lastAttacker = 0;
    scoreboardHeld = false;
    closeNet();
    online = false;
    setNetStatus('idle');
    state = 'running';
    if (current.mode === 'online') {
      startNet();
      bannerT = BANNER_SECONDS;
      bannerTitle = 'OPEN LOBBY';
      bannerSub = `room ${current.room} · bots fill to ${MIN_COMBATANTS}`;
    } else {
      startWave(1);
    }
    emitState();
    startRaf();
  }

  function endRun() {
    state = 'results';
    stopRaf();
    if (online && lobby) wave = lobby.state.round;
    closeNet();
    online = false;
    releaseLockIfHeld();
    const summary = summarize({ wave, kills, score, shots, shotsHit, seconds: runSeconds });
    const bestMap = loadBest();
    const previous = bestMap[current.difficulty] ?? { score: 0, wave: 0 };
    const best = { score: Math.max(previous.score, score), wave: Math.max(previous.wave, wave) };
    if (best.score !== previous.score || best.wave !== previous.wave) {
      bestMap[current.difficulty] = best;
      saveBest(bestMap);
    }
    emitState();
    element.dispatchEvent(new CustomEvent('game-result', {
      detail: { name: 'blueprint', mode: current.difficulty, stats: summary, best: best.score },
      bubbles: true,
      composed: true,
    }));
    drawOnce(performance.now());
  }

  function enterPaused() {
    if (state !== 'running') return;
    state = 'paused';
    firing = false;
    grappleHeld = false;
    keys.clear();
    stopRaf();
    emitState();
    drawOnce(performance.now());
  }

  function leavePaused() {
    if (state !== 'paused') return;
    if (hostPaused || lockPaused) return;
    state = 'running';
    emitState();
    startRaf();
  }

  // ----------------------------------------------------------------- input
  function coarsePointer() {
    try {
      return window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    } catch {
      return false;
    }
  }

  function requestLock() {
    // Both calls return a promise in modern browsers and may reject (no
    // unadjustedMovement support, or a document that cannot lock at all, as
    // inside some embedded views). Every path swallows its rejection so the
    // run simply continues without mouse look rather than logging noise.
    const plain = () => {
      try {
        canvas.requestPointerLock()?.catch?.(() => {});
      } catch {
        // Pointer lock unsupported here.
      }
    };
    try {
      const result = canvas.requestPointerLock({ unadjustedMovement: true });
      if (result?.catch) result.catch(plain);
    } catch {
      plain();
    }
  }

  function releaseLockIfHeld() {
    try {
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    } catch {
      // Nothing to release.
    }
  }

  // ------------------------------------------------------------ fullscreen
  function isFullscreen() {
    try {
      return (document.fullscreenElement ?? document.webkitFullscreenElement ?? null) === element;
    } catch {
      return false;
    }
  }

  function toggleFullscreen() {
    try {
      if (isFullscreen()) {
        const left = document.exitFullscreen?.();
        left?.catch?.(() => {});
      } else {
        const entered = element.requestFullscreen?.() ?? element.webkitRequestFullscreen?.();
        entered?.catch?.(() => {});
      }
    } catch {
      // Fullscreen refused, for example inside a sandboxed frame.
    }
  }

  function onFullscreenChange() {
    // The ResizeObserver catches the new box, but lay out anyway so the very
    // next frame is already the right size, then take the pointer back.
    layout();
    if (state === 'running' && !locked) requestLock();
  }

  function hitsFullscreenButton(e) {
    if (locked) return false;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const b = fullscreenButton();
    const pad = 4;
    return x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
  }

  function onPointerDown(e) {
    try {
      element.focus({ preventScroll: true });
    } catch {
      element.focus();
    }
    audio.resume(); // the one gesture a browser lets us start sound from
    if (e.pointerType === 'touch' || coarsePointer()) return;
    if (hitsFullscreenButton(e)) {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (state === 'idle' || state === 'results') {
      lockPaused = false;
      startRun();
      requestLock();
      return;
    }
    if (state === 'paused') {
      if (lockPaused) requestLock();
      return;
    }
    if (state !== 'running' || e.button !== 0) return;
    e.preventDefault();
    firing = true;
    fireEdge = true;
  }

  function onPointerUp(e) {
    if (e.button === 0) firing = false;
  }

  function onDocumentPointerMove(e) {
    if (state !== 'running') return;
    // Locked: every mouse delta is ours. Not locked (lock refused, or an
    // embedded view that cannot lock): fall back to the deltas the pointer
    // makes while it is over the canvas, so the game is still playable.
    if (!locked && e.target !== canvas) return;
    if (!locked && e.pointerType === 'touch') return;
    lookBy(player, e.movementX * LOOK_RATE * current.sensitivity, -e.movementY * LOOK_RATE * current.sensitivity);
  }

  function onPointerLockChange() {
    locked = document.pointerLockElement === canvas;
    canvas.style.cursor = locked ? 'none' : 'crosshair';
    if (!locked && (state === 'running' || state === 'paused')) {
      lockPaused = true;
      enterPaused();
    } else if (locked) {
      lockPaused = false;
      leavePaused();
    }
  }

  function onKeyDown(e) {
    // F and M work in every state, including the idle screen.
    if (e.code === 'KeyF') {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (e.code === 'KeyM') {
      e.preventDefault();
      muted = audio.toggleMute();
      persistOptions();
      if (state !== 'running') drawOnce(performance.now());
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      scoreboardHeld = true;
      return;
    }
    if (state === 'results' && (e.code === 'Space' || e.key === ' ')) {
      e.preventDefault();
      startRun();
      requestLock();
      return;
    }
    if (state !== 'running') return;
    const fresh = !keys.has(e.code);
    if (fresh && e.code === 'Space') jumpEdge = true;
    if (fresh && (e.code === 'KeyC' || e.code === 'ControlLeft' || e.code === 'ControlRight')) slideEdge = true;
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      if (fresh) grappleEdge = true;
      grappleHeld = true;
    }
    keys.add(e.code);
    if (e.code === 'KeyR') startReload();
    else if (e.code === 'Digit1') switchWeapon('rifle');
    else if (e.code === 'Digit2') switchWeapon('shotgun');
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyC', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(e.code)) e.preventDefault();
  }

  function onKeyUp(e) {
    if (e.code === 'Tab') scoreboardHeld = false;
    keys.delete(e.code);
    if ((e.code === 'KeyQ' || e.code === 'KeyE') && !keys.has('KeyQ') && !keys.has('KeyE')) grappleHeld = false;
  }

  function onWheel(e) {
    if (state !== 'running') return;
    e.preventDefault();
    const i = WEAPON_ORDER.indexOf(weaponId);
    const next = (i + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length;
    switchWeapon(WEAPON_ORDER[next]);
  }

  function onBlur() {
    keys.clear();
    firing = false;
    grappleHeld = false;
    scoreboardHeld = false;
  }

  function onContextMenu(e) {
    if (state === 'running') e.preventDefault();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);
  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('keyup', onKeyUp);
  element.addEventListener('pointerenter', wakeOrbit);
  element.addEventListener('focus', wakeOrbit);
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('pointermove', onDocumentPointerMove);
  document.addEventListener('fullscreenchange', onFullscreenChange);

  layout();
  emitState();
  wakeOrbit();

  // -------------------------------------------------------------- contract
  function pause() {
    hostPaused = true;
    if (state === 'idle') stopRaf();
    enterPaused();
  }

  function resume() {
    hostPaused = false;
    wakeOrbit();
    leavePaused();
  }

  function restart() {
    hostPaused = false;
    lockPaused = false;
    startRun();
  }

  function setParams(next) {
    current = { ...next };
    if (current.name === element.getAttribute('name')) current.name = myName;
    const attrNick = element.getAttribute('nick');
    if (attrNick) current.name = attrNick;
    myName = resolveName(current.name);
    current.name = myName;
    persistOptions();
    if (state !== 'running') drawOnce(performance.now());
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopRaf();
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContextMenu);
    element.removeEventListener('keydown', onKeyDown);
    element.removeEventListener('keyup', onKeyUp);
    element.removeEventListener('pointerenter', wakeOrbit);
    element.removeEventListener('focus', wakeOrbit);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    document.removeEventListener('pointermove', onDocumentPointerMove);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange);
    resizeObserver.disconnect();
    closeNet();
    online = false;
    audio.close();
    releaseLockIfHeld();
    if (isFullscreen()) {
      try {
        document.exitFullscreen?.()?.catch?.(() => {});
      } catch {
        // Nothing to leave.
      }
    }
    canvas.remove();
  }

  return { pause, resume, setParams, restart, dispose };
}
