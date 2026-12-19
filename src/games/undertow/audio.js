/**
 * The shared-cue adapter for Undertow. One bound instance per game owns
 * the single mounted sound handle, names the cues every committed wet
 * stroke earned in play order, and forwards the enable, unlock, stop and
 * dispose controls to that instance. No private synth lives here and the
 * shared engine is never edited: a disabled engine stays silent inside it
 * while it still receives the play calls.
 */

import { mountSound } from '../../audio/sound.js';
import { chart, species } from './charts.js';

/**
 * Names the cues one committed stroke earned, in play order. Only a wet
 * record exactly one tick older than the next is read, so launches,
 * repaints and repeated receipts earn nothing. The pulse leads when the
 * stroke lands on the forecast's tick with the destination at depth two
 * or deeper — clamped pushes still count — then one species cue for every
 * newly set mask bit, then loss for a drown or bank for a receipt or a
 * completed expedition.
 * @param {import('./rules.js').State} before
 * @param {import('./rules.js').State} after
 * @returns {string[]} the cue names in play order, empty when nothing fired
 */
export function cueNames(before, after) {
  if (before.phase !== 'wet' || after.tick !== before.tick + 1) return [];
  const names = [];
  const { dive } = after;
  if (after.y >= 2 && after.tick % chart(dive)[1] === 0) names.push('pulse');
  const gained = after.taken & ~before.taken;
  const cells = chart(dive)[3];
  for (let slot = 0; slot < cells.length; slot += 1) {
    if (gained & (1 << slot)) {
      const cue = species(Number(cells[slot][1]));
      if (cue) names.push(cue[0]);
    }
  }
  if (after.phase === 'lost') names.push('loss');
  else if (after.phase === 'receipt' || after.phase === 'complete') names.push('bank');
  return names;
}

/**
 * Binds one game instance to the shared sound engine: the engine is
 * mounted exactly once per instance with the params' sound flag, every
 * transition plays its named cues once each in order, and the controls
 * forward to that instance. Dispose is guarded, so a second call is inert.
 * @param {Element} element the arcade element the shared engine listens on
 * @param {{ sound: boolean }} params the game params carrying the sound flag
 * @returns {{ transition: (before: import('./rules.js').State, after: import('./rules.js').State) => void, setEnabled: (on: boolean) => void, unlock: () => void, stop: () => void, dispose: () => void }}
 */
export function bindAudio(element, params) {
  const sound = mountSound(element, 'undertow', params.sound);
  let disposed = false;
  return {
    /** Plays every cue the transition earned, once each, in order. */
    transition(before, after) {
      for (const name of cueNames(before, after)) sound.play(name);
    },
    setEnabled(on) {
      sound.setEnabled(on);
    },
    unlock() {
      sound.unlock();
    },
    stop() {
      sound.stop();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      sound.dispose();
    },
  };
}