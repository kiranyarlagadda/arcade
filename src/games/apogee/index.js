/**
 * Apogee shell: mounts the canvas and its polite receipt line inside the
 * host, routes the single input edge from focused Space keydowns and
 * primary pointer taps into the clock, and paints every frame the clock
 * draws. The clock owns all simulation time; this module owns the DOM,
 * the listeners and the frame lifecycle.
 */

import { createClock } from './clock.js';
import { draw, layout, scene } from './render.js';
import { mountSound } from '../../audio/sound.js';

/** Accessible instructions for the canvas, from the cabinet copy. */
const INSTRUCTIONS =
  'Apogee. Tap / Space to wind up. Tap again when the teeth meet. Twelve transfers, three spare seals.';

/**
 * Scoped presentation: a visible focus ring on the host, the canvas as a
 * touch-manipulation block, and the receipt line as a screen-reader-only
 * live region mirroring the canvas HUD.
 */
const STYLE = `
.apogee-host:focus-visible {
  outline: 3px solid #5eead4;
  outline-offset: 2px;
}
.apogee-canvas {
  display: block;
  touch-action: manipulation;
}
@media (prefers-reduced-motion: no-preference) {
  .apogee-canvas.apogee-finished {
    animation: apogee-unroll 240ms ease-out;
  }
}
@keyframes apogee-unroll {
  from { clip-path: inset(0 0 var(--apogee-band) 0); }
  to { clip-path: inset(0); }
}
.apogee-receipt {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}`;

export const meta = {
  title: 'Apogee',
  blurb: 'Time your release to scoop up orbital mail and stick the landing.',
  tags: ['reflex', 'canvas'],
  params: {
    sound: { type: 'boolean', label: 'Sound', default: false },
  },
};

/**
 * Mount the game. container is the box observed for size; element is the
 * focusable host the canvas, receipt line and listeners attach to. Both
 * are the same <arcade-game> node in the real cabinet.
 * @param {{container: HTMLElement, params: object, element: HTMLElement}} parts
 * @returns {{
 *   pause: () => void,
 *   resume: () => void,
 *   restart: () => void,
 *   setParams: (next: object) => void,
 *   dispose: () => void,
 * }}
 */
export function create({ container, params, element }) {
  const host = element;
  let disposed = false;
  let layoutBox = null;
  let ctx = null;

  // The shared score adapter owns every apogee note. It captures keydown
  // and pointerdown on the host for unlock and stays silent until the
  // player opts in through the sound param.
  const sound = mountSound(element, 'apogee', params.sound);

  const style = document.createElement('style');
  style.textContent = STYLE;

  const canvas = document.createElement('canvas');
  canvas.className = 'apogee-canvas';
  canvas.setAttribute('aria-label', INSTRUCTIONS);

  const receipt = document.createElement('p');
  receipt.className = 'apogee-receipt';
  receipt.setAttribute('aria-live', 'polite');
  receipt.setAttribute('aria-atomic', 'true');

  host.append(style, canvas, receipt);
  host.classList.add('apogee-host');

  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }

  const prefersReducedMotion = () => {
    if (typeof window.matchMedia !== 'function') {
      return false;
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    return Boolean(query && query.matches);
  };

  // --- Publish lifecycle ---
  // Public state is idle, running, paused or results: orbit and flight both
  // surface as running. The mount starts idle silently, every later
  // transition dedupes against the published state, and game-ready stays
  // the host's to dispatch. best is this mount's session maximum score,
  // retained across retries and restarts.
  let publicState = 'idle';
  let paused = false;
  let best = 0;
  let resultSent = false;

  const publishState = (next) => {
    if (disposed || publicState === next) {
      return;
    }
    publicState = next;
    host.dispatchEvent(new CustomEvent('game-state', {
      detail: { state: next },
      bubbles: true,
      composed: true,
    }));
  };

  const phaseFor = (phase) => (phase === 'orbit' || phase === 'flight' ? 'running' : phase);

  // The first transition into results of a run snapshots its stats, folds
  // the score into the session best and announces exactly once. The
  // game-state dispatch runs before the game-result dispatch, and either
  // listener may dispose this mount or restart the shift synchronously:
  // the clock's generation guard stops any further frame work, and the
  // result announcement below rechecks the mount and the run before it
  // fires.
  const finish = (current) => {
    resultSent = true;
    best = Math.max(best, current.score);
    publishState('results');
    // That dispatch runs listener code synchronously: a restart clears
    // this run's latch, and disposal ends the mount. Either way the run
    // that just ended announces nothing further.
    if (disposed || !resultSent) {
      return;
    }
    host.dispatchEvent(new CustomEvent('game-result', {
      detail: {
        name: 'apogee',
        mode: 'route',
        stats: {
          score: current.score,
          delivered: current.leg,
          longest: current.longest,
          misses: current.misses,
        },
        best,
      },
      bubbles: true,
      composed: true,
    }));
  };

  const transition = (previous, current) => {
    if (disposed) {
      return;
    }
    if (current.phase === 'results') {
      if (!resultSent) {
        finish(current);
      }
      return;
    }
    // A fresh shift from idle or results re-arms the next result snapshot.
    if (resultSent && (previous.phase === 'idle' || previous.phase === 'results')) {
      resultSent = false;
    }
    publishState(phaseFor(current.phase));
  };

  // One cue per simulation step, derived from the transition alone: a
  // launch leaves the rim, a saddle snag loads the parcel, a banked
  // delivery advances the leg and a spent seal fails the transfer. The
  // opening phases stay silent, and the final cue remains audible through
  // results because only pause, restart and teardown stop the score.
  const cue = (previous, current) => {
    if (previous.phase === 'idle' || previous.phase === 'results') {
      return;
    }
    if (previous.phase === 'orbit' && current.phase === 'flight') {
      sound.play('release');
      return;
    }
    if (current.phase === 'flight' && !previous.loaded && current.loaded) {
      sound.play('pickup');
      return;
    }
    if (current.leg > previous.leg) {
      sound.play('delivery');
      return;
    }
    if (current.misses > previous.misses) {
      sound.play('fail');
    }
  };

  // Replace the text node on each settlement, even consecutive equal stamps.
  const onStep = (previous, current) => {
    if (current.leg > previous.leg || current.misses > previous.misses) {
      receipt.replaceChildren(document.createTextNode(current.receipt));
    } else if (previous.phase === 'results') {
      receipt.replaceChildren();
    }
    if (previous.phase !== current.phase) {
      canvas.classList.toggle('apogee-finished', current.phase === 'results');
    }
    cue(previous, current);
    transition(previous, current);
  };

  const paint = () => {
    if (disposed) {
      return;
    }
    const snapshot = clock.read();
    const frame = scene(snapshot, prefersReducedMotion(), Boolean(layoutBox && layoutBox.compact));
    if (layoutBox) {
      draw(ctx, layoutBox, frame);
    }
  };

  const clock = createClock(onStep, paint);

  const resize = (width, height) => {
    if (disposed) {
      return;
    }
    const box = layout(width, height, window.devicePixelRatio || 1);
    // Zero (or non-positive) boxes are skipped.
    if (!box) {
      return;
    }
    layoutBox = box;
    canvas.style.width = `${box.w}px`;
    canvas.style.height = `${box.h}px`;
    // Reveal the terminal receipt without keeping the simulation awake.
    canvas.style.setProperty('--apogee-band', `${box.offsetY + 48 * box.scale}px`);
    canvas.width = box.backing.width;
    canvas.height = box.backing.height;
    paint();
  };

  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
      if (disposed) {
        return;
      }
      for (const entry of entries) {
        resize(entry.contentRect.width, entry.contentRect.height);
      }
    })
    : null;
  if (observer) {
    observer.observe(container);
  }

  const onKey = (event) => {
    if (disposed) {
      return;
    }
    if (event.key !== ' ' || event.repeat) {
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }
    if (event.target !== host || document.activeElement !== host) {
      return;
    }
    event.preventDefault();
    clock.queue();
  };

  const onPointer = (event) => {
    if (disposed) {
      return;
    }
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    event.preventDefault();
    host.focus({ preventScroll: true });
    clock.queue();
  };

  host.addEventListener('keydown', onKey);
  canvas.addEventListener('pointerdown', onPointer);

  // Pause freezes active play once: the clock cancels its frame and clears
  // the queued edge, and the latch makes a second call dedupe.
  const pause = () => {
    if (disposed || paused || publicState !== 'running') {
      return;
    }
    paused = true;
    sound.stop();
    clock.pause();
    publishState('paused');
  };

  // Resume lifts the latch and resets the clock's baseline, so no
  // suspended time is folded. A restart while paused leaves the shift
  // idle, so the published state follows the rules phase.
  const resume = () => {
    if (disposed || !paused) {
      return;
    }
    paused = false;
    clock.resume();
    publishState(phaseFor(clock.read().phase));
  };

  // Restart clears the shift to idle even under a held host pause; the
  // clock keeps its pause latch, so input stays blocked until resume.
  const restart = () => {
    if (disposed) {
      return;
    }
    // Ending the run disarms its result latch, so a result announcement
    // already in flight from the results dispatch goes quiet.
    resultSent = false;
    sound.stop();
    clock.restart();
    canvas.classList.remove('apogee-finished');
    receipt.textContent = '';
    publishState('idle');
    paint();
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    host.removeEventListener('keydown', onKey);
    canvas.removeEventListener('pointerdown', onPointer);
    if (observer) {
      observer.disconnect();
    }
    clock.dispose();
    sound.dispose();
    style.remove();
    canvas.remove();
    receipt.remove();
    host.classList.remove('apogee-host');
  };

  // A live param change only retunes the score; the shift keeps running.
  const setParams = (next) => {
    if (disposed) {
      return;
    }
    sound.setEnabled(next.sound);
  };

  // The idle frame is painted immediately, before any observed box arrives.
  paint();

  return { pause, resume, restart, setParams, dispose };
}