/**
 * Apogee simulation clock: owns the fixed-timestep accumulator, the single
 * queued input edge and the frame lifecycle. Input binding, host events and
 * sound stay outside this module; it only spends simulation time.
 */

import { initial, step } from './rules.js';

/** Credit units that make up one 1/60 s tick. */
const TICK_CREDIT = 1000;
/** Credit units folded per millisecond of elapsed time. */
const CREDIT_PER_MS = 60;
/** Elapsed milliseconds one frame may fold into credit. */
const MAX_ELAPSED_MS = 100;
/** Slack so float timestamps never skip or strand a tick. */
const TOLERANCE = 1e-7;

/**
 * @typedef {import('./rules.js').State} State
 */

/**
 * Create the clock. onStep fires after every tick with the state before and
 * after it; onDraw fires once per delivered frame. The clock starts idle
 * with no frame scheduled and stays inert until an edge wakes it.
 * @param {(previous: State, current: State) => void} onStep
 * @param {() => void} onDraw
 */
export function createClock(onStep, onDraw) {
  let current = initial();
  let pending = false;
  let credit = 0;
  // Time baseline in ms; null means the next frame folds zero elapsed time.
  let last = null;
  let paused = false;
  let frameHandle = null;
  let generation = 0;
  let disposed = false;

  const schedule = () => {
    if (disposed || paused || frameHandle !== null) {
      return;
    }
    const born = generation;
    frameHandle = requestAnimationFrame((now) => {
      if (disposed || born !== generation) {
        return;
      }
      runFrame(now);
    });
  };

  const cancelFrame = () => {
    if (frameHandle !== null) {
      cancelAnimationFrame(frameHandle);
      frameHandle = null;
    }
  };

  function runFrame(now) {
    // Clear the pending frame handle on callback entry.
    frameHandle = null;
    if (disposed || paused) {
      return;
    }
    const born = generation;

    if (last === null) {
      // Wake or baseline frame: set the epoch and fold zero elapsed time.
      last = now;
      credit = 0;
      if (pending) {
        const edge = pending;
        pending = false;
        const previous = current;
        current = step(previous, edge);
        onStep(previous, current);
        if (disposed || born !== generation) {
          return;
        }
      }
    } else {
      const elapsed = Math.min(Math.max(now - last, 0), MAX_ELAPSED_MS);
      credit += elapsed * CREDIT_PER_MS;
      last = now;
    }

    while (credit + TOLERANCE >= TICK_CREDIT) {
      if (disposed || paused || born !== generation) {
        return;
      }
      credit -= TICK_CREDIT;
      if (credit < TOLERANCE) {
        // Floor the tiny negative residue left by float timestamps.
        credit = 0;
      }
      const edge = pending;
      pending = false;
      const previous = current;
      current = step(previous, edge);
      onStep(previous, current);
      if (disposed || born !== generation) {
        return;
      }
      if (current.phase === 'results') {
        // A result clears credit, baseline and edge; nothing more runs.
        credit = 0;
        last = null;
        pending = false;
        break;
      }
    }

    onDraw();
    if (disposed || born !== generation) {
      return;
    }
    if (!paused && (current.phase === 'orbit' || current.phase === 'flight')) {
      schedule();
    }
  }

  return {
    /**
     * Queue one edge. Only idle, results and orbit accept it while running;
     * idle and results also schedule the wake frame that spends it.
     */
    queue() {
      if (disposed || paused) {
        return;
      }
      const phase = current.phase;
      if (phase !== 'idle' && phase !== 'results' && phase !== 'orbit') {
        return;
      }
      pending = true;
      if (phase === 'idle' || phase === 'results') {
        schedule();
      }
    },
    pause() {
      if (disposed || paused) {
        return;
      }
      paused = true;
      generation += 1;
      cancelFrame();
      credit = 0;
      last = null;
      pending = false;
    },
    resume() {
      if (disposed || !paused) {
        return;
      }
      paused = false;
      // The baseline is already clear, so the next frame folds zero elapsed.
      schedule();
    },
    restart() {
      if (disposed) {
        return;
      }
      generation += 1;
      current = initial();
      credit = 0;
      last = null;
      pending = false;
      cancelFrame();
      // The pause state is preserved; idle schedules no frame until input.
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      generation += 1;
      cancelFrame();
      credit = 0;
      last = null;
      pending = false;
    },
    /**
     * The current immutable snapshot: the machine state plus the clock's
     * queued-edge and pause flags.
     * @returns {State & {pending: boolean, paused: boolean}}
     */
    read() {
      return Object.freeze({ ...current, pending, paused });
    },
  };
}