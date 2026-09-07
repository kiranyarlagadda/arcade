// The blueprint renderer. One rule: blue sheet, white lines. There is no
// fill anywhere in the world; solidity comes from edges and hatching. Every
// function takes the 2D context and draws in CSS pixels.

import { projectSegment, project, forwardVector } from './math.js';
import { figureShape, SPAWN_SECONDS, DEATH_SECONDS, enemyEye } from './enemies.js';

export const PALETTE = {
  sheet: '#0f3d8f',
  sheetEdge: '#0a2c6c',
  line: '#f5f8ff',
  faint: 'rgba(245,248,255,0.42)',
  grid: 'rgba(245,248,255,0.13)',
  wash: 'rgba(245,248,255,0.08)',
};

export const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

export function drawSheet(ctx, w, h) {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.8);
  g.addColorStop(0, PALETTE.sheet);
  g.addColorStop(1, PALETTE.sheetEdge);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Batch of world segments in one stroke style. */
export function strokeSegments(ctx, cam, segments, color, width, dash) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  for (const [a, b] of segments) {
    const s = projectSegment(cam, a, b);
    if (!s) continue;
    ctx.moveTo(s.ax, s.ay);
    ctx.lineTo(s.bx, s.by);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * World segments with a depth cue: lines further from the eye are drawn
 * fainter, in a few alpha bands so it stays a handful of strokes. A wireframe
 * with no occlusion needs this or every edge in the district reads as equally
 * near.
 */
export function strokeSegmentsFaded(ctx, cam, segments, color, width, nearDist, farDist) {
  const bands = 5;
  const buckets = Array.from({ length: bands }, () => []);
  for (const [a, b] of segments) {
    const s = projectSegment(cam, a, b);
    if (!s) continue;
    const mx = (a.x + b.x) / 2 - cam.pos.x;
    const mz = (a.z + b.z) / 2 - cam.pos.z;
    const d = Math.hypot(mx, mz);
    const t = Math.min(1, Math.max(0, (d - nearDist) / (farDist - nearDist)));
    buckets[Math.min(bands - 1, Math.floor(t * bands))].push(s);
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  buckets.forEach((bucket, i) => {
    if (bucket.length === 0) return;
    const k = 1 - i / bands;
    ctx.globalAlpha = 0.25 + 0.75 * k;
    ctx.lineWidth = width * (0.6 + 0.4 * k);
    ctx.beginPath();
    for (const s of bucket) {
      ctx.moveTo(s.ax, s.ay);
      ctx.lineTo(s.bx, s.by);
    }
    ctx.stroke();
  });
  ctx.restore();
}

/**
 * Draw one enemy as a billboard facing the camera. Spawning figures are
 * drafted in line by line; dead ones tip over and dash out.
 */
export function drawEnemy(ctx, cam, e) {
  const tx = cam.pos.x - e.x;
  const tz = cam.pos.z - e.z;
  const dist = Math.hypot(tx, tz) || 1;
  const rx = tz / dist;
  const rz = -tx / dist;

  let rot = 0;
  let alpha = 1;
  let reveal = 1;
  let dash = null;
  if (e.state === 'spawn') {
    reveal = Math.min(1, e.t / SPAWN_SECONDS);
  } else if (e.state === 'dead') {
    const k = Math.min(1, e.t / DEATH_SECONDS);
    rot = e.fallDir * (Math.PI / 2) * (1 - (1 - k) * (1 - k));
    alpha = 1 - k * 0.85;
    dash = [4, 4];
  }
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const toWorld = (u, v) => {
    const lu = u * cosR - v * sinR;
    const lv = u * sinR + v * cosR;
    return { x: e.x + rx * lu, y: e.y + lv, z: e.z + rz * lu };
  };

  const shape = figureShape(e);
  const total = shape.lines.length + shape.circles.length;
  const shown = reveal * total;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = PALETTE.line;
  ctx.lineWidth = e.flash > 0 ? 3.2 : 1.8;
  ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  let i = 0;
  for (const [u0, v0, u1, v1] of shape.lines) {
    if (i >= shown) break;
    const frac = Math.min(1, shown - i);
    i++;
    const a = toWorld(u0, v0);
    const b = toWorld(u0 + (u1 - u0) * frac, v0 + (v1 - v0) * frac);
    const s = projectSegment(cam, a, b);
    if (!s) continue;
    ctx.moveTo(s.ax, s.ay);
    ctx.lineTo(s.bx, s.by);
  }
  ctx.stroke();
  for (const c of shape.circles) {
    if (i >= shown) break;
    const frac = Math.min(1, shown - i);
    i++;
    const p = project(cam, toWorld(c.u, c.v));
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.5, c.r * p.k), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    ctx.stroke();
  }
  // Hit flash: a quick hatch across the torso.
  if (e.flash > 0 && e.state !== 'dead') {
    const p = project(cam, toWorld(0, 1.1 * e.def.scale));
    if (p) {
      const r = 0.45 * e.def.scale * p.k;
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = -r; k <= r; k += Math.max(3, r / 4)) {
        ctx.moveTo(p.x + k - r * 0.5, p.y - r);
        ctx.lineTo(p.x + k + r * 0.5, p.y + r);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Sniper telegraph: a dashed line from the rifle to where it is aimed. */
export function drawAimLine(ctx, cam, e, target, progress) {
  const from = enemyEye(e);
  ctx.save();
  ctx.strokeStyle = PALETTE.line;
  ctx.globalAlpha = 0.25 + progress * 0.6;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  const s = projectSegment(cam, from, target);
  if (s) {
    ctx.beginPath();
    ctx.moveTo(s.ax, s.ay);
    ctx.lineTo(s.bx, s.by);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawProjectiles(ctx, cam, projectiles) {
  const segments = [];
  for (const pr of projectiles) {
    const tail = { x: pr.x - pr.dir.x * 0.9, y: pr.y - pr.dir.y * 0.9, z: pr.z - pr.dir.z * 0.9 };
    segments.push([tail, { x: pr.x, y: pr.y, z: pr.z }]);
  }
  strokeSegments(ctx, cam, segments, PALETTE.line, 1.5);
}

/** Impact marks: a small starburst that grows and fades where a shot landed. */
export function drawImpacts(ctx, cam, impacts, now) {
  ctx.save();
  ctx.strokeStyle = PALETTE.line;
  ctx.lineWidth = 1.2;
  for (const im of impacts) {
    const k = Math.min(1, (now - im.start) / im.duration);
    const p = project(cam, im.at);
    if (!p) continue;
    const r = (im.kill ? 0.5 : 0.22) * p.k * (0.4 + k);
    ctx.globalAlpha = 1 - k;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + (im.kill ? 0.3 : 0);
      ctx.moveTo(p.x + Math.cos(a) * r * 0.45, p.y + Math.sin(a) * r * 0.45);
      ctx.lineTo(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * The weapon in hand, drawn in screen space as an outline in the bottom
 * right. `kick` is 0..1 recoil, `bob` is the walk cycle phase, `reload` is
 * 0..1 through a reload (the gun dips out of frame).
 */
export function drawViewmodel(ctx, w, h, weaponId, { kick, bobPhase, bobAmount, reload, flash }) {
  const scale = Math.min(w, h) / 360;
  const bx = Math.sin(bobPhase) * 6 * bobAmount * scale;
  const by = Math.abs(Math.cos(bobPhase)) * 5 * bobAmount * scale;
  const dip = reload > 0 ? Math.sin(reload * Math.PI) * 70 * scale : 0;
  const ox = w * 0.62 + bx + kick * 10 * scale;
  const oy = h + by + dip - 0 + kick * 16 * scale;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  ctx.rotate(-0.06 + kick * 0.08);
  ctx.strokeStyle = PALETTE.line;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (weaponId === 'shotgun') {
    // Stock, receiver, twin barrels, pump.
    poly(ctx, [[120, -20], [40, -60], [30, -78], [-10, -110], [-40, -150], [-44, -142], [-10, -100], [20, -70]]);
    poly(ctx, [[-40, -150], [-140, -215], [-136, -224], [-36, -158]]);
    poly(ctx, [[-70, -172], [-105, -195], [-101, -203], [-66, -180]]);
    poly(ctx, [[50, -70], [60, -50], [90, -34]]);
  } else {
    // Stock, grip, magazine, receiver, barrel with a foresight.
    poly(ctx, [[130, -10], [60, -60], [46, -84], [10, -108], [-40, -150], [-44, -142], [-4, -102], [30, -76], [40, -58]]);
    poly(ctx, [[-44, -142], [-150, -206], [-146, -216], [-40, -152]]);
    poly(ctx, [[-150, -206], [-160, -204], [-158, -220], [-146, -216]]);
    poly(ctx, [[-10, -104], [-2, -84], [22, -70], [34, -92]]); // magazine
    poly(ctx, [[54, -70], [68, -48], [96, -34]]); // grip
    poly(ctx, [[-100, -190], [-104, -200]]); // foresight
  }
  ctx.stroke();

  if (flash > 0) {
    const mx = weaponId === 'shotgun' ? -138 : -160;
    const my = weaponId === 'shotgun' ? -220 : -212;
    ctx.globalAlpha = flash;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = -2.2 + (i / 6) * 1.6;
      const r = 26 + (i % 2) * 14;
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + Math.cos(a) * r, my + Math.sin(a) * r);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function poly(ctx, points) {
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
}

/** Crosshair with a gap that opens with spread, plus a hit marker. */
export function drawCrosshair(ctx, w, h, spreadPx, hitMarker, kill) {
  const cx = w / 2;
  const cy = h / 2;
  const gap = 4 + spreadPx;
  ctx.save();
  ctx.strokeStyle = PALETTE.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - gap - 7, cy);
  ctx.lineTo(cx - gap, cy);
  ctx.moveTo(cx + gap, cy);
  ctx.lineTo(cx + gap + 7, cy);
  ctx.moveTo(cx, cy - gap - 7);
  ctx.lineTo(cx, cy - gap);
  ctx.moveTo(cx, cy + gap);
  ctx.lineTo(cx, cy + gap + 7);
  ctx.stroke();
  ctx.fillStyle = PALETTE.line;
  ctx.fillRect(cx - 1, cy - 1, 2, 2);
  if (hitMarker > 0) {
    ctx.globalAlpha = hitMarker;
    ctx.lineWidth = kill ? 2.5 : 1.5;
    const r0 = 6;
    const r1 = kill ? 16 : 12;
    ctx.beginPath();
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      ctx.moveTo(cx + sx * r0, cy + sy * r0);
      ctx.lineTo(cx + sx * r1, cy + sy * r1);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** The drafting sheet border with tick marks, and the title block. */
export function drawFrame(ctx, w, h) {
  const m = 8;
  ctx.save();
  ctx.strokeStyle = PALETTE.faint;
  ctx.lineWidth = 1;
  ctx.strokeRect(m + 0.5, m + 0.5, w - m * 2 - 1, h - m * 2 - 1);
  ctx.beginPath();
  for (let x = m + 40; x < w - m; x += 40) {
    ctx.moveTo(x + 0.5, m);
    ctx.lineTo(x + 0.5, m + 5);
    ctx.moveTo(x + 0.5, h - m);
    ctx.lineTo(x + 0.5, h - m - 5);
  }
  for (let y = m + 40; y < h - m; y += 40) {
    ctx.moveTo(m, y + 0.5);
    ctx.lineTo(m + 5, y + 0.5);
    ctx.moveTo(w - m, y + 0.5);
    ctx.lineTo(w - m - 5, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * The HUD, laid out like a drawing's annotations: wave and count top left,
 * score top right, health bottom left, the title block with the weapon
 * bottom right.
 */
export function drawHud(ctx, w, h, hud) {
  const small = Math.min(w, h) < 420;
  const f = small ? 11 : 13;
  ctx.save();
  ctx.fillStyle = PALETTE.line;
  ctx.strokeStyle = PALETTE.line;
  ctx.textBaseline = 'top';
  ctx.font = `600 ${f}px ${FONT_MONO}`;

  // Top left: wave and remaining.
  ctx.fillText(`WAVE ${String(hud.wave).padStart(2, '0')}`, 20, 18);
  ctx.globalAlpha = 0.7;
  ctx.font = `${f}px ${FONT_MONO}`;
  ctx.fillText(hud.remaining === 0 ? 'sheet clear' : `${hud.remaining} left`, 20, 18 + f + 4);
  ctx.globalAlpha = 1;

  // Top right: score.
  ctx.textAlign = 'right';
  ctx.font = `600 ${f}px ${FONT_MONO}`;
  ctx.fillText(`SCORE ${hud.score}`, w - 20, 18);
  ctx.globalAlpha = 0.7;
  ctx.font = `${f}px ${FONT_MONO}`;
  ctx.fillText(hud.best > 0 ? `best ${hud.best}` : '', w - 20, 18 + f + 4);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';

  // Bottom left: health as a hatched bar.
  const barW = small ? 110 : 160;
  const barH = 10;
  const bx = 20;
  const by = h - 20 - barH;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx + 0.5, by + 0.5, barW, barH);
  const fillW = Math.max(0, Math.round(barW * hud.hp / hud.maxHp));
  ctx.save();
  ctx.beginPath();
  ctx.rect(bx, by, fillW, barH);
  ctx.clip();
  ctx.beginPath();
  for (let x = bx - barH; x < bx + barW; x += 5) {
    ctx.moveTo(x, by + barH);
    ctx.lineTo(x + barH, by);
  }
  ctx.stroke();
  ctx.restore();
  ctx.textBaseline = 'bottom';
  ctx.font = `600 ${f}px ${FONT_MONO}`;
  ctx.fillText(`HP ${Math.max(0, Math.ceil(hud.hp))}`, bx, by - 5);

  // Bottom right: title block.
  const tbW = small ? 150 : 200;
  const tbH = small ? 44 : 56;
  const tx = w - 20 - tbW;
  const ty = h - 20 - tbH;
  ctx.strokeRect(tx + 0.5, ty + 0.5, tbW, tbH);
  ctx.beginPath();
  ctx.moveTo(tx, ty + tbH / 2 + 0.5);
  ctx.lineTo(tx + tbW, ty + tbH / 2 + 0.5);
  ctx.moveTo(tx + tbW * 0.55 + 0.5, ty);
  ctx.lineTo(tx + tbW * 0.55 + 0.5, ty + tbH);
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${f}px ${FONT_MONO}`;
  ctx.fillText(hud.weaponName, tx + 8, ty + tbH / 4);
  ctx.font = `${f - 2}px ${FONT_MONO}`;
  ctx.globalAlpha = 0.7;
  ctx.fillText(hud.reloading ? 'reloading' : hud.weaponHint, tx + 8, ty + (tbH * 3) / 4);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.font = `600 ${f + 3}px ${FONT_MONO}`;
  ctx.fillText(hud.ammo === Infinity ? '∞' : String(hud.ammo), tx + tbW * 0.775, ty + tbH / 4);
  ctx.font = `${f - 2}px ${FONT_MONO}`;
  ctx.globalAlpha = 0.7;
  ctx.fillText(hud.slots, tx + tbW * 0.775, ty + (tbH * 3) / 4);
  ctx.restore();
}

/** Damage: hatching creeps in from the edge the hit came from. */
export function drawDamage(ctx, w, h, amount, angle) {
  if (amount <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(0.9, amount);
  ctx.strokeStyle = PALETTE.line;
  ctx.lineWidth = 1;
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.42;
  // An arc of ticks on the side the hit came from; angle 0 is straight ahead.
  ctx.beginPath();
  for (let i = -5; i <= 5; i++) {
    const a = angle - Math.PI / 2 + i * 0.09;
    ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.lineTo(cx + Math.cos(a) * (r + 14), cy + Math.sin(a) * (r + 14));
  }
  ctx.stroke();
  // Edge hatch all round, denser as health falls.
  ctx.globalAlpha = Math.min(0.5, amount * 0.5);
  ctx.beginPath();
  for (let x = -h; x < w; x += 14) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 24, 24);
    ctx.moveTo(x, h);
    ctx.lineTo(x + 24, h - 24);
  }
  ctx.stroke();
  ctx.restore();
}

/** Big centred text with a ruled underline, revealed left to right. */
export function drawBanner(ctx, w, h, title, sub, reveal) {
  const big = Math.min(w, h) < 420 ? 34 : 48;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PALETTE.line;
  ctx.strokeStyle = PALETTE.line;
  ctx.globalAlpha = Math.min(1, reveal * 1.5);
  ctx.font = `700 ${big}px ${FONT_MONO}`;
  ctx.fillText(title, w / 2, h * 0.36);
  const lineW = Math.min(w * 0.6, 420) * Math.min(1, reveal);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(w / 2 - lineW / 2, h * 0.36 + big * 0.7);
  ctx.lineTo(w / 2 + lineW / 2, h * 0.36 + big * 0.7);
  ctx.stroke();
  if (sub) {
    ctx.font = `${big * 0.32}px ${FONT_MONO}`;
    ctx.globalAlpha = Math.min(0.85, reveal);
    ctx.fillText(sub, w / 2, h * 0.36 + big * 1.15);
  }
  ctx.restore();
}

export function drawCenteredLines(ctx, w, h, lines, startY, lineHeight, font) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PALETTE.line;
  ctx.font = font;
  lines.forEach((line, i) => ctx.fillText(line, w / 2, startY + i * lineHeight));
  ctx.restore();
}

export { forwardVector };
