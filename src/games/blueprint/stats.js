// Pure summary of a finished run.

/**
 * @param {{ wave: number, kills: number, score: number, shots: number, shotsHit: number, seconds: number }} run
 */
export function summarize({ wave, kills, score, shots, shotsHit, seconds }) {
  return {
    wavesSurvived: Math.max(0, wave - 1),
    kills,
    score,
    accuracy: shots > 0 ? shotsHit / shots : 0,
    timeSurvived: `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`,
  };
}
