/**
 * The simulation clock for Undertow: one session per game instance owns the
 * wet record, the single animation-frame accumulator and the two
 * independent freeze flags. Frames credit at most 100 ms each, a tick costs
 * 600 ms, and every discrete change publishes synchronously with the
 * committed stroke riding along as a fourth argument for the animation
 * ticket. No drawing, storage or host events live here.
 */

import { initial, launch, step } from './rules.js';

/** One stroke tick costs this many milliseconds of accumulated frame time. */
const TICK_MS = 600;

/** A single frame never credits more than this many milliseconds. */
const MAX_FRAME_MS = 100;

/**
 * Creates one session. read() supplies the stroke for every tick after the
 * launch, clear() drops the physical controls whenever the session freezes
 * or the phase changes, publish(previous, next, status, stroke?) reports
 * every discrete change, and the optional paint(elapsedMs) receives the
 * accumulator remainder on each wet frame.
 * @param {{ read: () => string, clear: () => void, publish: (previous: import('./rules.js').State, next: import('./rules.js').State, status: 'idle' | 'running' | 'paused' | 'results', stroke?: string) => void, paint?: (elapsedMs: number) => void }} handlers
 * @returns {{ frozen: () => boolean, getState: () => import('./rules.js').State, status: () => 'idle' | 'running' | 'paused' | 'results', pressDown: () => boolean, canSwim: () => boolean, pause: () => void, resume: () => void, togglePause: () => void, restart: () => void, dispose: () => void }}
 */
export function createSession({ read, clear, publish, paint }) {
  /** @type {import('./rules.js').State} */
  let state = initial();
  /** Host suspension, kept independent of the manual freeze flag. */
  let suspended = false;
  /** The manual freeze flag toggled by P or the Pause key. */
  let manual = false;
  /** Accumulator remainder: milliseconds already paid into the current tick. */
  let credit = 0;
  /** Timestamp of the last credited frame, from performance.now(). */
  let previous = 0;
  /** Bumped to retire stale frame callbacks after a reset or a dispose. */
  let generation = 0;
  /** The one pending animation-frame handle, null when nothing is scheduled. */
  let frame = null;
  let disposed = false;

  /**
   * The effective status: deck and receipt are idle, a wet record is
   * running unless either freeze flag is set, and a lost or complete
   * expedition is results.
   * @returns {'idle' | 'running' | 'paused' | 'results'}
   */
  const status = () => {
    if (state.phase === 'wet') return suspended || manual ? 'paused' : 'running';
    if (state.phase === 'deck' || state.phase === 'receipt') return 'idle';
    return 'results';
  };

  const cancelFrame = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };

  /**
   * Schedules the one pending frame while the record is wet and neither
   * freeze flag is set. Every callback captures the generation it was
   * scheduled under and turns inert once the generation moves on.
   */
  const sync = () => {
    if (disposed || frame !== null) return;
    if (state.phase !== 'wet' || suspended || manual) return;
    const scheduled = generation;
    frame = requestAnimationFrame(() => {
      if (scheduled !== generation) return;
      frame = null;
      if (state.phase !== 'wet') return;
      const now = performance.now();
      credit += Math.min(Math.max(now - previous, 0), MAX_FRAME_MS);
      previous = now;
      if (credit >= TICK_MS) {
        credit -= TICK_MS;
        const before = state;
        const stroke = state.tick === 0 ? 'D' : read();
        state = step(state, stroke);
        if (state.phase !== 'wet') clear();
        publish(before, state, status(), stroke);
        // A listener may have reset the game synchronously during publish.
        if (scheduled !== generation) return;
      }
      if (paint && state.phase === 'wet') paint(credit);
      sync();
    });
  };

  /**
   * Seeds the clock from performance.now() and reschedules whenever the
   * record is wet and neither flag is set. Called by every operation that
   * may have unblocked the session.
   */
  const wake = () => {
    if (disposed) return;
    if (state.phase === 'wet' && !suspended && !manual) previous = performance.now();
    sync();
  };

  /**
   * Attempts the launch with a fresh Down press. Returns false while the
   * session is suspended, already wet or the expedition is over. A
   * committed launch replaces the record with a fresh wet dive from deck or
   * receipt, clears the manual flag and the controls, zeroes the
   * accumulator and seeds the clock.
   * @returns {boolean}
   */
  const pressDown = () => {
    if (disposed || suspended) return false;
    if (state.phase === 'wet') return false;
    if (state.phase === 'lost' || state.phase === 'complete') return false;
    const before = state;
    generation += 1;
    cancelFrame();
    manual = false;
    credit = 0;
    state = launch(state);
    clear();
    publish(before, state, status());
    wake();
    return true;
  };

  /**
   * Reports whether ordinary strokes are allowed: the record must be wet
   * and neither freeze flag may be set.
   * @returns {boolean}
   */
  const canSwim = () => !disposed && state.phase === 'wet' && !suspended && !manual;

  /**
   * Suspends the session for the host, cancels the pending frame and clears
   * the controls. The manual flag is left alone, so the session stays
   * frozen until both are lifted.
   */
  const pause = () => {
    if (disposed || suspended) return;
    const before = status();
    suspended = true;
    generation++;
    cancelFrame();
    clear();
    const after = status();
    if (after !== before) publish(state, state, after);
  };

  /**
   * Lifts the host suspension. The session only runs again once the manual
   * flag is clear too, and the clock is seeded the moment it does.
   */
  const resume = () => {
    if (disposed || !suspended) return;
    const before = status();
    suspended = false;
    const after = status();
    if (after !== before) publish(state, state, after);
    wake();
  };

  /**
   * Toggles the manual freeze. Freezing cancels the pending frame and
   * clears the controls; unfreezing reseeds the clock and reschedules.
   */
  const togglePause = () => {
    if (disposed) return;
    const before = status();
    if (state.phase !== 'wet') return;
    manual = !manual;
    if (manual) {
      generation++;
      cancelFrame();
      clear();
    }
    const after = status();
    if (after !== before) publish(state, state, after);
    if (!manual) wake();
  };

  /**
   * Clears the manual flag only and returns the expedition to the deck
   * record: a fresh tank, zeroed accumulator and retired frame callbacks.
   * A receipt is never resumed, and the host suspension is left alone.
   */
  const restart = () => {
    if (disposed) return;
    const before = state;
    generation += 1;
    cancelFrame();
    manual = false;
    credit = 0;
    state = initial();
    clear();
    publish(before, state, status());
  };

  /** Cancels the pending frame and retires every stale callback. */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    generation += 1;
    cancelFrame();
  };

  return {
    getState: () => state,
    frozen: () => suspended || manual,
    status,
    pressDown,
    canSwim,
    pause,
    resume,
    togglePause,
    restart,
    dispose,
  };
}