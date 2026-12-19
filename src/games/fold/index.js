/**
 * Fold Ferry integration. This file owns one mounted attempt: the run,
 * the selected crease, the per-stage bests kept in this closure only,
 * the lifecycle flags and the abort signal behind the view's controls.
 * rules.js owns every rule and view.js owns every pixel; nothing here
 * is stored, shared between mounts or waited on.
 */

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
 * @param {{ container: HTMLElement, params: Record<string, *>, element: HTMLElement }} args
 */
export function create({ container, params, element }) {
  const controller = new AbortController();
  const view = createView(container);

  // Bests live and die with this mount: no storage, no cross-mount share.
  const bests = new Map();

  let stageId = stageFrom(params);
  let run = start(stageId);
  let selected = level(stageId).creases[0];
  let paused = false;
  let disposed = false;

  function emit(type, detail) {
    element.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  function render() {
    view.render({ run, selected, best: bests.get(stageId) ?? 0, paused });
  }

  /** A fresh attempt: the launch frame again, the first crease selected. */
  function freshAttempt() {
    run = start(stageId);
    selected = level(stageId).creases[0];
    render();
    emit('game-state', { state: 'running' });
  }

  /**
   * @param {import('./view.js').Action} action
   */
  function dispatch(action) {
    if (disposed) {
      return;
    }
    if (action.action === 'restart' || action.action === 'replay') {
      freshAttempt();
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
        return; // a rejected landing spends no turn and changes nothing
      }
      run = next;
      if (won(run)) {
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
    // 'next' arrives with ticket 10.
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
          dispatch({ action: 'next' }); // next arrives with ticket 10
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

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    element.removeEventListener('keydown', onKeydown);
    controller.abort();
    view.dispose();
  }

  return { restart, dispose };
}
