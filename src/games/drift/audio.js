import { mountSound } from '../../audio/sound.js';

/**
 * Dusk Drift's bridge to the shared sound engine.
 *
 * DRIFT-10 mounts one instance per game element. The capture listeners
 * that instance installs own the unlock, and nothing here creates
 * oscillators, gesture listeners or an audio context: the adapter is a
 * thin forwarder the integrator drives with each advanced tick and with
 * pause, resume and reset.
 */

/**
 * Bind the shared Dusk Drift sound instance to a game element.
 *
 * Every advanced running tick forwards the car's speed and whether the
 * slide is really biting, announces a recovery when one was paid and a
 * gate ping when the owed gate index moved. The finish tick silences
 * the engine and skid before the last ping so its 80 ms ring survives
 * the stop, and a timeout stops at once — results are never delayed.
 *
 * @param {EventTarget} element The host element the shared engine listens to.
 * @param {{ sound: boolean }} params The declared sound parameter.
 * @returns {{
 *   tick: (before: import('./rules.js').Run, after: import('./rules.js').Run, input: import('./rules.js').Input) => void,
 *   setEnabled: (on: boolean) => void,
 *   stop: () => void,
 *   dispose: () => void,
 * }} The forwarding adapter.
 */
export function bindAudio(element, params) {
  const sound = mountSound(element, 'drift', params.sound);
  let disposed = false;

  return {
    /**
     * Forward one advanced tick. Terminal states come back untouched,
     * so anything after the first terminal frame is ignored.
     *
     * @param {import('./rules.js').Run} before The state before the tick.
     * @param {import('./rules.js').Run} after The state after the tick.
     * @param {import('./rules.js').Input} input The controls held for this tick.
     */
    tick(before, after, input) {
      if (before.outcome !== 'live') return;
      if (after.outcome === 'finish') {
        // Stop before the ping: stop() silences every voice, so the
        // engine and skid must cease before the last 80 ms ring.
        sound.stop();
        sound.play('gate', 8);
        return;
      }
      if (after.outcome === 'timeout') {
        sound.stop();
        return;
      }
      sound.drive(after.v, input.slide && !input.recover);
      if (after.recoveries > before.recoveries) {
        sound.play('recovery');
      } else if (after.next > before.next) {
        sound.play('gate', after.next);
      }
    },
    /**
     * Forward the sound toggle; turning it off already stops voices.
     *
     * @param {boolean} on Whether the shared engine should sound.
     */
    setEnabled(on) {
      sound.setEnabled(on);
    },
    /**
     * Stop every voice at once — pause, reset and results use this.
     */
    stop() {
      sound.stop();
    },
    /**
     * Release the shared instance exactly once.
     */
    dispose() {
      if (disposed) return;
      disposed = true;
      sound.dispose();
    },
  };
}