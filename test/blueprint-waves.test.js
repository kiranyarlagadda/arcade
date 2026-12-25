// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { composeWave, spawnInterval } from '../src/games/blueprint/waves.js';

function counts(list) {
  const out = {};
  for (const type of list) out[type] = (out[type] ?? 0) + 1;
  return out;
}

describe('composeWave', () => {
  it('grows the total count with the wave number', () => {
    const w1 = composeWave(1, 'normal');
    const w5 = composeWave(5, 'normal');
    const w10 = composeWave(10, 'normal');
    expect(w5.length).toBeGreaterThan(w1.length);
    expect(w10.length).toBeGreaterThan(w5.length);
  });

  it('has no rushers on wave 1', () => {
    const w1 = composeWave(1, 'normal');
    expect(counts(w1).rusher ?? 0).toBe(0);
  });

  it('has rushers from wave 2 onward', () => {
    const w2 = composeWave(2, 'normal');
    expect(counts(w2).rusher ?? 0).toBeGreaterThan(0);
  });

  it('has no snipers before wave 3', () => {
    expect(counts(composeWave(1, 'normal')).sniper ?? 0).toBe(0);
    expect(counts(composeWave(2, 'normal')).sniper ?? 0).toBe(0);
  });

  it('introduces snipers from wave 3 onward', () => {
    const w3 = composeWave(3, 'normal');
    expect(counts(w3).sniper ?? 0).toBeGreaterThan(0);
  });

  it('scales the count with difficulty', () => {
    const easy = composeWave(6, 'easy');
    const normal = composeWave(6, 'normal');
    const hard = composeWave(6, 'hard');
    expect(easy.length).toBeLessThanOrEqual(normal.length);
    expect(hard.length).toBeGreaterThanOrEqual(normal.length);
  });

  it('always returns at least one grunt', () => {
    for (let wave = 1; wave <= 12; wave++) {
      for (const difficulty of ['easy', 'normal', 'hard']) {
        const list = composeWave(wave, difficulty);
        expect(counts(list).grunt ?? 0).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe('spawnInterval', () => {
  it('shrinks with the wave number but never below the floor', () => {
    expect(spawnInterval(1)).toBeCloseTo(0.85, 6);
    expect(spawnInterval(20)).toBeCloseTo(0.35, 6);
  });
});
