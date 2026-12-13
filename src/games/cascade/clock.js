// The fixed-step driver behind the well: one requestAnimationFrame at a
// time, ten milliseconds of game time per tick, and one paint per frame with
// the leftover fraction so the renderer can interpolate between ticks. The
// browser's frame callback is the only clock source — no timer of any kind is
// owned here — and a frame that arrives late is clamped, never allowed to
// charge more than a tenth of a second of catch-up.
//
// The first callback after a start only establishes the baseline: the moment
// the run began is not game time. Every later frame adds clamp(now − last, 0,
// 100) milliseconds to a remainder, spends ten per tick, and paints once with
// remainder / 10 — the fraction of the next tick already elapsed. Stop wipes
// the baseline and the remainder, so a pause charges no hidden time and a
// restart begins from a clean slate.
//
// A generation counter rides every scheduled frame. Stop, start and dispose
// all bump it, so a callback that fires after the clock moved on — a stale
// frame the browser still delivers, or one whose tick stopped the clock
// mid-catch-up — sees its generation go stale and returns without ticking,
// painting or rescheduling. The check runs after every tick and again before
// rescheduling, which is what lets a stop inside a callback abort the rest of
// the catch-up and keeps at most one frame pending.

// One game tick is ten milliseconds; a frame may never charge more than a
// hundred, so a stalled tab resumes with at most ten ticks of catch-up.
const TICK_MS = 10;
const MAX_FRAME_MS = 100;

/**
 * Build a fixed-step clock. The tick callback runs once per ten milliseconds
 * of game time; the paint callback runs once per frame with the fraction of
 * the next tick already elapsed. At most one requestAnimationFrame is ever
 * pending. start arms the clock — any frame still pending is cancelled and
 * the baseline and remainder reset, so the first callback establishes the
 * baseline instead of charging the gap. stop disarms the clock and clears the
 * baseline and the remainder. dispose stops for good.
 * @param {() => void} tick called once per ten-millisecond step
 * @param {(fraction: number) => void} paint called once per frame
 * @returns {{ start: () => void, stop: () => void, dispose: () => void }}
 */
export function createClock(tick, paint) {
  // Every scheduled frame carries the generation it was armed under; the
  // clock's current generation is compared against it before any work.
  let generation = 0;
  // The id of the pending requestAnimationFrame, or null when none is armed.
  let pending = null;
  // The timestamp of the last frame, or null until the first callback after
  // a start establishes the baseline.
  let baseline = null;
  // Milliseconds accumulated but not yet spent on ticks.
  let remainder = 0;

  /**
   * One frame. A stale generation does nothing at all; a fresh one clears the
   * pending slot, establishes the baseline on the first callback, then spends
   * whole ticks off the clamped delta and paints the remainder's fraction.
   * @param {number} now the frame timestamp
   * @param {number} gen the generation this frame was armed under
   */
  function frame(now, gen) {
    if (gen !== generation) return;
    pending = null;
    if (baseline === null) {
      baseline = now;
      schedule(gen);
      return;
    }
    const delta = Math.min(Math.max(now - baseline, 0), MAX_FRAME_MS);
    baseline = now;
    remainder += delta;
    while (remainder >= TICK_MS) {
      remainder -= TICK_MS;
      tick();
      // A stop inside the tick aborts the rest of the catch-up.
      if (gen !== generation) return;
    }
    paint(remainder / TICK_MS);
    // A stop inside the paint leaves nothing to reschedule.
    if (gen !== generation) return;
    schedule(gen);
  }

  /** Arm the next frame under the given generation. */
  function schedule(gen) {
    pending = requestAnimationFrame((now) => frame(now, gen));
  }

  /**
   * Arm the clock: cancel any frame still pending, reset the baseline and the
   * remainder, and schedule one fresh frame whose first callback establishes
   * the baseline.
   */
  function start() {
    generation += 1;
    baseline = null;
    remainder = 0;
    if (pending !== null) {
      cancelAnimationFrame(pending);
      pending = null;
    }
    schedule(generation);
  }

  /**
   * Disarm the clock: cancel the pending frame and clear the baseline and the
   * remainder, so no hidden time is charged across the pause.
   */
  function stop() {
    generation += 1;
    baseline = null;
    remainder = 0;
    if (pending !== null) {
      cancelAnimationFrame(pending);
      pending = null;
    }
  }

  /** Stop for good; the clock never runs again. */
  function dispose() {
    stop();
  }

  return { start, stop, dispose };
}