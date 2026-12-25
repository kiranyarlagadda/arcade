// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { summarize } from '../src/games/blueprint/stats.js';

describe('summarize', () => {
  it('formats a normal run', () => {
    const result = summarize({ wave: 5, kills: 20, score: 3400, shots: 100, shotsHit: 40, seconds: 125 });
    expect(result.wavesSurvived).toBe(4);
    expect(result.kills).toBe(20);
    expect(result.score).toBe(3400);
    expect(result.accuracy).toBeCloseTo(0.4, 10);
    expect(result.timeSurvived).toBe('2:05');
  });

  it('reports zero waves survived when the run ends on wave 1', () => {
    const result = summarize({ wave: 1, kills: 0, score: 0, shots: 0, shotsHit: 0, seconds: 3 });
    expect(result.wavesSurvived).toBe(0);
  });

  it('reports zero accuracy with no shots fired', () => {
    const result = summarize({ wave: 2, kills: 0, score: 0, shots: 0, shotsHit: 0, seconds: 30 });
    expect(result.accuracy).toBe(0);
  });

  it('pads seconds under ten in the time string', () => {
    const result = summarize({ wave: 1, kills: 0, score: 0, shots: 0, shotsHit: 0, seconds: 65 });
    expect(result.timeSurvived).toBe('1:05');
  });

  it('never reports a negative waves survived', () => {
    const result = summarize({ wave: 0, kills: 0, score: 0, shots: 0, shotsHit: 0, seconds: 0 });
    expect(result.wavesSurvived).toBe(0);
  });
});
