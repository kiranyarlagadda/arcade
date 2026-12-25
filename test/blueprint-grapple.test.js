// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  makePlayer, updatePlayer, grappleCast, attachGrapple, releaseGrapple, ropeStep, grappleOrigin,
  GRAPPLE, EYE_HEIGHT,
} from '../src/games/blueprint/player.js';

const DT = 1 / 60;
const EYE = { x: 0, y: 1.6, z: 0 };
const AHEAD = { x: 0, y: 0, z: 1 };

/** A wall 10 m in front of the eye. */
const WALL = { x: -5, y: 0, z: 10, w: 10, h: 8, d: 1 };

function speed({ vx, vy, vz }) {
  return Math.hypot(vx, vy, vz);
}

describe('grappleCast', () => {
  it('bites the nearest box along the aim', () => {
    const near = { x: -1, y: 0, z: 4, w: 2, h: 4, d: 1 };
    const hit = grappleCast(EYE, AHEAD, [WALL, near]);
    expect(hit).not.toBeNull();
    expect(hit.box).toBe(near);
    expect(hit.distance).toBeCloseTo(4, 6);
    expect(hit.point.z).toBeCloseTo(4, 6);
  });

  it('misses when nothing is in the way', () => {
    expect(grappleCast(EYE, AHEAD, [])).toBeNull();
    expect(grappleCast(EYE, { x: 1, y: 0, z: 0 }, [WALL])).toBeNull();
  });

  it('stops at the 40 m range', () => {
    const far = { x: -5, y: 0, z: 60, w: 10, h: 8, d: 1 };
    expect(grappleCast(EYE, AHEAD, [far])).toBeNull();
    expect(grappleCast(EYE, AHEAD, [far], 100)).not.toBeNull();
    expect(GRAPPLE.range).toBe(40);
  });

  it('attaches to anything solid, cranes and floors alike', () => {
    const jib = { x: -1, y: 20, z: 8, w: 20, h: 0.7, d: 1.4 };
    const dir = { x: 0, y: Math.sin(1.1), z: Math.cos(1.1) };
    const hit = grappleCast(EYE, dir, [jib]);
    expect(hit).not.toBeNull();
    expect(hit.box).toBe(jib);
  });
});

describe('ropeStep', () => {
  const anchor = { x: 0, y: 20, z: 0 };

  it('does nothing while the rope is slack', () => {
    const body = { x: 0, y: 0, z: 0, vx: 3, vy: 0, vz: 0 };
    const out = ropeStep(body, anchor, 30, { dt: DT });
    expect(out.vx).toBeCloseTo(3, 10);
    expect(out.vy).toBeCloseTo(0, 10);
    expect(out.x).toBeCloseTo(0, 10);
  });

  it('removes the outward velocity at full stretch and keeps the tangent', () => {
    // Hanging straight below the anchor, swinging sideways and falling.
    const body = { x: 0, y: 0, z: 0, vx: 6, vy: -6, vz: 0 };
    const out = ropeStep(body, anchor, 20, { dt: DT });
    expect(out.vy).toBeCloseTo(0, 6); // the fall is what the rope takes
    expect(out.vx).toBeCloseTo(6, 6); // the swing is what it keeps
  });

  it('does not add energy to a swing', () => {
    const body = { x: 8, y: 2, z: 0, vx: 2, vy: -9, vz: 1 };
    const out = ropeStep(body, anchor, 19.5, { dt: DT });
    expect(speed(out)).toBeLessThanOrEqual(speed(body) + 1e-9);
  });

  it('shortens the rope and pulls while reeling', () => {
    const body = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    const out = ropeStep(body, anchor, 20, { reeling: true, dt: DT });
    expect(out.length).toBeCloseTo(20 - GRAPPLE.reelSpeed * DT, 10);
    expect(out.vy).toBeGreaterThan(0);
  });

  it('never reels shorter than the minimum length', () => {
    let body = { x: 0, y: 19, z: 0, vx: 0, vy: 0, vz: 0 };
    let length = 1;
    for (let i = 0; i < 200; i++) {
      const out = ropeStep(body, anchor, length, { reeling: true, dt: DT });
      body = { x: out.x, y: out.y, z: out.z, vx: out.vx, vy: out.vy, vz: out.vz };
      length = out.length;
    }
    expect(length).toBeGreaterThanOrEqual(GRAPPLE.minLength - 1e-9);
  });

  it('pulls a hanging body back onto the sphere', () => {
    const body = { x: 0, y: -5, z: 0, vx: 0, vy: 0, vz: 0 };
    const out = ropeStep(body, anchor, 20, { dt: DT });
    expect(out.y).toBeGreaterThan(-5);
    expect(out.distance).toBeCloseTo(25, 6);
  });

  it('survives a body sitting exactly on the anchor', () => {
    const out = ropeStep({ x: 0, y: 20, z: 0, vx: 0, vy: 0, vz: 0 }, anchor, 5, { dt: DT });
    expect(Number.isFinite(out.x) && Number.isFinite(out.vy)).toBe(true);
  });
});

describe('attach and release', () => {
  it('records the anchor and the rope length, and refunds the dash', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    p.dashUsed = true;
    const hit = grappleCast(grappleOrigin(p), AHEAD, [WALL]);
    attachGrapple(p, hit);
    expect(p.grapple.anchor.z).toBeCloseTo(10, 6);
    expect(p.grapple.length).toBeCloseTo(hit.distance, 6);
    expect(p.dashUsed).toBe(false);
  });

  it('keeps momentum on release and adds lift only when launching', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    attachGrapple(p, { point: { x: 0, y: 20, z: 0 }, box: WALL, distance: 20 });
    p.vx = 9;
    p.vy = 1;
    releaseGrapple(p, false);
    expect(p.grapple).toBeNull();
    expect(p.vx).toBe(9);
    expect(p.vy).toBe(1);

    attachGrapple(p, { point: { x: 0, y: 20, z: 0 }, box: WALL, distance: 20 });
    releaseGrapple(p, true);
    expect(p.vy).toBeGreaterThanOrEqual(GRAPPLE.launch);
  });

  it('is a no-op when nothing is attached', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    expect(() => releaseGrapple(p, true)).not.toThrow();
    expect(p.grapple).toBeNull();
  });

  it('leaves the rope where it bit, not where the player is', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    const origin = grappleOrigin(p);
    expect(origin.y).toBeCloseTo(EYE_HEIGHT - 0.25, 10);
  });
});

describe('grappling in play', () => {
  const level = { boxes: [], half: 100 };

  it('swings a hanging player toward the low point of the arc', () => {
    const p = makePlayer({ x: 10, y: 4, z: 0, yaw: 0 });
    p.grounded = false;
    attachGrapple(p, { point: { x: 0, y: 20, z: 0 }, box: WALL, distance: Math.hypot(10, 16) });
    for (let i = 0; i < 60; i++) {
      updatePlayer(p, { forward: 0, strafe: 0, sprint: false, jump: false }, level, DT);
    }
    expect(p.x).toBeLessThan(10);
    expect(p.grapple).not.toBeNull();
  });

  it('reels the player in toward the anchor while the key is held', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    p.grounded = false;
    p.y = 6;
    attachGrapple(p, { point: { x: 0, y: 30, z: 0 }, box: WALL, distance: 24 });
    const before = p.y;
    for (let i = 0; i < 30; i++) {
      updatePlayer(p, { forward: 0, strafe: 0, sprint: false, jump: false, reel: true }, level, DT);
    }
    expect(p.y).toBeGreaterThan(before);
  });

  it('launches when jump is pressed on the rope', () => {
    const p = makePlayer({ x: 0, y: 5, z: 0, yaw: 0 });
    p.grounded = false;
    attachGrapple(p, { point: { x: 0, y: 25, z: 0 }, box: WALL, distance: 20 });
    updatePlayer(p, { forward: 0, strafe: 0, sprint: false, jump: true, reel: true }, level, DT);
    expect(p.grapple).toBeNull();
    expect(p.vy).toBeGreaterThan(0);
  });

  it('drops the rope when the player lands', () => {
    const p = makePlayer({ x: 0, y: 2, z: 0, yaw: 0 });
    p.grounded = false;
    // A low anchor: the rope stays slack all the way down, so the player
    // lands and the rope is dropped.
    attachGrapple(p, { point: { x: 0, y: 4, z: 0 }, box: WALL, distance: 10 });
    for (let i = 0; i < 90; i++) {
      updatePlayer(p, { forward: 0, strafe: 0, sprint: false, jump: false }, level, DT);
    }
    expect(p.grounded).toBe(true);
    expect(p.grapple).toBeNull();
  });
});
