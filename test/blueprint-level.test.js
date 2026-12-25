// @vitest-environment node
import { describe, expect, it, beforeEach } from 'vitest';
import {
  HALF, BOXES, LEVEL, SPAWNS, PLAYER_START, MOVERS,
  gridSegments, wallSegments, siteSegments, moverSegments, updateMovers, resetMovers, moverOf,
} from '../src/games/blueprint/level.js';
import { cylinderOverlapsBox } from '../src/games/blueprint/math.js';
import { PLAYER_SHAPE } from '../src/games/blueprint/player.js';

function allSegments() {
  return [
    ...siteSegments(),
    ...gridSegments(),
    ...wallSegments(),
    ...MOVERS.flatMap((m) => moverSegments(m)),
  ];
}

beforeEach(() => resetMovers());

describe('the site', () => {
  it('stays inside the arena and inside the segment budget', () => {
    const segments = allSegments();
    expect(segments.length).toBeLessThan(1200);
    for (const [a, b] of segments) {
      for (const p of [a, b]) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
        expect(Math.abs(p.x)).toBeLessThanOrEqual(HALF + 1);
        expect(Math.abs(p.z)).toBeLessThanOrEqual(HALF + 1);
      }
    }
  });

  it('gives every collision box a positive size inside the arena', () => {
    expect(BOXES.length).toBeGreaterThan(20);
    for (const b of BOXES) {
      expect(b.w).toBeGreaterThan(0);
      expect(b.h).toBeGreaterThan(0);
      expect(b.d).toBeGreaterThan(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x).toBeGreaterThanOrEqual(-HALF - 1);
      expect(b.x + b.w).toBeLessThanOrEqual(HALF + 1);
    }
  });

  it('shares the mover boxes with the level, so collision sees them turn', () => {
    for (const mover of MOVERS) {
      for (const box of mover.boxes) expect(LEVEL.boxes).toContain(box);
    }
  });

  it('starts the player in the open and not inside anything', () => {
    const inside = BOXES.some((b) =>
      cylinderOverlapsBox(PLAYER_START.x, PLAYER_START.z, PLAYER_START.y, PLAYER_SHAPE.radius, PLAYER_SHAPE.height, b));
    expect(inside).toBe(false);
  });

  it('keeps every spawn point clear of the player start by more than 12 m', () => {
    expect(SPAWNS.length).toBeGreaterThanOrEqual(8);
    for (const s of SPAWNS) {
      expect(Math.hypot(s.x - PLAYER_START.x, s.z - PLAYER_START.z)).toBeGreaterThan(12);
    }
  });

  it('draws a fence on the boundary rather than a wall', () => {
    const fence = wallSegments();
    expect(fence.length).toBeGreaterThan(40);
    for (const [a, b] of fence) {
      expect(Math.max(Math.abs(a.x), Math.abs(a.z))).toBeCloseTo(HALF - 0.4, 5);
      expect(Math.max(Math.abs(b.x), Math.abs(b.z))).toBeCloseTo(HALF - 0.4, 5);
    }
  });
});

describe('the slewing crane', () => {
  it('turns its jib and moves its collision boxes with it', () => {
    const mover = MOVERS[0];
    const tip = mover.boxes[0];
    const before = { x: tip.x, z: tip.z };
    updateMovers(1);
    expect(mover.angle).toBeCloseTo(mover.speed, 10);
    expect(mover.delta).toBeCloseTo(mover.speed, 10);
    expect(Math.hypot(tip.x - before.x, tip.z - before.z)).toBeGreaterThan(0);
  });

  it('keeps every jib box on the circle it sweeps', () => {
    const mover = MOVERS[0];
    for (let i = 0; i < 40; i++) updateMovers(0.5);
    for (const b of mover.boxes) {
      const cx = b.x + b.w / 2;
      const cz = b.z + b.d / 2;
      const r = Math.hypot(cx - mover.cx, cz - mover.cz);
      expect(r).toBeLessThanOrEqual(mover.jib + 1);
      expect(b.y).toBeCloseTo(mover.y, 6);
    }
  });

  it('keeps the jib inside the site at every angle it can slew to', () => {
    const mover = MOVERS[0];
    const limit = HALF - PLAYER_SHAPE.radius;
    for (let i = 0; i < 400; i++) {
      updateMovers(0.3);
      for (const b of mover.boxes) {
        expect(Math.max(Math.abs(b.x), Math.abs(b.x + b.w))).toBeLessThan(limit);
        expect(Math.max(Math.abs(b.z), Math.abs(b.z + b.d))).toBeLessThan(limit);
      }
    }
  });

  it('reports which mover a box belongs to', () => {
    expect(moverOf(MOVERS[0].boxes[0])).toBe(MOVERS[0]);
    expect(moverOf(BOXES[0])).toBeNull();
  });

  it('resets to its starting angle for a fresh run', () => {
    updateMovers(5);
    resetMovers();
    expect(MOVERS[0].angle).toBe(0);
    expect(MOVERS[0].delta).toBe(0);
  });

  it('redraws its jib from the current angle', () => {
    const a = moverSegments(MOVERS[0]);
    updateMovers(10);
    const b = moverSegments(MOVERS[0]);
    expect(a.length).toBe(b.length);
    expect(a[0][1].x).not.toBeCloseTo(b[0][1].x, 4);
  });
});
