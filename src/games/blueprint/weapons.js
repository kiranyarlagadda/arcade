// Weapon definitions and the per-shot maths. A weapon is a plain object; the
// game holds the mutable state (ammo, cooldown, reload timer) next to it.

export const WEAPONS = {
  rifle: {
    id: 'rifle',
    name: 'RIFLE',
    hint: 'auto, hold to fire',
    auto: true,
    interval: 0.105,
    damage: 34,
    headshot: 2,
    spread: 0.012,
    moveSpread: 0.02,
    pellets: 1,
    magazine: 30,
    reload: 1.4,
    kick: 0.011,
    range: 120,
  },
  shotgun: {
    id: 'shotgun',
    name: 'SHOTGUN',
    hint: 'eight pellets, close in',
    auto: false,
    interval: 0.85,
    damage: 13,
    headshot: 1.5,
    spread: 0.075,
    moveSpread: 0.02,
    pellets: 8,
    magazine: 6,
    reload: 1.9,
    kick: 0.045,
    range: 40,
  },
};

export const WEAPON_ORDER = ['rifle', 'shotgun'];

export function makeWeaponState(id) {
  const def = WEAPONS[id];
  return { id, ammo: def.magazine, cooldown: 0, reloading: 0 };
}

/**
 * Deterministic spread: given a base direction as yaw and pitch, return the
 * yaw and pitch for one pellet. `rng` is injected so tests can pin it.
 */
export function spreadShot(yaw, pitch, spread, rng) {
  const angle = rng() * Math.PI * 2;
  const radius = Math.sqrt(rng()) * spread;
  return { yaw: yaw + Math.cos(angle) * radius, pitch: pitch + Math.sin(angle) * radius };
}
