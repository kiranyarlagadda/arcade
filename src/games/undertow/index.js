/**
 * The Undertow cartridge entry. One instance per <arcade-game> element
 * composes the mounted view, the physical input, the wet-record session
 * and the shared-cue audio adapter: every committed change renders the
 * view with its stroke, plays the cues that stroke earned, reports the
 * status to the host and tucks the replay control away until the next
 * ending. The best record stays private to this module behind a guarded
 * store, one ending reports its result exactly once, and the lifecycle
 * controls keep host suspension separate from the manual pause. Dispose
 * is idempotent and retires every owned resource.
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

/** Scoped styling for the cartridge's own speaker and replay controls. */
const CONTROLS_CSS = `
.undertow-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.undertow-control {
  font: inherit;
  font-weight: 700;
  color: #eef1f8;
  background: #102940;
  border: 2px solid #5eead4;
  border-radius: 8px;
  padding: 0 6px;
  min-height: 44px;
  min-width: 44px;
  cursor: pointer;
}
.undertow-control:active {
  background: #04050a;
  border-color: #ffb454;
}
.undertow-control:focus-visible {
  outline: 2px solid #ffb454;
  outline-offset: 2px;
}
.undertow-speaker[aria-pressed='true'] {
  color: #ffb454;
  border-color: #ffb454;
}
`;

let styleEl = null;
let styleRefs = 0;

/**
 * Creates one game instance inside the host element. The shared engine
 * is mounted once per instance from the params' sound flag; the session's
 * publish hook drives the view, the cue adapter, the replay control and
 * the host events, and the returned controls separate host suspension
 * from the manual pause. setParams applies the sound boolean without
 * relaunching.
 * @param {{ container: HTMLElement, params: { sound: boolean }, element: HTMLElement }} host
 * @returns {{ resize: (w: number, h: number) => void, pause: () => void, resume: () => void, restart: () => void, setParams: (next: { sound?: boolean }) => void, dispose: () => void }}
 */
export function create({ container, params, element }) {
  const view = mountView(container);
  const audio = bindAudio(element, params);
  let disposed = false;
  let soundOn = params.sound === true;
  let lastStatus = null;
  let resultSent = false;
  let frozen = false;

  /**
   * Reads the guarded best record, falling back to memory when the host
   * blocks storage.
   * @returns {number}
   */
  const readBest = () => {
    try {
      const stored = Number(globalThis.localStorage.getItem(BEST_KEY));
      return Number.isFinite(stored) ? Math.max(fallbackBest, stored) : fallbackBest;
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

  // The cartridge's own controls: a speaker toggle that is always
  // reachable and a replay button that only the results screen shows.
  styleRefs += 1;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.textContent = CONTROLS_CSS;
    document.head.append(styleEl);
  }

  const actions = document.createElement('div');
  actions.className = 'undertow-actions';

  const speaker = document.createElement('button');
  speaker.type = 'button';
  speaker.className = 'undertow-control undertow-speaker';
  speaker.setAttribute('aria-label', 'Sound');
  speaker.textContent = 'Sound';

  const replay = document.createElement('button');
  replay.type = 'button';
  replay.className = 'undertow-control undertow-replay';
  replay.textContent = 'Replay';
  replay.hidden = true;

  actions.append(speaker, replay);
  view.controls.append(actions);

  /** Reflects the sound state on the cartridge and its speaker. */
  const reflectSound = () => {
    element.setAttribute('data-sound', soundOn ? 'true' : 'false');
    speaker.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
  };
  reflectSound();

  /**
   * Applies the sound boolean immediately, without relaunching.
   * @param {boolean} on
   */
  const applySound = (on) => {
    soundOn = on;
    audio.setEnabled(on && !frozen);
    reflectSound();
  };

  /** Toggles the sound and unlocks from the same enabling gesture. */
  const toggleSound = () => {
    if (frozen) return;
    const next = !soundOn;
    applySound(next);
    if (next) audio.unlock();
  };

  // Host suspension can also interrupt a bank cue on the idle receipt.
  const syncFreeze = () => {
    if (disposed || frozen === session.frozen()) return;
    frozen = session.frozen();
    if (frozen) audio.stop();
    audio.setEnabled(soundOn && !frozen);
    speaker.disabled = replay.disabled = frozen;
    for (const key of view.pad.children) key.disabled = frozen;
  };

  /**
   * Reports one committed change: the view renders the record with its
   * stroke, the adapter plays the cues the stroke earned, the replay
   * control waits for an ending, a status transition publishes to the
   * host and falls silent on a pause, and one ending reports its result
   * exactly once after the results state.
   * @param {import('./rules.js').State} before
   * @param {import('./rules.js').State} after
   * @param {'idle' | 'running' | 'paused' | 'results'} status
   * @param {string} [stroke]
   */
  const publish = (before, after, status, stroke) => {
    if (disposed) return;
    syncFreeze();
    view.render(after, stroke, status === 'paused');
    audio.transition(before, after);
    replay.hidden = !(after.phase === 'lost' || after.phase === 'complete');
    if (status !== lastStatus) {
      lastStatus = status;
      element.dispatchEvent(
        new CustomEvent('game-state', { detail: { state: status }, bubbles: true, composed: true }),
      );
    }
    if (status === 'results' && !resultSent) {
      resultSent = true;
      const haul = Number.isFinite(after.bank) && after.bank >= 0 ? after.bank : 0;
      const best = Math.max(readBest(), haul);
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
      if (!disposed) view.draw();
    },
  });

  const input = bindInput(element, view.pad, {
    pressDown: () => session.pressDown(),
    canSwim: () => session.canSwim(),
  });

  /**
   * Clears the expedition and the manual pause back to the deck, silences
   * any tail and lets the next ending report again.
   */
  const restart = () => {
    if (disposed) return;
    resultSent = false;
    audio.stop();
    session.restart();
  };

  const onSpeaker = (event) => {
    if (disposed) return;
    toggleSound();
    // Return pointer users to the dive while keeping keyboard focus on Sound.
    if (event.detail > 0) element.focus({ preventScroll: true });
  };
  const onReplay = () => {
    if (disposed) return;
    restart();
  };
  speaker.addEventListener('click', onSpeaker);
  replay.addEventListener('click', onReplay);

  /**
   * P or Pause toggles the manual freeze, M or the speaker toggles the
   * sound and an enabling toggle unlocks from the same gesture, and
   * Enter or Replay from a finished expedition resets to the deck —
   * never while a native button owns the keyboard.
   * @param {KeyboardEvent} event
   */
  const onKey = (event) => {
    if (disposed || event.repeat || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (event.target instanceof Element && event.target.closest('button')) return;
    if (event.code === 'KeyP' || event.code === 'Pause') {
      session.togglePause();
    } else if (event.code === 'KeyM') {
      toggleSound();
    } else if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      const { phase } = session.getState();
      if (!frozen && (phase === 'lost' || phase === 'complete')) restart();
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
  const rect = container.getBoundingClientRect();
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
    speaker.removeEventListener('click', onSpeaker);
    replay.removeEventListener('click', onReplay);
    if (observer) observer.disconnect();
    session.dispose();
    input.dispose();
    view.dispose();
    audio.dispose();
    styleRefs -= 1;
    if (styleRefs <= 0 && styleEl) {
      styleEl.remove();
      styleEl = null;
    }
  };

  // The mount announces itself idle before any control can act; only
  // later status changes publish again.
  view.render(session.getState());
  lastStatus = 'idle';
  element.dispatchEvent(
    new CustomEvent('game-state', { detail: { state: 'idle' }, bubbles: true, composed: true }),
  );

  return {
    resize: fit,
    pause() { session.pause(); syncFreeze(); },
    resume() { session.resume(); syncFreeze(); },
    restart,
    setParams: (next) => {
      if (disposed) return;
      applySound(Boolean(next && next.sound));
    },
    dispose,
  };
}