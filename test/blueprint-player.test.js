import { describe, expect, it } from 'vitest';
import {
  makePlayer, updatePlayer, eyePosition, lookBy, findSupport, rotateAbout,
  EYE_HEIGHT, PLAYER_SHAPE, SLIDE, DASH,
} from '../src/games/blueprint/player.js';

const FLAT = { boxes: [], half: 50 };
const DT = 1 / 60;

function idle(overrides = {}) {
  return { forward: 0, strafe: 0, sprint: false, jump: false, ...overrides };
}

/** Run the player for `seconds` with one held input. */
function run(p, input, seconds, level = FLAT) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) updatePlayer(p, input, level, DT);
  return p;
}

describe('updatePlayer', () => {
  it('moves forward along yaw', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    run(p, idle({ forward: 1 }), 0.5);
    expect(p.z).toBeGreaterThan(1);
    expect(Math.abs(p.x)).toBeLessThan(0.01);
  });

  it('jumps twice and not a third time, and refreshes on landing', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    updatePlayer(p, idle({ jump: true }), FLAT, DT);
    expect(p.jumpsLeft).toBe(1);
    updatePlayer(p, idle({ jump: true }), FLAT, DT);
    expect(p.jumpsLeft).toBe(0);
    updatePlayer(p, idle({ jump: true }), FLAT, DT);
    expect(p.jumpsLeft).toBe(0);
    run(p, idle(), 3);
    expect(p.grounded).toBe(true);
    expect(p.jumpsLeft).toBe(2);
  });

  it('ignores unknown input fields so old callers keep working', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    expect(() => updatePlayer(p, { forward: 1, strafe: 0, sprint: true, jump: false }, FLAT, DT)).not.toThrow();
    expect(Number.isFinite(p.x)).toBe(true);
  });
});

describe('slide', () => {
  it('bursts forward and crouches when sprinting on the ground', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    run(p, idle({ forward: 1, sprint: true }), 1);
    const before = p.speedNow;
    updatePlayer(p, idle({ forward: 1, sprint: true, slide: true }), FLAT, DT);
    expect(p.slideT).toBeGreaterThan(0);
    expect(p.speedNow).toBeGreaterThan(before);
    run(p, idle({ forward: 1, sprint: true }), 0.2);
    expect(p.crouch).toBeGreaterThan(0.1);
    expect(eyePosition(p).y).toBeLessThan(p.y + EYE_HEIGHT);
  });

  it('ends after its window and cannot be chained straight away', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    run(p, idle({ forward: 1, sprint: true }), 1);
    updatePlayer(p, idle({ forward: 1, sprint: true, slide: true }), FLAT, DT);
    run(p, idle({ forward: 1, sprint: true }), SLIDE.seconds + 0.05);
    expect(p.slideT).toBe(0);
    expect(p.slideCooldown).toBeGreaterThan(0);
    updatePlayer(p, idle({ forward: 1, sprint: true, slide: true }), FLAT, DT);
    expect(p.slideT).toBe(0);
  });

  it('does not start from a standstill', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    updatePlayer(p, idle({ slide: true }), FLAT, DT);
    expect(p.slideT).toBe(0);
  });
});

describe('air dash', () => {
  it('fires once per jump and is refunded on landing', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    updatePlayer(p, idle({ jump: true }), FLAT, DT);
    updatePlayer(p, idle({ forward: 1, slide: true }), FLAT, DT);
    expect(p.dashUsed).toBe(true);
    expect(p.speedNow).toBeGreaterThan(DASH.speed * 0.9);

    const speedAfterDash = p.speedNow;
    updatePlayer(p, idle({ forward: 1, slide: true }), FLAT, DT);
    expect(p.speedNow).toBeLessThanOrEqual(speedAfterDash + 0.001);

    run(p, idle(), 3);
    expect(p.grounded).toBe(true);
    expect(p.dashUsed).toBe(false);
  });

  it('dashes along the look direction when no key is held', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: Math.PI / 2 });
    updatePlayer(p, idle({ jump: true }), FLAT, DT);
    updatePlayer(p, idle({ slide: true }), FLAT, DT);
    expect(p.vx).toBeGreaterThan(DASH.speed * 0.9);
    expect(Math.abs(p.vz)).toBeLessThan(0.001);
  });
});

describe('lookBy', () => {
  it('clamps pitch to just short of straight up and down', () => {
    const p = makePlayer({ x: 0, y: 0, z: 0, yaw: 0 });
    lookBy(p, 0.5, 10);
    expect(p.pitch).toBeLessThan(Math.PI / 2);
    lookBy(p, 0, -20);
    expect(p.pitch).toBeGreaterThan(-Math.PI / 2);
    expect(p.yaw).toBeCloseTo(0.5, 10);
  });
});

describe('findSupport', () => {
  const box = { x: -1, y: 0, z: -1, w: 2, h: 3, d: 2 };

  it('finds the box a body is standing on', () => {
    expect(findSupport(0, 0, 3, PLAYER_SHAPE.radius, [box])).toBe(box);
  });

  it('ignores a box the body is not resting on', () => {
    expect(findSupport(0, 0, 1, PLAYER_SHAPE.radius, [box])).toBeNull();
    expect(findSupport(9, 9, 3, PLAYER_SHAPE.radius, [box])).toBeNull();
  });

  it('counts a body standing just over the edge, within its radius', () => {
    expect(findSupport(1.2, 0, 3, PLAYER_SHAPE.radius, [box])).toBe(box);
    expect(findSupport(1.8, 0, 3, PLAYER_SHAPE.radius, [box])).toBeNull();
  });
});

describe('rotateAbout', () => {
  it('turns a point a quarter turn about a centre', () => {
    const r = rotateAbout(1, 0, 0, 0, Math.PI / 2);
    expect(r.x).toBeCloseTo(0, 10);
    expect(r.z).toBeCloseTo(-1, 10);
  });

  it('keeps the distance to the centre', () => {
    const r = rotateAbout(4, 7, 1, 2, 0.9);
    expect(Math.hypot(r.x - 1, r.z - 2)).toBeCloseTo(Math.hypot(3, 5), 10);
  });

  it('does nothing for a zero angle', () => {
    const r = rotateAbout(3, -2, 1, 1, 0);
    expect(r.x).toBeCloseTo(3, 10);
    expect(r.z).toBeCloseTo(-2, 10);
  });
});
