/**
 * The Undertow cartridge entry. One instance per <arcade-game> element
 * composes the mounted view, the physical input, the wet-record session
 * and the shared-cue audio adapter: every committed change renders the
 * view with its stroke, plays the cues that stroke earned, reports the
 * status to the host, and the lifecycle controls forward to the shared
 * engine. Dispose is idempotent and retires every owned resource.
 */

import { bindAudio } from './audio.js';
import { bindInput } from './input.js';
import { mountView } from './render.js';
import { createSession } from './session.js';

/** The selector copy and declared params the host reads. */
export const meta = {
  title: 'Undertow',
  blurb: 'I dive for living lights and gamble my last breath on one more catch.',
  tags: ['survival', 'canvas'],
  params: {
    sound: { type: 'boolean', label: 'Sound', default: false },
  },
};

/** The storage key for the guarded best record. */
const BEST_KEY = 'arcade.undertow.best.v1';

/** The memory fallback for hosts that block storage. */
let fallbackBest = 0;

/**
 * Creates one game instance inside the host element. The shared engine
 * is mounted once per instance from the params' sound flag; the session's
 * publish hook drives the view, the cue adapter and the host events, and
 * the returned controls separate host suspension from the manual pause.
 * @param {{ container: HTMLElement, params: { sound: boolean }, element: HTMLElement }} host
 * @returns {{ resize: (w: number, h: number) => void, pause: () => void, resume: () => void, restart: () => void, dispose: () => void }}
 */
export function create({ container, params, element }) {
  const view = mountView(container);
  const audio = bindAudio(element, params);
  let disposed = false;
  let soundOn = params.sound === true;
  let lastStatus = null;
  let resultSent = false;

  /**
   * Reads the guarded best record, falling back to memory when the host
   * blocks storage.
   * @returns {number}
   */
  const readBest = () => {
    try {
      const stored = Number.parseInt(globalThis.localStorage.getItem(BEST_KEY) ?? '', 10);
      return Number.isFinite(stored) && stored > 0 ? stored : 0;
    } catch {
      return fallbackBest;
    }
  };

  /**
   * Writes the best record under both the storage key and the memory
   * fallback.
   * @param {number} value
   */
  const writeBest = (value) => {
    fallbackBest = Math.max(fallbackBest, value);
    try {
      globalThis.localStorage.setItem(BEST_KEY, String(value));
    } catch {
      // Blocked storage keeps the memory fallback.
    }
  };

  /**
   * Reports one committed change: the view renders the record with its
   * stroke, the adapter plays the cues the stroke earned, a status
   * transition publishes to the host and falls silent on a pause, and
   * one ending reports its result exactly once.
   * @param {import('./rules.js').State} before
   * @param {import('./rules.js').State} after
   * @param {'idle' | 'running' | 'paused' | 'results'} status
   * @param {string} [stroke]
   */
  const publish = (before, after, status, stroke) => {
    if (disposed) return;
    view.render(after, stroke);
    audio.transition(before, after);
    if (status !== lastStatus) {
      lastStatus = status;
      element.dispatchEvent(
        new CustomEvent('game-state', { detail: { state: status }, bubbles: true, composed: true }),
      );
      if (status === 'paused') audio.stop();
    }
    if (status === 'results' && !resultSent) {
      resultSent = true;
      const best = Math.max(readBest(), after.bank);
      writeBest(best);
      element.dispatchEvent(
        new CustomEvent('game-result', {
          detail: {
            name: 'undertow',
            mode: 'expedition',
            stats: {
              score: after.bank,
              landed: after.landed,
              returns: after.returns,
              outcome: after.phase,
            },
            best,
          },
          bubbles: true,
          composed: true,
        }),
      );
    }
  };

  const session = createSession({
    read: () => input.take(),
    clear: () => input.clear(),
    publish,
    paint: () => {
      if (!disposed) view.render(session.getState());
    },
  });

  const input = bindInput(element, view.pad, {
    pressDown: () => session.pressDown(),
    canSwim: () => session.canSwim(),
  });

  const restart = () => {
    if (disposed) return;
    resultSent = false;
    session.restart();
  };

  /**
   * P or Pause toggles the manual freeze, M toggles the sound and an
   * enabling toggle unlocks from the same gesture, and Enter from a
   * finished expedition resets to the deck — never while a pad button
   * owns the native activation.
   * @param {KeyboardEvent} event
   */
  const onKey = (event) => {
    if (disposed || event.repeat) return;
    if (event.code === 'KeyP' || event.code === 'Pause') {
      session.togglePause();
    } else if (event.code === 'KeyM') {
      soundOn = !soundOn;
      audio.setEnabled(soundOn);
      if (soundOn) audio.unlock();
    } else if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      if (event.target instanceof Element && event.target.closest('button')) return;
      const { phase } = session.getState();
      if (phase === 'lost' || phase === 'complete') restart();
    }
  };
  element.addEventListener('keydown', onKey);

  const observer =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          if (disposed) return;
          const { width, height } = entries[entries.length - 1].contentRect;
          view.resize(width, height, globalThis.devicePixelRatio ?? 1);
        })
      : null;
  if (observer) observer.observe(container);

  const fit = (w, h) => {
    if (!disposed) view.resize(w, h, globalThis.devicePixelRatio ?? 1);
  };
  const rect = element.getBoundingClientRect();
  fit(rect.width, rect.height);

  /**
   * Cancels the pending frame, releases every capture, removes the
   * listeners and owned DOM, disconnects the observer and closes the
   * audio. Safe to call twice.
   */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    element.removeEventListener('keydown', onKey);
    if (observer) observer.disconnect();
    session.dispose();
    input.dispose();
    view.dispose();
    audio.dispose();
  };

  return {
    resize: fit,
    pause: () => session.pause(),
    resume: () => session.resume(),
    restart,
    dispose,
  };
}