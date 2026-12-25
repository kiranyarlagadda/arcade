// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  makeEnemy, updateEnemy, damageEnemy, figureShape, SPAWN_SECONDS, TYPES,
} from '../src/games/blueprint/enemies.js';

const DIFFICULTY = { hp: 1, damage: 1, speed: 1 };
const LEVEL = { boxes: [], half: 60 };
const PLAYER = { x: 0, y: 0, z: 0 };
const DT = 0.05;
const STUB_RNG = () => 0.5;

/** Drive an enemy through many steps, collecting every event it emits. */
function drive(enemy, steps, player = PLAYER, rng = STUB_RNG) {
  const events = [];
  for (let i = 0; i < steps; i++) {
    events.push(...updateEnemy(enemy, player, LEVEL, DIFFICULTY, DT, rng));
  }
  return events;
}

describe('updateEnemy grunt', () => {
  it('closes to its stop distance and then shoots', () => {
    const grunt = makeEnemy('grunt', { x: 0, y: 0, z: 20 }, DIFFICULTY);
    // Clear spawn state first.
    drive(grunt, Math.ceil(SPAWN_SECONDS / DT) + 1);
    expect(grunt.state).toBe('hunt');

    const events = drive(grunt, 400);
    expect(grunt.dist).toBeLessThanOrEqual(TYPES.grunt.stop + 0.5);

    const shots = events.filter((e) => e.kind === 'shoot');
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) {
      expect(Number.isFinite(shot.damage)).toBe(true);
      expect(Number.isFinite(shot.speed)).toBe(true);
    }
  });
});

describe('updateEnemy rusher', () => {
  it('emits a melee event once it is in range and the windup finishes', () => {
    const rusher = makeEnemy('rusher', { x: 0, y: 0, z: 1.5 }, DIFFICULTY);
    drive(rusher, Math.ceil(SPAWN_SECONDS / DT) + 1);
    expect(rusher.state).toBe('hunt');

    const events = drive(rusher, 60);
    const melees = events.filter((e) => e.kind === 'melee');
    expect(melees.length).toBeGreaterThan(0);
    expect(melees[0].damage).toBeCloseTo(TYPES.rusher.damage, 6);
  });
});

describe('damageEnemy', () => {
  it('flips the enemy to dead and sets a fall direction once hp runs out', () => {
    const grunt = makeEnemy('grunt', { x: 0, y: 0, z: 5 }, DIFFICULTY);
    const killed = damageEnemy(grunt, grunt.hp + 10, { x: 1, y: 0, z: 0 });
    expect(killed).toBe(true);
    expect(grunt.state).toBe('dead');
    expect(grunt.hp).toBe(0);
    expect(grunt.fallDir === 1 || grunt.fallDir === -1).toBe(true);
  });

  it('does not kill on a hit that leaves hp above zero', () => {
    const grunt = makeEnemy('grunt', { x: 0, y: 0, z: 5 }, DIFFICULTY);
    const killed = damageEnemy(grunt, 1, { x: 1, y: 0, z: 0 });
    expect(killed).toBe(false);
    expect(grunt.state).not.toBe('dead');
  });

  it('does nothing to an enemy that is already dead', () => {
    const grunt = makeEnemy('grunt', { x: 0, y: 0, z: 5 }, DIFFICULTY);
    damageEnemy(grunt, grunt.hp + 10, { x: 1, y: 0, z: 0 });
    const killedAgain = damageEnemy(grunt, 50, { x: 1, y: 0, z: 0 });
    expect(killedAgain).toBe(false);
  });
});

describe('figureShape', () => {
  const walkingPlayer = { x: 0, y: 0, z: 40 };

  for (const type of Object.keys(TYPES)) {
    it(`returns finite numbers for a standing ${type}`, () => {
      const enemy = makeEnemy(type, { x: 0, y: 0, z: 5 }, DIFFICULTY);
      const shape = figureShape(enemy);
      for (const line of shape.lines) for (const n of line) expect(Number.isFinite(n)).toBe(true);
      for (const circle of shape.circles) {
        expect(Number.isFinite(circle.u)).toBe(true);
        expect(Number.isFinite(circle.v)).toBe(true);
        expect(Number.isFinite(circle.r)).toBe(true);
      }
    });

    it(`returns finite numbers for a walking ${type}`, () => {
      const enemy = makeEnemy(type, { x: 0, y: 0, z: 40 }, DIFFICULTY);
      drive(enemy, Math.ceil(SPAWN_SECONDS / DT) + 1, walkingPlayer);
      drive(enemy, 5, walkingPlayer);
      const shape = figureShape(enemy);
      for (const line of shape.lines) for (const n of line) expect(Number.isFinite(n)).toBe(true);
      for (const circle of shape.circles) {
        expect(Number.isFinite(circle.u)).toBe(true);
        expect(Number.isFinite(circle.v)).toBe(true);
        expect(Number.isFinite(circle.r)).toBe(true);
      }
    });
  }
});
