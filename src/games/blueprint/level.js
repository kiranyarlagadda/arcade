// The district: a square arena of boxes drawn as a blueprint. Every solid
// thing is an axis-aligned box, which keeps collision and hit tests to one
// shape each. Positions are in metres, the player's eye is 1.6 up.

import { vec } from './math.js';

/** @typedef {import('./math.js').Box} Box */

export const HALF = 30; // the arena runs from -HALF to HALF on x and z
export const GRID_STEP = 2;

function box(x, z, w, d, h, y = 0) {
  return { x, y, z, w, h, d };
}

/**
 * Buildings, crates, and a tower. Low crates (1 m) are jumpable, the 2.4 m
 * blocks are not, so the layout gives cover at ground level and a few
 * vantage points on top of the crates.
 * @type {Box[]}
 */
export const BOXES = [
  // The tower in the middle, a stack that gets narrower as it goes up.
  box(-3, -3, 6, 6, 3),
  box(-2, -2, 4, 4, 6),
  box(-1, -1, 2, 2, 9),

  // Four blocks around the tower, offset so no straight line crosses the arena.
  box(-14, -8, 6, 4, 4),
  box(8, -14, 4, 6, 4),
  box(8, 8, 6, 4, 5),
  box(-12, 8, 4, 6, 5),

  // Long low walls that split the outer ring into lanes.
  box(-22, -1, 10, 1.2, 2.4),
  box(12, -1, 10, 1.2, 2.4),
  box(-0.6, -22, 1.2, 10, 2.4),
  box(-0.6, 12, 1.2, 10, 2.4),

  // Corner buildings.
  box(-26, -26, 8, 5, 7),
  box(18, -26, 8, 5, 6),
  box(18, 21, 8, 5, 7),
  box(-26, 21, 8, 5, 6),

  // Jumpable crates scattered through the lanes.
  box(-8, -16, 2, 2, 1),
  box(6, -6, 2, 2, 1),
  box(-6, 5, 2, 2, 1),
  box(15, 3, 2, 2, 1),
  box(-16, 15, 2, 2, 1),
  box(3, 17, 2, 2, 1),
  box(-19, -17, 2, 2, 1),
  box(20, 12, 2, 2, 1),

  // Steps up onto the tower's first tier.
  box(3, -1, 1.5, 2, 1),
  box(4.5, -1, 1.5, 2, 2),
];

/** Where enemies come from, spread around the outer ring. */
export const SPAWNS = [
  vec(-27, 0, -10), vec(-27, 0, 10),
  vec(27, 0, -10), vec(27, 0, 10),
  vec(-10, 0, -27), vec(10, 0, -27),
  vec(-10, 0, 27), vec(10, 0, 27),
  vec(-27, 0, -27), vec(27, 0, 27),
  vec(-27, 0, 27), vec(27, 0, -27),
];

export const PLAYER_START = { x: 0, y: 0, z: -9, yaw: 0 };

export const LEVEL = { boxes: BOXES, half: HALF };

/**
 * Ground grid as world segments, computed once. Every other line in the
 * drawing is a box edge, so the grid is what says "this is a floor plan".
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
 * The arena wall: a tall outline on the boundary so the edge of the sheet
 * reads as a wall rather than the world ending.
 */
export function wallSegments() {
  const h = 4;
  const corners = [vec(-HALF, 0, -HALF), vec(HALF, 0, -HALF), vec(HALF, 0, HALF), vec(-HALF, 0, HALF)];
  const segments = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    segments.push([vec(a.x, h, a.z), vec(b.x, h, b.z)]);
    segments.push([a, vec(a.x, h, a.z)]);
  }
  return segments;
}
