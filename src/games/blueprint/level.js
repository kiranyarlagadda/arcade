// The site: a half-built tower, two tower cranes, scaffolding, a foundation
// pit and the usual clutter of a construction plot, all drawn as a blueprint.
//
// Two geometries live here and they are deliberately not the same one:
//
//   COLLISION  `BOXES`, axis-aligned boxes only. Coarse, cheap, and the only
//              thing the player, the enemies and the grapple can touch.
//   DRAWN      `siteSegments()` plus `moverSegments()`, plain line pairs with
//              no collision at all: lattice bracing, rebar, railings, hatch.
//
// Splitting them lets the drawing be as detailed as the segment budget allows
// (about 1,200 lines a frame) while collision stays a few dozen boxes.
//
// One crane slews, so its jib is a moving platform: its collision boxes are
// rewritten in place every frame by `updateMovers`, and `LEVEL.boxes` holds
// the same objects, so everything that reads the level sees them move.

import { vec, boxEdges } from './math.js';

/** @typedef {import('./math.js').Box} Box */

export const HALF = 32; // the site runs from -HALF to HALF on x and z
export const GRID_STEP = 4;
export const FENCE_HEIGHT = 2.2;

function box(x, z, w, d, h, y = 0) {
  return { x, y, z, w, h, d };
}

// --------------------------------------------------------------- collision

/** The half-built tower: four slabs on six columns, x 2..16, z -4..8. */
const TOWER = { x0: 2, x1: 16, z0: -4, z1: 8, floors: [3.4, 6.8, 10.2, 13.6], slab: 0.35 };

const towerSlabs = TOWER.floors.map((y) =>
  box(TOWER.x0, TOWER.z0, TOWER.x1 - TOWER.x0, TOWER.z1 - TOWER.z0, TOWER.slab, y));

const COLUMN_XS = [TOWER.x0 + 0.4, (TOWER.x0 + TOWER.x1) / 2, TOWER.x1 - 0.4];
const COLUMN_ZS = [TOWER.z0 + 0.4, TOWER.z1 - 0.4];
const towerColumns = [];
for (const cx of COLUMN_XS) {
  for (const cz of COLUMN_ZS) towerColumns.push(box(cx - 0.22, cz - 0.22, 0.44, 0.44, 14.4));
}

/** Switchback stairs on the east face: eight landings, 1.7 m of rise each. */
const stairs = [];
for (let i = 0; i < 8; i++) {
  const y = 1.7 * (i + 1);
  const z = i % 2 === 0 ? -1.6 : 1.6;
  stairs.push(box(17, z, 3, 3, 0.3, y - 0.3));
}

/** The lift cage, parked at the second floor on the north face. */
const liftCage = box(6.2, 8.2, 2.2, 2.2, 0.25, 6.8);

/** Scaffolding hugging the west face: platforms every 3 m, jumpable. */
const scaffold = [3, 6, 9, 12].map((y) => box(-0.4, TOWER.z0, 2.2, TOWER.z1 - TOWER.z0, 0.18, y));

/** Crane A, static. Mast at (-22, 8), jib reaching back over the tower. */
const CRANE_A = { cx: -22, cz: 8, height: 26, jib: 21, counter: 7 };
const craneAMast = box(CRANE_A.cx - 0.9, CRANE_A.cz - 0.9, 1.8, 1.8, CRANE_A.height);
const craneAJib = box(CRANE_A.cx + 0.9, CRANE_A.cz - 0.7, CRANE_A.jib, 1.4, 0.7, CRANE_A.height - 0.7);
const craneACounter = box(CRANE_A.cx - 0.9 - CRANE_A.counter, CRANE_A.cz - 0.7, CRANE_A.counter, 1.4, 0.7, CRANE_A.height - 0.7);

/**
 * Crane B, the one that slews. Its jib has to fit inside the site at every
 * angle it can reach, so the mast sits well in from the fence: 14 + 15 is
 * inside the 32 m half-width with room to spare.
 */
const CRANE_B = { cx: 14, cz: -16, height: 19, jib: 15, counter: 6, speed: 0.055 };
const craneBMast = box(CRANE_B.cx - 0.9, CRANE_B.cz - 0.9, 1.8, 1.8, CRANE_B.height);

/**
 * A slewing crane. The jib cannot be one axis-aligned box because it turns,
 * so it is a chain of short boxes rewritten every frame: coarse enough to be
 * cheap, fine enough to stand and walk on.
 */
function makeSlewCrane(spec) {
  const step = 3;
  const chunks = [];
  for (let r = 1.4; r < spec.jib; r += step) chunks.push({ r0: r, r1: Math.min(spec.jib, r + step) });
  for (let r = -1.4; r > -spec.counter; r -= step) chunks.push({ r0: Math.max(-spec.counter, r - step), r1: r });
  const mover = {
    cx: spec.cx,
    cz: spec.cz,
    y: spec.height - 0.7,
    height: spec.height,
    jib: spec.jib,
    counter: spec.counter,
    speed: spec.speed,
    angle: 0,
    delta: 0,
    chunks,
    boxes: chunks.map(() => box(0, 0, 1, 1, 0.7, spec.height - 0.7)),
  };
  writeMoverBoxes(mover);
  return mover;
}

/** Rewrite a mover's collision boxes from its current angle. */
function writeMoverBoxes(mover) {
  const dx = Math.sin(mover.angle);
  const dz = Math.cos(mover.angle);
  const halfW = 0.75;
  for (let i = 0; i < mover.chunks.length; i++) {
    const { r0, r1 } = mover.chunks[i];
    const mid = (r0 + r1) / 2;
    const halfL = (r1 - r0) / 2;
    const ex = Math.abs(dx) * halfL + Math.abs(dz) * halfW;
    const ez = Math.abs(dz) * halfL + Math.abs(dx) * halfW;
    const b = mover.boxes[i];
    b.x = mover.cx + dx * mid - ex;
    b.z = mover.cz + dz * mid - ez;
    b.w = ex * 2;
    b.d = ez * 2;
  }
}

/** Every moving platform on the site. Their boxes are inside `BOXES`. */
export const MOVERS = [makeSlewCrane(CRANE_B)];

/** Portable cabins, a skip, and stacked material. */
const cabins = [
  box(-27, -6, 6.4, 2.8, 2.6),
  box(-27, -2.4, 6.4, 2.8, 2.6),
];
const materials = [
  box(-8, 16, 2.4, 2.4, 0.9), // pallet stack
  box(-4.6, 16, 2.4, 2.4, 1.3),
  box(-8, 19.4, 2.4, 2.4, 0.6),
  box(6, 17, 5, 2.2, 1.1), // pipe bundle
  box(6, 20, 5, 2.2, 1.1),
  box(14, 16.5, 4, 2.4, 2.4), // site container
];
const mixer = box(-14, 4, 2.6, 2.6, 2.2);

/**
 * The foundation pit: a square of open ground ringed by a spoil bank, with a
 * stepped ramp down one side. The site floor is y = 0 everywhere, so the pit
 * is made by raising its surround rather than digging, which reads the same
 * from inside and keeps collision to boxes.
 */
const PIT = { x0: -22, x1: -8, z0: -20, z1: -6, bank: 3, height: 1.4 };
const pitBank = [
  box(PIT.x0 - PIT.bank, PIT.z0 - PIT.bank, PIT.x1 - PIT.x0 + PIT.bank * 2, PIT.bank, PIT.height, 0),
  box(PIT.x0 - PIT.bank, PIT.z1, PIT.x1 - PIT.x0 + PIT.bank * 2, PIT.bank, PIT.height, 0),
  box(PIT.x0 - PIT.bank, PIT.z0 - PIT.bank, PIT.bank, PIT.z1 - PIT.z0 + PIT.bank * 2, PIT.height, 0),
  box(PIT.x1, PIT.z0 - PIT.bank, PIT.bank, 8, PIT.height, 0), // east bank, with a gap for the ramp
];
const pitRamp = [
  box(PIT.x1, PIT.z1 - 5, PIT.bank, 5, 0.45, 0),
  box(PIT.x1 + 0.6, PIT.z1 - 5, PIT.bank - 0.6, 5, 0.95, 0),
  box(PIT.x1 + 1.6, PIT.z1 - 5, PIT.bank - 1.6, 5, PIT.height, 0),
];

/**
 * Everything solid. Order matters only in that the mover boxes are the same
 * objects the movers rewrite, so nothing here may copy them.
 * @type {Box[]}
 */
export const BOXES = [
  ...towerSlabs,
  ...towerColumns,
  ...stairs,
  liftCage,
  ...scaffold,
  craneAMast,
  craneAJib,
  craneACounter,
  craneBMast,
  ...MOVERS.flatMap((m) => m.boxes),
  ...cabins,
  ...materials,
  mixer,
  ...pitBank,
  ...pitRamp,
];

export const LEVEL = { boxes: BOXES, half: HALF };

/** Advance every moving platform. Call once per frame before anything moves. */
export function updateMovers(dt) {
  for (const mover of MOVERS) {
    mover.delta = mover.speed * dt;
    mover.angle += mover.delta;
    if (mover.angle > Math.PI * 2) mover.angle -= Math.PI * 2;
    writeMoverBoxes(mover);
  }
}

/** Reset the movers to their starting angle, for a fresh run. */
export function resetMovers() {
  for (const mover of MOVERS) {
    mover.angle = 0;
    mover.delta = 0;
    writeMoverBoxes(mover);
  }
}

/** The mover a given collision box belongs to, or null. */
export function moverOf(target) {
  for (const mover of MOVERS) {
    if (mover.boxes.includes(target)) return mover;
  }
  return null;
}

/**
 * Spawn points: around the fence line and up on the tower floors, so later
 * waves come from above as well as around. `y` is the feet height.
 */
export const SPAWNS = [
  vec(-28, 0, -14), vec(14, 0, -28), vec(26, 0, -26), vec(28, 0, -4),
  vec(-29, 0, -4), vec(-29, 0, 14), vec(-18, 0, 26), vec(4, 0, 28),
  vec(24, 0, 24), vec(12, 0, 26),
  vec(4, 3.75, 0), vec(14, 3.75, 6), vec(4, 7.15, 6), vec(14, 10.55, 0),
];

export const PLAYER_START = { x: -4, y: 0, z: -26, yaw: 0.25 };

// ------------------------------------------------------------------ drawing

function pushSeg(out, ax, ay, az, bx, by, bz) {
  out.push([vec(ax, ay, az), vec(bx, by, bz)]);
}

/** All twelve edges: for anything chunky enough to read as a solid. */
function pushBox(out, b) {
  for (const e of boxEdges(b)) out.push(e);
}

/**
 * A thin platform drawn as its top face plus four short drops. Slabs and
 * decks are 0.2 m thick; drawing all twelve edges just doubles every line.
 */
function pushDeck(out, b) {
  const y = b.y + b.h;
  const x1 = b.x + b.w;
  const z1 = b.z + b.d;
  pushSeg(out, b.x, y, b.z, x1, y, b.z);
  pushSeg(out, x1, y, b.z, x1, y, z1);
  pushSeg(out, x1, y, z1, b.x, y, z1);
  pushSeg(out, b.x, y, z1, b.x, y, b.z);
  for (const [cx, cz] of [[b.x, b.z], [x1, b.z], [x1, z1], [b.x, z1]]) pushSeg(out, cx, y, cz, cx, b.y, cz);
}

/** A lattice mast: four legs, rungs, and X bracing on the two visible faces. */
function pushMast(out, cx, cz, half, y0, y1, bay) {
  const legs = [[cx - half, cz - half], [cx + half, cz - half], [cx + half, cz + half], [cx - half, cz + half]];
  for (const [lx, lz] of legs) pushSeg(out, lx, y0, lz, lx, y1, lz);
  for (let y = y0; y <= y1 + 0.001; y += bay) {
    for (let i = 0; i < 4; i++) {
      const a = legs[i];
      const b = legs[(i + 1) % 4];
      pushSeg(out, a[0], y, a[1], b[0], y, b[1]);
    }
  }
  let flip = false;
  for (let y = y0; y + bay <= y1 + 0.001; y += bay) {
    for (let i = 0; i < 4; i += 2) {
      const a = legs[i];
      const b = legs[(i + 1) % 4];
      if (flip) pushSeg(out, a[0], y, a[1], b[0], y + bay, b[1]);
      else pushSeg(out, b[0], y, b[1], a[0], y + bay, a[1]);
    }
    flip = !flip;
  }
}

/**
 * A jib: two chords, verticals and diagonals, drawn along an arbitrary
 * direction so the slewing crane can use the same code as the static one.
 */
function pushJib(out, cx, cz, dirX, dirZ, y, r0, r1, depth, bay) {
  const px = -dirZ * 0.6;
  const pz = dirX * 0.6;
  const at = (r, dy, side) => [cx + dirX * r + px * side, y + dy, cz + dirZ * r + pz * side];
  for (const side of [-1, 1]) {
    const a0 = at(r0, 0, side);
    const a1 = at(r1, 0, side);
    pushSeg(out, a0[0], a0[1], a0[2], a1[0], a1[1], a1[2]);
    const b0 = at(r0, -depth, side);
    const b1 = at(r1, -depth, side);
    pushSeg(out, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2]);
  }
  let up = true;
  for (let r = r0; r < r1 - 0.01; r += bay) {
    const rn = Math.min(r1, r + bay);
    for (const side of [-1, 1]) {
      const t = at(r, 0, side);
      const b = at(r, -depth, side);
      pushSeg(out, t[0], t[1], t[2], b[0], b[1], b[2]);
      const d0 = up ? at(r, -depth, side) : at(r, 0, side);
      const d1 = up ? at(rn, 0, side) : at(rn, -depth, side);
      pushSeg(out, d0[0], d0[1], d0[2], d1[0], d1[1], d1[2]);
    }
    up = !up;
  }
  const e = at(r1, 0, 0);
  const eb = at(r1, -depth, 0);
  pushSeg(out, e[0], e[1], e[2], eb[0], eb[1], eb[2]);
}

/** Hook block on its line, hanging at `drop` below the jib. */
function pushHook(out, x, y, z, drop) {
  pushSeg(out, x, y, z, x, y - drop, z);
  const hy = y - drop;
  pushBox(out, { x: x - 0.35, y: hy - 0.7, z: z - 0.35, w: 0.7, h: 0.7, d: 0.7 });
  pushSeg(out, x, hy - 0.7, z, x, hy - 1.3, z);
  pushSeg(out, x, hy - 1.3, z, x + 0.3, hy - 1.55, z);
}

/**
 * The static crane, the tower, the scaffolding, the pit, the props: every
 * line that never moves. Built once at module load and reused each frame.
 */
export function siteSegments() {
  const out = [];

  // Crane A: mast, jib, counter-jib, cab, hoist ropes, hook.
  pushMast(out, CRANE_A.cx, CRANE_A.cz, 0.9, 0, CRANE_A.height, 4);
  const jy = CRANE_A.height;
  pushJib(out, CRANE_A.cx, CRANE_A.cz, 1, 0, jy, 1.4, CRANE_A.jib, 0.7, 3.5);
  pushJib(out, CRANE_A.cx, CRANE_A.cz, -1, 0, jy, 1.4, CRANE_A.counter, 0.7, 3.5);
  pushBox(out, { x: CRANE_A.cx - 0.6, y: jy - 2, z: CRANE_A.cz + 0.9, w: 1.6, h: 1.4, d: 1.4 }); // cab
  pushSeg(out, CRANE_A.cx, jy + 4, CRANE_A.cz, CRANE_A.cx + CRANE_A.jib, jy, CRANE_A.cz); // fore pendant
  pushSeg(out, CRANE_A.cx, jy + 4, CRANE_A.cz, CRANE_A.cx - CRANE_A.counter, jy, CRANE_A.cz);
  pushSeg(out, CRANE_A.cx - 0.9, jy, CRANE_A.cz, CRANE_A.cx, jy + 4, CRANE_A.cz); // A-frame
  pushSeg(out, CRANE_A.cx + 0.9, jy, CRANE_A.cz, CRANE_A.cx, jy + 4, CRANE_A.cz);
  pushHook(out, CRANE_A.cx + 13, jy - 0.7, CRANE_A.cz, 12);

  // Crane B's mast only. Its jib turns, so it is drawn by moverSegments.
  pushMast(out, CRANE_B.cx, CRANE_B.cz, 0.9, 0, CRANE_B.height, 4);

  // The tower: slabs, columns, edge railings on the middle floors, rebar
  // starter bars poking out of the top slab.
  for (const slab of towerSlabs) pushDeck(out, slab);
  for (const col of towerColumns) pushBox(out, col);
  for (const y of [TOWER.floors[1] + TOWER.slab, TOWER.floors[2] + TOWER.slab]) {
    pushRailing(out, TOWER.x0, TOWER.z0, TOWER.x1, TOWER.z1, y);
  }
  const topY = TOWER.floors[3] + TOWER.slab;
  for (let x = TOWER.x0 + 1; x < TOWER.x1; x += 2.4) {
    pushSeg(out, x, topY, TOWER.z0 + 0.6, x, topY + 1.1, TOWER.z0 + 0.6);
    pushSeg(out, x, topY, TOWER.z1 - 0.6, x, topY + 1.1, TOWER.z1 - 0.6);
  }
  // Slab edge hatch: the short ticks a section drawing uses for a cut face.
  for (const y of [TOWER.floors[0], TOWER.floors[2]]) {
    for (let x = TOWER.x0; x <= TOWER.x1; x += 1.4) {
      pushSeg(out, x, y, TOWER.z0, x + 0.35, y + TOWER.slab, TOWER.z0);
    }
  }

  // Stairs: the landings plus a handrail up the flight.
  for (const s of stairs) pushDeck(out, s);
  for (let i = 0; i < stairs.length - 1; i++) {
    const a = stairs[i];
    const b = stairs[i + 1];
    pushSeg(out, a.x, a.y + a.h + 1, a.z + a.d / 2, b.x, b.y + b.h + 1, b.z + b.d / 2);
    pushSeg(out, a.x, a.y + a.h, a.z + a.d / 2, a.x, a.y + a.h + 1, a.z + a.d / 2);
  }

  // The lift cage: a box with X bracing on two faces.
  const cageTop = liftCage.y + 2.6;
  pushBox(out, { x: liftCage.x, y: liftCage.y, z: liftCage.z, w: liftCage.w, h: 2.6, d: liftCage.d });
  pushSeg(out, liftCage.x, liftCage.y, liftCage.z, liftCage.x + liftCage.w, cageTop, liftCage.z);
  pushSeg(out, liftCage.x + liftCage.w, liftCage.y, liftCage.z, liftCage.x, cageTop, liftCage.z);
  pushSeg(out, liftCage.x, liftCage.y, liftCage.z, liftCage.x, cageTop, liftCage.z + liftCage.d);
  pushSeg(out, liftCage.x, liftCage.y, liftCage.z + liftCage.d, liftCage.x, cageTop, liftCage.z);

  // Scaffolding: decks, standards, ledgers, and a diagonal brace per bay.
  for (const deck of scaffold) pushDeck(out, deck);
  const sx0 = scaffold[0].x;
  const sx1 = sx0 + scaffold[0].w;
  for (let z = TOWER.z0; z <= TOWER.z1 + 0.001; z += 3) {
    pushSeg(out, sx0, 0, z, sx0, 12.6, z);
    pushSeg(out, sx1, 0, z, sx1, 12.6, z);
  }
  for (let i = 0; i < 4; i++) {
    const y = scaffold[i].y + scaffold[i].h;
    pushSeg(out, sx0, y, TOWER.z0, sx0, y, TOWER.z1);
    pushSeg(out, sx1, y, TOWER.z0, sx1, y, TOWER.z1);
    const z0 = TOWER.z0 + (i % 2) * 3;
    pushSeg(out, sx0, y - 3, z0, sx0, y, z0 + 3);
    pushSeg(out, sx1, y - 3, z0 + 6, sx1, y, z0 + 3);
    pushRailingLine(out, sx0, z0 + (i % 2 ? -3 : 0), sx0, TOWER.z1, y);
  }

  // The pit: bank, ramp, batter hatch on the inner face, and the rebar mesh
  // of the blinding slab on the floor.
  for (const b of pitBank) pushDeck(out, b);
  for (const b of pitRamp) pushDeck(out, b);
  for (let x = PIT.x0; x <= PIT.x1; x += 2) {
    pushSeg(out, x, PIT.height, PIT.z0 - 0.6, x, 0, PIT.z0);
    pushSeg(out, x, PIT.height, PIT.z1 + 0.6, x, 0, PIT.z1);
  }
  for (let x = PIT.x0 + 1; x <= PIT.x1 - 1; x += 2) {
    pushSeg(out, x, 0.02, PIT.z0 + 1, x, 0.02, PIT.z1 - 1);
  }
  for (let z = PIT.z0 + 1; z <= PIT.z1 - 1; z += 2) {
    pushSeg(out, PIT.x0 + 1, 0.02, z, PIT.x1 - 1, 0.02, z);
  }

  // Cabins: box, door, and a ribbon window.
  for (const c of cabins) {
    pushBox(out, c);
    pushSeg(out, c.x + 1, 0, c.z, c.x + 1, 2, c.z);
    pushSeg(out, c.x + 1, 2, c.z, c.x + 2, 2, c.z);
    pushSeg(out, c.x + 2, 2, c.z, c.x + 2, 0, c.z);
    pushSeg(out, c.x + 3, 1.2, c.z, c.x + 5.6, 1.2, c.z);
    pushSeg(out, c.x + 3, 2, c.z, c.x + 5.6, 2, c.z);
    pushSeg(out, c.x, c.h, c.z + c.d / 2, c.x + c.w, c.h, c.z + c.d / 2); // ridge
  }

  // Material: pallets get board lines, pipe bundles get parallel runs.
  for (const m of materials) pushBox(out, m);
  for (const m of materials.slice(0, 3)) {
    for (let y = 0.3; y < m.h; y += 0.3) {
      pushSeg(out, m.x, y, m.z, m.x + m.w, y, m.z);
      pushSeg(out, m.x, y, m.z + m.d, m.x + m.w, y, m.z + m.d);
    }
  }
  for (const m of materials.slice(3, 5)) {
    for (let i = 0; i < 5; i++) {
      const y = 0.2 + (i % 3) * 0.35;
      const z = m.z + 0.3 + Math.floor(i / 3) * 0.8;
      pushSeg(out, m.x, y, z, m.x + m.w, y, z);
      pushSeg(out, m.x, y + 0.3, z, m.x + m.w, y + 0.3, z);
    }
  }

  // The mixer: drum, frame, and chute.
  pushBox(out, mixer);
  const mx = mixer.x + mixer.w / 2;
  const mz = mixer.z + mixer.d / 2;
  pushSeg(out, mx - 1, 2.2, mz, mx + 1, 2.8, mz);
  pushSeg(out, mx + 1, 2.8, mz, mx + 1.8, 2.2, mz);
  pushSeg(out, mx - 1, 2.2, mz, mx - 1, 1.2, mz);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI;
    pushSeg(out, mx + Math.cos(a) * 1.1, 1.2 + Math.sin(a) * 1.1, mz - 1.3, mx + Math.cos(a) * 1.1, 1.2 + Math.sin(a) * 1.1, mz + 1.3);
  }

  return out;
}

/** A two-rail guard railing round a rectangle, posts every 3 m. */
function pushRailing(out, x0, z0, x1, z1, y) {
  const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  for (const h of [0.55, 1.1]) {
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      pushSeg(out, a[0], y + h, a[1], b[0], y + h, b[1]);
    }
  }
  for (let x = x0; x <= x1; x += 3.5) {
    pushSeg(out, x, y, z0, x, y + 1.1, z0);
    pushSeg(out, x, y, z1, x, y + 1.1, z1);
  }
}

/** A single run of railing along one line, for the scaffold decks. */
function pushRailingLine(out, x0, z0, x1, z1, y) {
  pushSeg(out, x0, y + 1.05, z0, x1, y + 1.05, z1);
  pushSeg(out, x0, y + 0.5, z0, x1, y + 0.5, z1);
}

/**
 * The drawn geometry of one moving platform, rebuilt from its angle. Kept
 * out of the static list because it changes every frame.
 */
export function moverSegments(mover) {
  const out = [];
  const dx = Math.sin(mover.angle);
  const dz = Math.cos(mover.angle);
  const y = mover.y + 0.7;
  pushJib(out, mover.cx, mover.cz, dx, dz, y, 1.4, mover.jib, 0.7, 3.5);
  pushJib(out, mover.cx, mover.cz, -dx, -dz, y, 1.4, mover.counter, 0.7, 3.5);
  pushSeg(out, mover.cx, y + 3.2, mover.cz, mover.cx + dx * mover.jib, y, mover.cz + dz * mover.jib);
  pushSeg(out, mover.cx, y + 3.2, mover.cz, mover.cx - dx * mover.counter, y, mover.cz - dz * mover.counter);
  pushSeg(out, mover.cx - 0.9, y, mover.cz, mover.cx, y + 3.2, mover.cz);
  pushSeg(out, mover.cx + 0.9, y, mover.cz, mover.cx, y + 3.2, mover.cz);
  pushHook(out, mover.cx + dx * 11, y - 0.7, mover.cz + dz * 11, 9);
  return out;
}

/**
 * Ground grid as world segments, computed once. Every other line in the
 * drawing is an edge, so the grid is what says "this is a floor plan".
 */
export function gridSegments() {
  const segments = [];
  for (let v = -HALF; v <= HALF; v += GRID_STEP) {
    segments.push([vec(v, 0, -HALF), vec(v, 0, HALF)]);
    segments.push([vec(-HALF, 0, v), vec(HALF, 0, v)]);
  }
  return segments;
}

/**
 * The site fence: mesh panels on posts every 4 m with two rails, drawn only.
 * It marks the boundary the arena wall already enforces in `moveBody`.
 */
export function wallSegments() {
  const h = FENCE_HEIGHT;
  const e = HALF - 0.4;
  const corners = [vec(-e, 0, -e), vec(e, 0, -e), vec(e, 0, e), vec(-e, 0, e)];
  const segments = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    segments.push([vec(a.x, h, a.z), vec(b.x, h, b.z)]);
    segments.push([vec(a.x, h * 0.55, a.z), vec(b.x, h * 0.55, b.z)]);
    const steps = Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 4);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = a.x + (b.x - a.x) * t;
      const pz = a.z + (b.z - a.z) * t;
      segments.push([vec(px, 0, pz), vec(px, h, pz)]);
    }
  }
  return segments;
}
