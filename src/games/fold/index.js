/**
 * Fold Ferry integration. This file owns one mounted attempt: the run,
 * the selected crease, the per-stage bests kept in this closure only,
 * the lifecycle flags and the abort signal behind the view's controls.
 * rules.js owns every rule and view.js owns every pixel; nothing here
 * is stored, shared between mounts or waited on.
 */

import { mountSound } from '../../audio/sound.js';
import { level, levels } from './levels.js';
import { moves, score, start, step, undo, won } from './rules.js';
import { createView } from './view.js';

export const meta = {
  title: 'Fold Ferry',
  blurb: 'I fold a paper sea to stamp every ticket and ferry the mail home.',
  tags: ['puzzle', 'svg'],
  params: {
    stage: {
      type: 'select',
      label: 'Stage',
      default: 1,
      options: [1, 2, 3, 4, 5, 6, 7, 8],
    },
    sound: {
      type: 'boolean',
      label: 'Sound',
      default: false,
    },
  },
};

/**
 * Read the stage param defensively: only a whole number inside the
 * chart book counts, anything else falls back to the declared default.
 * @param {Record<string, unknown>} [params]
 * @returns {number}
 */
function stageFrom(params) {
  const stage = Number(params ? params.stage : undefined);
  return Number.isInteger(stage) && stage >= 1 && stage <= levels.length ? stage : 1;
}

/**
 * Host-facing params for one mount, always held as typed values.
 * @typedef {Object} FoldParams
 * @property {number} stage
 * @property {boolean} sound
 */

/**
 * Merge one host delivery over the values already held, then read the
 * result as typed values. Keys the delivery omits keep their current
 * value, so a sound-only update never disturbs the stage.
 * @param {FoldParams} current
 * @param {Record<string, unknown>} [next]
 * @returns {FoldParams}
 */
function mergeParams(current, next) {
  const merged = { ...current, ...next };
  return { stage: stageFrom(merged), sound: Boolean(merged.sound) };
}

/**
 * @param {{ container: HTMLElement, params: Record<string, *>, element: HTMLElement }} args
 */
export function create({ container, params, element }) {
  const controller = new AbortController();
  const view = createView(container);

  // Bests live and die with this mount: no storage, no cross-mount share.
  const bests = new Map();

  // Typed host values for this mount. Sound is carried for the audio
  // integration and a repeated stage value never drops it.
  let current = { stage: stageFrom(params), sound: Boolean(params ? params.sound : false) };
  let stageId = current.stage;
  let run = start(stageId);
  let selected = level(stageId).creases[0];
  let paused = false;
  let disposed = false;

  // One shared audio handle per mount: its capture listeners unlock on
  // the first pointerdown or keydown, and a mute stops every voice.
  const sound = mountSound(element, 'fold', current.sound);

  function emit(type, detail) {
    element.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  function render() {
    view.render({ run, selected, best: bests.get(stageId) ?? 0, paused });
  }

  /** A fresh attempt: the launch frame again, the first crease selected. */
  function freshAttempt() {
    const wasFinished = won(run);
    sound.stop();
    run = start(stageId);
    selected = level(stageId).creases[0];
    render();
    // A reset underneath a pause stays paused: the running transition
    // belongs to resume, never to the reset beneath it.
    if (wasFinished && !paused) {
      emit('game-state', { state: 'running' });
    }
  }

  /**
   * Move the mount onto one chart: the launch frame again, the first
   * listed crease selected. Bests and the pause flag are retained, the
   * reset is synchronous and publishes running only when leaving results.
   * Attribute writes belong to advance().
   * @param {number} id
   */
  function resetStage(id) {
    if (disposed) {
      return;
    }
    stageId = id;
    freshAttempt();
  }

  /**
   * Accept one host delivery. Only a changed stage resets, so a repeated
   * stage value never erases the route in progress, a changed sound flag
   * reaches the shared handle at once, and every callback is processed
   * because a later one may carry a real external change.
   * @param {Record<string, unknown>} [next]
   */
  function setParams(next) {
    if (disposed) {
      return;
    }
    const merged = mergeParams(current, next);
    const changed = merged.stage !== current.stage;
    if (merged.sound !== current.sound) {
      sound.setEnabled(merged.sound);
    }
    current = merged;
    if (changed) {
      resetStage(current.stage);
    }
  }

  /**
   * Leave the stamped ticket for the next chart. Only a live, finished
   * run advances: the target wraps through the chart book, the element
   * attribute records it for the host observer and the typed delivery
   * moves the mount.
   */
  function advance() {
    if (disposed || paused || !won(run)) {
      return;
    }
    const target = (run.id % levels.length) + 1;
    element.setAttribute('stage', String(target));
    setParams({ ...current, stage: target });
  }

  /**
   * @param {import('./view.js').Action} action
   */
  function dispatch(action) {
    if (disposed || paused) {
      return;
    }
    if (action.action === 'restart' || action.action === 'replay') {
      freshAttempt();
      return;
    }
    // Answered before the frozen-ticket guard below: advancing is what
    // a finished ticket asks for, and advance() re-checks the run.
    if (action.action === 'next') {
      advance();
      return;
    }
    if (won(run)) {
      return; // the finished ticket is frozen until Replay
    }
    if (action.action === 'select') {
      if (typeof action.crease === 'string') {
        selected = action.crease;
        render();
      }
      return;
    }
    if (action.action === 'fold') {
      const next = step(run, selected);
      if (next === run) {
        // The blocked cue belongs to an explicit invalid attempt only:
        // disabled controls, previews and locked inputs stay silent.
        view.announceBlocked();
        sound.play('blocked');
        return; // a rejected landing spends no turn and changes nothing
      }
      const arrival = next.frames[next.frames.length - 1];
      const departure = run.frames[run.frames.length - 1];
      // Effects are scheduled before any event is published, so a
      // synchronous pause from a listener can still cancel them.
      sound.play('fold');
      const victory = won(next);
      if (victory) {
        sound.play('dock');
      } else if (arrival.punches > departure.punches) {
        sound.play('stamp');
      }
      run = next;
      if (victory) {
        settle();
      } else {
        render();
      }
      return;
    }
    if (action.action === 'undo') {
      const next = undo(run);
      if (next === run) {
        return;
      }
      run = next;
      render();
    }
  }

  /**
   * Price the finished route, keep the better fare and publish once. The
   * payload is captured before any listener runs; nothing here waits on
   * the fold animation.
   */
  function settle() {
    const stage = level(stageId);
    const stats = { stage: stageId, moves: moves(run), par: stage.par, score: score(run) };
    const best = Math.max(bests.get(stageId) ?? 0, stats.score);
    bests.set(stageId, best);
    const payload = { name: 'fold', mode: 'stage', stats, best };
    render();
    emit('game-state', { state: 'results' });
    emit('game-result', payload);
  }

  /**
   * Keyboard parity for the host: arrows cycle the listed creases with
   * wrap, Enter and Space fold during play or request Next on results,
   * Z undoes and R restarts. Repeats, composition and modified keys are
   * left to the browser, and only the handled keys are prevented.
   * @param {KeyboardEvent} event
   */
  function onKeydown(event) {
    if (disposed || paused) {
      return;
    }
    if (event.target !== element) {
      return; // a native control owns its own keys
    }
    if (event.repeat || event.isComposing) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    const creases = level(stageId).creases;
    const index = creases.indexOf(selected);
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const delta = event.key === 'ArrowLeft' ? -1 : 1;
        const next = creases[(index + delta + creases.length) % creases.length];
        dispatch({ action: 'select', crease: next });
        break;
      }
      case 'Enter':
      case ' ':
        if (won(run)) {
          dispatch({ action: 'next' });
        } else {
          dispatch({ action: 'fold' });
        }
        break;
      case 'z':
      case 'Z':
        dispatch({ action: 'undo' });
        break;
      case 'r':
      case 'R':
        dispatch({ action: 'restart' });
        break;
      default:
        return; // not handled: the key keeps its default
    }
    event.preventDefault();
  }

  view.bind(dispatch, controller.signal);
  element.addEventListener('keydown', onKeydown);
  render();
  emit('game-state', { state: 'running' });

  function restart() {
    if (disposed) {
      return;
    }
    freshAttempt();
  }

  /**
   * Pause once: input is blocked, the fold visual is cancelled, the
   * voices stop and the paused state is published. Pausing again while
   * already paused changes nothing.
   */
  function pause() {
    if (disposed || paused) {
      return;
    }
    paused = true;
    render();
    sound.stop();
    emit('game-state', { state: 'paused' });
  }

  /**
   * Resume once: the running or results state is restored silently, no
   * cue replays and a finished ticket is never re-settled.
   */
  function resume() {
    if (disposed || !paused) {
      return;
    }
    paused = false;
    render();
    emit('game-state', { state: won(run) ? 'results' : 'running' });
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    element.removeEventListener('keydown', onKeydown);
    controller.abort();
    view.cancelFold();
    sound.dispose();
    view.dispose();
  }

  return { setParams, advance, resetStage, restart, pause, resume, dispose };
}
