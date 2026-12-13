// Cascade effects and records: the thin layer between the simulation and
// the shared sound module, plus the per-key best-score ledger.
//
// The host feeds observe() one simulation tick at a time — pairs of run
// states straight from the reducer, never rendered frames. The pieces and
// seams counters are the unique signals: pieces rising is one lock, seams
// rising is one completed batch and sounds its wave once. The first
// transition into over plays after any lock riding the same tick, persists
// the run's best under the run's own record, and hands back the result
// detail; every other tick returns null.
//
// Sound is wholly delegated. One mountSound call per mount owns the synth,
// the capture listeners and the gesture unlock, and mute, stop and dispose
// pass straight through; no cue ever runs outside a guard, so a denied or
// missing audio context can never disturb scoring or the result dispatch.
//
// Records live under arcade.cascade.v1.<pace>.<seed>, one key per run, read
// as validated nonnegative integers and written with the max of the stored
// value, the session memory and the completed run. The pace and seed always
// come from the run that just ended — the state carries them normalized —
// never from the mount's possibly stale params. Storage access and writes
// are caught throughout; a storage that throws degrades to the session Map
// and nothing else, and records never mix across keys.

import { mountSound } from '../../audio/sound.js';
import { normalize } from './rules.js';

// Session memory behind a storage that refuses: best scores by record key,
// kept for the lifetime of the page so a denied storage still remembers.
const session = new Map();

/** The record key one normalized run keeps its best under. */
function recordKey({ pace, seed }) {
  return `arcade.cascade.v1.${pace}.${seed}`;
}

/** The stored best of one key, or null when absent or not a valid score. */
function storedBest(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

/** Persist one best under its key; a storage that refuses is caught here. */
function persistBest(key, best) {
  try {
    window.localStorage.setItem(key, String(best));
  } catch { /* The session memory already holds it. */ }
}

/**
 * Build one mount's effects over its shared sound handle. The mount calls
 * mountSound exactly once with its own opt-in, hands every cue, mute, stop
 * and disposal to that handle, and keeps its records per key.
 * @param {EventTarget} element the host element the shared listeners unlock on
 * @param {{ pace?: string, seed?: number, sound?: boolean }} [params]
 * @returns {{
 *   observe: (before: object, after: object) => { score: number, best: number } | null,
 *   readBest: (pace: string, seed: number) => number,
 *   setEnabled: (enabled: boolean) => void,
 *   stop: () => void,
 *   dispose: () => void,
 * }}
 */
export function createEffects(element, params = {}) {
  const sound = mountSound(element, 'cascade', params.sound);

  /** One cue, guarded so denied audio never disturbs the run. */
  function cue(name, wave) {
    try {
      sound.play(name, wave);
    } catch { /* Optional API, blocked by some embeds. */ }
  }

  return {
    /**
     * Compare two consecutive run states. A rise in pieces sounds the lock,
     * a rise in seams sounds the batch's wave once, and the first transition
     * into over sounds over after any lock on the tick, then records the
     * completed run under the pace and seed the run itself carries and
     * returns the result detail. Repeated over ticks stay silent.
     * @param {object} before the previous run state
     * @param {object} after the next run state
     * @returns {{ score: number, best: number } | null} the result on the
     *   first transition into over, null on every other tick
     */
    observe(before, after) {
      if (after.pieces > before.pieces) cue('lock');
      if (after.seams > before.seams) cue('fracture', after.wave);
      if (before.phase !== 'over' && after.phase === 'over') {
        cue('over');
        const run = normalize(after);
        const key = recordKey(run);
        const stored = storedBest(key);
        const remembered = session.get(key) ?? 0;
        const best = Math.max(stored ?? 0, remembered, after.score);
        session.set(key, best);
        persistBest(key, best);
        return { score: after.score, best };
      }
      return null;
    },

    /**
     * The best recorded for one run's normalized pace and seed: the stored
     * value when it validates, never below the session memory.
     * @param {string} pace
     * @param {number} seed
     * @returns {number}
     */
    readBest(pace, seed) {
      const key = recordKey(normalize({ pace, seed }));
      const stored = storedBest(key);
      return Math.max(stored ?? 0, session.get(key) ?? 0);
    },

    /** Mute or unmute through the shared handle; nothing remounts. */
    setEnabled(enabled) {
      sound.setEnabled(enabled);
    },

    /** Silence whatever is sounding through the shared handle. */
    stop() {
      sound.stop();
    },

    /** Tear the mount down: the shared handle releases its listeners. */
    dispose() {
      sound.dispose();
    },
  };
}