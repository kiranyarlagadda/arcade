/**
 * The shared-cue scheduler for Echo Orchard. One bound instance per game
 * owns the single mounted sound handle and walks the round's pulse
 * cursor ahead of the clock: every pulse earns its quiet tick, and a
 * running round adds the row's bird cue on every call pulse that is not
 * a rest. A pulse that arrives late is consumed silently instead of
 * replayed as a catch-up chord, and the cursor rolls over at the round
 * end without stopping the queued sound. No private synth lives here and
 * the shared engine is never edited; only the tick and A/S/D/F cues are
 * ever played, and no clean flourish is automatic.
 */

import { mountSound } from '../../audio/sound.js';
import { TEMPOS } from './rules.js';

/** The lookahead every pump schedules against, in integer milliseconds. */
const LOOKAHEAD = 100;

/** The pulse length of the calibration flashes, in integer milliseconds. */
const CALIBRATION_PULSE = 600;

/** The number of pulses one round spans; the rollover carry subtracts it. */
const ROUND_SPAN = 22;

/**
 * Binds one game instance to the shared sound engine and schedules the
 * pulse cues around the round clock. The engine is mounted exactly once
 * with the params' sound flag, so the shared capture listeners unlock it
 * on every gesture; there is no private synth, context access, timer or
 * awaited unlock here. The cursor starts at zero, muting only skips new
 * schedules and never rewinds consumed cues, and the returned controls
 * forward to the mounted handle: pump walks the cursor, hit plays one
 * tap immediately, reset stops and rewinds (to pulse 20 for review
 * recovery), enable forwards the toggle with an explicit unlock on user
 * enable, and dispose is guarded.
 *
 * @param {Element} element the arcade element the shared engine listens on
 * @param {{mode: 'grove'|'dusk', sound: boolean}} params the game params
 *   carrying the tempo preset and the sound flag
 * @returns {{
 *   pump: (t: number, ctx: {row: string, run: boolean, final?: boolean, calibrating?: boolean}) => void,
 *   hit: (key: string) => void,
 *   reset: (review?: boolean) => void,
 *   enable: (on: boolean, options?: { gesture?: boolean }) => void,
 *   dispose: () => void
 * }} the scheduler controls
 */
export function createAudio(element, params) {
  const sound = mountSound(element, 'echo', params.sound);
  let cursor = 0;
  let previous = 0;
  let muted = !params.sound;
  let disposed = false;

  return {
    /**
     * Schedules every pulse whose center falls at or before t plus the
     * lookahead, walking the cursor forward. The limit is 22 on the
     * final row, 23 on earlier rows — pulse 22 is the next count-in
     * tick — and 10 for calibration at the fixed 600 ms pulse. A pulse
     * whose center is already past is consumed silently, so a frame
     * that missed the lookahead never replays as a catch-up chord, and
     * muted pumps skip the play calls entirely. At the round end the
     * cursor carries max(0, cursor − 22) without stopping the queued
     * sound; the caller then pumps again at the new elapsed.
     *
     * @param {number} t integer milliseconds since the round origin
     * @param {{row: string, run: boolean, final?: boolean,
     *   calibrating?: boolean}} ctx the round context: the call row,
     *   whether a run is live, whether the row is the run's final one,
     *   and whether a calibration is live
     */
    pump(t, ctx) {
      // A lookahead can submit pulse 22 many frames before the new row.
      // Only carry it when the round-relative clock actually wraps.
      if (t < previous) cursor = Math.max(0, cursor - ROUND_SPAN);
      previous = t;
      const P = ctx.calibrating ? CALIBRATION_PULSE : TEMPOS[params.mode].P;
      const limit = ctx.calibrating ? 10 : ctx.final ? 22 : 23;
      while (cursor < limit && cursor * P <= t + LOOKAHEAD) {
        const k = cursor;
        cursor += 1;
        const delay = k * P - t;
        if (delay < 0 || muted) continue;
        sound.play('tick', 1, delay);
        if (ctx.run && 2 <= k && k < 10 && ctx.row[k - 2] !== '.') {
          sound.play(ctx.row[k - 2], 1, delay);
        }
      }
    },

    /** Plays one practice or accepted answer tap immediately. */
    hit(key) {
      sound.play(key, 1, 0);
    },

    /**
     * Stops the queued voices and rewinds the cursor — to pulse 20 for
     * review recovery, otherwise to the round start.
     *
     * @param {boolean} [review] true rewinds to the review pulses
     */
    reset(review = false) {
      sound.stop();
      previous = 0;
      cursor = review ? 20 : 0;
    },

    /**
     * Forwards the sound toggle; muting cancels the queued voices inside
     * the shared engine, and a user enable explicitly unlocks it.
     *
     * @param {boolean} on whether sound is on
     * @param {{ gesture?: boolean }} [options] Only the local Sound action can unlock immediately.
     */
    enable(on, { gesture = false } = {}) {
      muted = !on;
      sound.setEnabled(on);
      if (on && gesture) sound.unlock();
    },

    /** Disposes the mounted handle once; a second call is inert. */
    dispose() {
      if (disposed) return;
      disposed = true;
      sound.dispose();
    },
  };
}