// Blueprint: a first-person wave shooter drawn as a construction blueprint.
// White lines on a blue sheet, nothing filled. The world is boxes, the
// enemies are stick figures drafted onto the page, and the whole thing is a
// software wireframe projection on one Canvas 2D context.
//
// This file is the glue: canvas, input, the run state machine, and the frame
// loop. Maths lives in math.js, the body plan in enemies.js, drawing in
// render.js, and the level in level.js.

import { makeCamera, forwardVector, rayBoxes, rayCylinder, raySphere, clamp, damp } from './math.js';
import {
  LEVEL, BOXES, PLAYER_START, SPAWNS, MOVERS, gridSegments, wallSegments, siteSegments, moverSegments,
  updateMovers, resetMovers, moverOf,
} from './level.js';
import {
  makePlayer, updatePlayer, lookBy, eyePosition, MAX_HP, PLAYER_SHAPE, GRAPPLE,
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

export const meta = {
  title: 'Blueprint',
  blurb: 'A first-person wave shooter drawn as a blueprint: white lines on a blue sheet, waves of drafted figures.',
  tags: ['shooter', 'canvas', '3d'],
  params: {
    difficulty: { type: 'select', label: 'Difficulty', default: 'normal', options: ['easy', 'normal', 'hard'] },
    sensitivity: { type: 'number', label: 'Sensitivity', default: 1, min: 0.2, max: 3, step: 0.05 },
    fov: { type: 'number', label: 'Field of view', default: 90, min: 70, max: 110, step: 5 },
  },
};

const LOOK_RATE = 0.0022; // radians per pixel of mouse travel at sensitivity 1
const MAX_DT = 1 / 30;
const BANNER_SECONDS = 2.2;
const MAX_PROJECTILES = 200;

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
    difficulty: initial('difficulty'),
    sensitivity: initial('sensitivity'),
    fov: initial('fov'),
  };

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
    const eye = eyePosition(player);
    const moveSpread = clamp(player.speedNow / 9, 0, 1) * def.moveSpread + (player.grounded ? 0 : 0.02);
    let anyHit = false;
    for (let i = 0; i < def.pellets; i++) {
      const aim = spreadShot(player.yaw, player.pitch, def.spread + moveSpread, Math.random);
      const dir = forwardVector(aim.yaw, aim.pitch);
      const wall = rayBoxes(eye, dir, BOXES, def.range);
      let maxT = wall ? wall.t : def.range;
      let hitEnemy = null;
      let hitHead = false;
      for (const e of enemies) {
        if (e.state === 'dead') continue;
        const head = enemyHead(e);
        const th = raySphere(eye, dir, head.center, head.radius, maxT);
        if (th !== null) {
          maxT = th;
          hitEnemy = e;
          hitHead = true;
          continue;
        }
        const shape = enemyShape(e);
        const tb = rayCylinder(eye, dir, e, shape.radius, shape.height, maxT);
        if (tb !== null) {
          maxT = tb;
          hitEnemy = e;
          hitHead = false;
        }
      }
      const at = { x: eye.x + dir.x * maxT, y: eye.y + dir.y * maxT, z: eye.z + dir.z * maxT };
      if (hitEnemy) {
        anyHit = true;
        const dmg = def.damage * (hitHead ? def.headshot : 1);
        const killed = damageEnemy(hitEnemy, dmg, dir);
        impacts.push({ at, start: now, duration: killed ? 420 : 220, kill: killed });
        if (killed) {
          kills++;
          score += hitEnemy.def.score + (hitHead ? 50 : 0);
          hitMarkerKill = true;
        }
      } else if (wall || maxT < def.range) {
        impacts.push({ at, start: now, duration: 200, kill: false });
      }
    }
    if (anyHit) {
      shotsHit++;
      hitMarker = 1;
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

  // ----------------------------------------------------------------- update
  function update(dt, now) {
    runSeconds += dt;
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
      if (result === null) keep.push(pr);
      else if (result === 'player') hurt(pr.damage, pr);
      else if (result === 'box') impacts.push({ at: { x: pr.x, y: pr.y, z: pr.z }, start: now, duration: 160, kill: false });
    }
    projectiles = keep;
    impacts = impacts.filter((im) => now - im.start < im.duration);

    updateWaves(dt);
    if (bannerT > 0) bannerT -= dt;

    if (player.hp <= 0) endRun();
  }

  function hurt(amount, from) {
    if (state !== 'running') return;
    player.hp -= amount;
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
    const ordered = enemies
      .map((e) => ({ e, d: (e.x - cam.pos.x) ** 2 + (e.z - cam.pos.z) ** 2 }))
      .sort((a, b) => b.d - a.d);
    for (const { e } of ordered) {
      drawEnemy(ctx, cam, e);
      if (e.def.aimTime && e.aimT > 0 && e.state === 'hunt') drawAimLine(ctx, cam, e, eye, e.aimT / e.def.aimTime);
    }
    drawProjectiles(ctx, cam, projectiles);
    drawImpacts(ctx, cam, impacts, now);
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
    const remaining = spawnQueue.length + enemies.filter((e) => e.state !== 'dead').length;
    drawHud(ctx, cssW, cssH, {
      wave,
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
    if (bannerT > 0) drawBanner(ctx, cssW, cssH, bannerTitle, bannerSub, clamp((BANNER_SECONDS - bannerT) / 0.6, 0, 1) * clamp(bannerT / 0.4, 0, 1));
    drawFrame(ctx, cssW, cssH);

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
    const tight = cssW < 480 || cssH < 320;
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
      ];
    } else {
      lines = [
        'click to start',
        '',
        'WASD move · mouse look · shift sprint · space jump (twice)',
        'C slide on the ground, dash in the air · Q or E grapple, hold to reel',
        'click fire · R reload · 1 2 or wheel weapons · esc pause',
      ];
    }
    if (!tight) lines.push('', `${current.difficulty} · best ${best.score} (wave ${best.wave})`);
    drawLegend(ctx, cssW, cssH, lines, { bottom: cssH - (tight ? 20 : 30), maxSize: tight ? 11 : 13 });
    drawFrame(ctx, cssW, cssH);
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
  }

  function drawOnce(now) {
    if (!ctx) return;
    if (state === 'idle') drawIdle(now);
    else if (state === 'running' || state === 'paused') drawRunning(now);
    else if (state === 'results') drawResults(now);
  }

  // ------------------------------------------------------------------ loop
  function frame(now) {
    const dt = Math.min(MAX_DT, lastFrameTime === null ? 0 : (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    if (state === 'running') update(dt, now);
    else if (state === 'idle') idleTime += dt;
    drawOnce(now);
    if (state === 'running' || (state === 'idle' && !reducedMotion)) raf = requestAnimationFrame(frame);
    else raf = null;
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
    state = 'running';
    startWave(1);
    emitState();
    startRaf();
  }

  function endRun() {
    state = 'results';
    stopRaf();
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

  function onPointerDown(e) {
    try {
      element.focus({ preventScroll: true });
    } catch {
      element.focus();
    }
    if (e.pointerType === 'touch' || coarsePointer()) return;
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
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('pointermove', onDocumentPointerMove);

  layout();
  emitState();
  if (!reducedMotion) startRaf(); // the idle orbit

  // -------------------------------------------------------------- contract
  function pause() {
    hostPaused = true;
    if (state === 'idle') stopRaf();
    enterPaused();
  }

  function resume() {
    hostPaused = false;
    if (state === 'idle' && !reducedMotion) startRaf();
    leavePaused();
  }

  function restart() {
    hostPaused = false;
    lockPaused = false;
    startRun();
  }

  function setParams(next) {
    current = { ...next };
    saveOptions(current);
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
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    document.removeEventListener('pointermove', onDocumentPointerMove);
    reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange);
    resizeObserver.disconnect();
    releaseLockIfHeld();
    canvas.remove();
  }

  return { pause, resume, setParams, restart, dispose };
}
