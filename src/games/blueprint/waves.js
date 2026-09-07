// Wave composition. Pure: given a wave number and a difficulty it returns the
// list of enemy types to spawn, so the pacing can be tested and tuned
// without playing the game.

export const DIFFICULTY = {
  easy: { hp: 0.75, damage: 0.6, count: 0.75, speed: 0.9, label: 'easy' },
  normal: { hp: 1, damage: 1, count: 1, speed: 1, label: 'normal' },
  hard: { hp: 1.3, damage: 1.5, count: 1.3, speed: 1.1, label: 'hard' },
};

/**
 * @param {number} wave  1-based
 * @param {keyof DIFFICULTY} difficulty
 * @returns {string[]} enemy type names, in spawn order
 */
export function composeWave(wave, difficulty = 'normal') {
  const mult = (DIFFICULTY[difficulty] ?? DIFFICULTY.normal).count;
  // Wave 1 lands on four so the opening is a tutorial rather than a firing
  // squad: four grunts, one at a time, with a first shot you have time to
  // see coming. Every wave after that grows by two.
  const total = Math.max(1, Math.min(26, Math.round((2 + wave * 2) * mult)));

  const rushers = wave >= 2 ? Math.floor(total * 0.3) : 0;
  const heavies = wave >= 4 ? 1 + Math.floor((wave - 4) / 2) : 0;
  const snipers = wave >= 3 ? Math.min(3, Math.floor((wave - 1) / 2)) : 0;
  const grunts = Math.max(1, total - rushers - heavies - snipers);

  // Interleave so the wave arrives mixed rather than all grunts first.
  const groups = [
    Array(grunts).fill('grunt'),
    Array(rushers).fill('rusher'),
    Array(snipers).fill('sniper'),
    Array(heavies).fill('heavy'),
  ];
  const out = [];
  let remaining = grunts + rushers + heavies + snipers;
  while (remaining > 0) {
    for (const group of groups) {
      if (group.length === 0) continue;
      out.push(group.pop());
      remaining--;
    }
  }
  return out;
}

/** Seconds between spawns in a wave. Front-loaded a little on later waves. */
export function spawnInterval(wave) {
  return Math.max(0.35, 0.9 - wave * 0.05);
}

/**
 * On wave 1 the next figure is drafted only once the last one is gone, so
 * the player meets exactly one grunt at a time. Later waves overlap.
 */
export function spawnsOneAtATime(wave) {
  return wave <= 1;
}

/**
 * Seconds a freshly spawned enemy waits before it may shoot. Wave 1 gives
 * two full seconds; after that the enemy's own cooldown decides.
 */
export function firstShotDelay(wave) {
  return wave <= 1 ? WAVE1_FIRST_SHOT_DELAY : 0;
}

export const WAVE1_FIRST_SHOT_DELAY = 2;

export const INTERMISSION_SECONDS = 4;
export const WAVE_HEAL = 35;
