// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  makeCamera, project, projectSegment, rayBox, rayCylinder, raySphere, moveBody,
} from '../src/games/blueprint/math.js';

function camAt(pos, yaw = 0, pitch = 0) {
  return makeCamera({ pos, yaw, pitch, fov: Math.PI / 2, width: 800, height: 600 });
}

describe('project', () => {
  it('lands a point straight ahead on the screen centre', () => {
    const cam = camAt({ x: 0, y: 0, z: 0 });
    const p = project(cam, { x: 0, y: 0, z: 10 });
    expect(p).not.toBeNull();
    expect(p.x).toBeCloseTo(400, 6);
    expect(p.y).toBeCloseTo(300, 6);
  });

  it('returns null for a point behind the near plane', () => {
    const cam = camAt({ x: 0, y: 0, z: 0 });
    expect(project(cam, { x: 0, y: 0, z: -5 })).toBeNull();
  });
});

describe('projectSegment', () => {
  it('clips a segment that crosses the near plane to its visible part', () => {
    const cam = camAt({ x: 0, y: 0, z: 0 });
    const seg = projectSegment(cam, { x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 5 });
    expect(seg).not.toBeNull();
    expect(Number.isFinite(seg.ax)).toBe(true);
    expect(Number.isFinite(seg.ay)).toBe(true);
    expect(Number.isFinite(seg.bx)).toBe(true);
    expect(Number.isFinite(seg.by)).toBe(true);
  });

  it('returns null for a segment fully behind the camera', () => {
    const cam = camAt({ x: 0, y: 0, z: 0 });
    const seg = projectSegment(cam, { x: -1, y: 0, z: -5 }, { x: 1, y: 0, z: -3 });
    expect(seg).toBeNull();
  });
});

describe('rayBox', () => {
  const box = { x: -1, y: -1, z: 5, w: 2, h: 2, d: 2 };

  it('hits a box straight ahead', () => {
    const t = rayBox({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, box);
    expect(t).toBeCloseTo(5, 6);
  });

  it('misses a box off to the side', () => {
    const t = rayBox({ x: 10, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, box);
    expect(t).toBeNull();
  });

  it('reports zero for a ray starting inside the box', () => {
    const t = rayBox({ x: 0, y: 0, z: 6 }, { x: 0, y: 0, z: 1 }, box);
    expect(t).toBe(0);
  });
});

describe('rayCylinder', () => {
  it('hits the curved surface of a standing cylinder', () => {
    const t = rayCylinder({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 5 }, 0.5, 2);
    expect(t).not.toBeNull();
    expect(t).toBeCloseTo(4.5, 6);
  });

  it('misses when the ray passes over the top', () => {
    const t = rayCylinder({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 5 }, 0.5, 2);
    expect(t).toBeNull();
  });

  it('misses a cylinder off to the side', () => {
    const t = rayCylinder({ x: 20, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 5 }, 0.5, 2);
    expect(t).toBeNull();
  });
});

describe('raySphere', () => {
  it('hits a sphere straight ahead', () => {
    const t = raySphere({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 10 }, 1);
    expect(t).toBeCloseTo(9, 6);
  });

  it('misses a sphere off to the side', () => {
    const t = raySphere({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 20, y: 0, z: 10 }, 1);
    expect(t).toBeNull();
  });

  it('reports the exit distance for a ray starting at the sphere centre', () => {
    // The origin sits inside the sphere, at its centre, so the nearest
    // positive intersection is the exit point one radius further along.
    const t = raySphere({ x: 0, y: 0, z: 10 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 10 }, 1);
    expect(t).toBeCloseTo(1, 6);
  });
});

describe('moveBody', () => {
  const shape = { radius: 0.4, height: 1.75 };

  it('stops at a box in its path', () => {
    // Small steps, like a real frame budget, so the body approaches the box
    // gradually instead of tunnelling through it in one jump.
    const level = { boxes: [{ x: 2, y: 0, z: -1, w: 2, h: 2, d: 2 }], half: 30 };
    let body = { x: 0, y: 0, z: 0, vx: 5, vy: 0, vz: 0 };
    let blocked = false;
    for (let i = 0; i < 300 && !blocked; i++) {
      const out = moveBody(body, shape, level, 1 / 60);
      body = { x: out.x, y: out.y, z: out.z, vx: 5, vy: 0, vz: 0 };
      blocked = out.blockedX;
    }
    expect(blocked).toBe(true);
    expect(body.x).toBeCloseTo(2 - shape.radius, 6);
  });

  // BUG: once moveBody pushes a cylinder flush against a box on one axis
  // (x = box.x - radius exactly), a floating-point rounding error makes
  // dx*dx come out marginally below radius*radius on the very next call, so
  // cylinderOverlapsBox reports overlap on the OTHER axis too even though
  // the cylinder is only tangent to the box, not inside it. That shoves the
  // body backward on the axis it should be free to slide along, instead of
  // letting it pass. Reproduced directly: moveBody({ x: 1.6, z: 0, vx: 5,
  // vz: 1 }, shape, level-with-box-at-x2, dt) returns blockedZ: true and
  // z: -1.4 (shoved behind the box) instead of sliding forward along z.
  // Not fixable here: math.js is out of scope for this pass.
  it('slides along a box when moving diagonally past it', () => {
    const level = { boxes: [{ x: 2, y: 0, z: -1, w: 2, h: 2, d: 2 }], half: 30 };
    let body = { x: 0, y: 0, z: 0, vx: 5, vy: 0, vz: 1 };
    let blockedX = false;
    for (let i = 0; i < 300; i++) {
      const out = moveBody(body, shape, level, 1 / 60);
      body = { x: out.x, y: out.y, z: out.z, vx: 5, vy: 0, vz: 1 };
      if (out.blockedX) blockedX = true;
    }
    // The box stops x, but z is resolved on its own axis and keeps
    // advancing well past the box's 2 m span rather than getting stuck.
    expect(blockedX).toBe(true);
    expect(body.z).toBeGreaterThan(3);
  });

  it('lands on top of a box underneath it', () => {
    const level = { boxes: [{ x: -2, y: 0, z: -2, w: 4, h: 1, d: 4 }], half: 30 };
    const body = { x: 0, y: 3, z: 0, vx: 0, vy: -20, vz: 0 };
    const out = moveBody(body, shape, level, 1);
    expect(out.grounded).toBe(true);
    expect(out.y).toBeCloseTo(1, 6);
    expect(out.vy).toBe(0);
  });

  it('is clamped by the arena wall', () => {
    const level = { boxes: [], half: 10 };
    const body = { x: 9.9, y: 0, z: 0, vx: 5, vy: 0, vz: 0 };
    const out = moveBody(body, shape, level, 1);
    expect(out.blockedX).toBe(true);
    expect(out.x).toBeCloseTo(level.half - shape.radius, 6);
  });
});
