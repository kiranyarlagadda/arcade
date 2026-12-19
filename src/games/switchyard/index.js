/**
 * Switchyard — the cartridge mount. It owns the params, the shift clock,
 * the two pause flags, the phase machine, the events and the record. The
 * yard itself lives in rules.js and the pixels in view.js.
 */

import { command, initial, schedule, step } from './rules.js';
import { createPanel } from './view.js';

/** The registry entry: title, blurb, tags and the params schema. */
export const meta = Object.freeze({
  name: 'switchyard',
  title: 'Switchyard',
  blurb: 'Flip the points, dispatch tiny night trains and keep one block clear until dawn.',
  tags: Object.freeze(['strategy', 'puzzle']),
  params: Object.freeze({
    mode: Object.freeze({
      type: 'select',
      label: 'Shift',
      options: Object.freeze(['dusk', 'midnight', 'dawn']),
      default: 'dusk',
    }),
    sound: Object.freeze({
      type: 'boolean',
      label: 'Sound',
      default: false,
    }),
  }),
});

// A frame never banks more than a quarter second, so time the tab spent
// hidden is dropped instead of replayed into the yard.
const FRAME_CAP_MS = 250;
const BEST_PREFIX = 'arcade:switchyard:best:';
const OUTCOME_TEXT = Object.freeze({
  misroutes: 'Two tickets left at the wrong station.',
  deadlock: 'The yard jammed solid.',
  clear: 'Every ticket reached its station before dawn.',
  timeout: 'Dawn arrived with tickets still running.',
});

const MOUNT_CSS = `
.switchyard-mount {
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  padding: 12px;
  border-radius: 12px;
  background: #101827;
}
.switchyard-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid #718399;
  border-radius: 8px;
  background: #101827;
}
.switchyard-start {
  min-height: 44px;
  min-width: 44px;
  padding: 8px 18px;
  border: 1px solid #FFBB52;
  border-radius: 8px;
  background: #FFBB52;
  color: #101827;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.switchyard-start:focus-visible {
  outline: 3px solid #FFF2CF;
  outline-offset: 2px;
}
.switchyard-live {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(100%);
}
`;

/** Merge a params patch with the schema defaults. */
function normalize(patch) {
  const schema = meta.params;
  return {
    mode: schema.mode.options.includes(patch.mode) ? patch.mode : schema.mode.default,
    sound: patch.sound === undefined ? schema.sound.default : Boolean(patch.sound),
  };
}

/** The recorded high score for one shift, or null when there is none. */
function readBest(mode) {
  try {
    const raw = window.localStorage.getItem(BEST_PREFIX + mode);
    if (raw === null) {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function writeBest(mode, score) {
  try {
    window.localStorage.setItem(BEST_PREFIX + mode, String(score));
  } catch {
    // Storage is a convenience: a denied write never blocks a shift.
  }
}

/**
 * Build one mounted game. The host receives the keys and the events; the
 * container receives the owned DOM. Everything the mount owns is created
 * here and torn down by dispose.
 * @param {{ container: Element, params?: object, element?: Element }} options
 * @returns {{
 *   resize: () => void,
 *   pause: () => void,
 *   resume: () => void,
 *   restart: () => void,
 *   setParams: (patch: object) => void,
 *   dispose: () => void,
 * }}
 */
export function create({ container, params = {}, element } = {}) {
  const host = element ?? container;

  // The mount state: the normalised params, the live yard, the phase, the
  // two independent pause flags, the clock accumulator and its stamp, the
  // armed frame and the generation that retires it, and the disposal guard.
  let current = normalize(params);
  let yard = initial(current.mode);
  let phase = 'idle';
  let hostPaused = false;
  let manualPaused = false;
  let bank = 0;
  let previous = null;
  let frameId = null;
  let generation = 0;
  let best = readBest(current.mode);
  let disposed = false;

  // The owned DOM: one scoped root holding the shift band, the panel and
  // the polite announcer.
  const root = document.createElement('div');
  root.className = 'switchyard-mount';
  const style = document.createElement('style');
  style.textContent = MOUNT_CSS;
  const bar = document.createElement('div');
  bar.className = 'switchyard-bar';
  const startButton = document.createElement('button');
  startButton.type = 'button';
  startButton.className = 'switchyard-start';
  startButton.dataset.action = 'start';
  startButton.textContent = 'Start';
  bar.append(startButton);
  const live = document.createElement('p');
  live.className = 'switchyard-live';
  live.setAttribute('aria-live', 'polite');
  root.append(style, bar);
  container.append(root);
  const panel = createPanel(root);
  root.append(live);
  const pauseTap = panel.root.querySelector('[data-action="pause"]');

  function emit(type, detail) {
    host.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  function paint() {
    if (disposed) {
      return;
    }
    const remaining = Math.max(0, schedule(current.mode).ms - bank);
    panel.render(yard, phase, remaining, current.sound);
  }

  function syncControls() {
    startButton.hidden = phase === 'running' || phase === 'paused';
    startButton.textContent = phase === 'results' ? 'Retry' : 'Start';
    if (pauseTap !== null) {
      pauseTap.textContent = manualPaused ? 'Resume' : 'Pause';
    }
  }

  function setPhase(next) {
    if (disposed) {
      return;
    }
    const changed = next !== phase;
    phase = next;
    if (next === 'running') {
      scheduleFrame();
    } else {
      cancelFrame();
    }
    syncControls();
    paint();
    if (changed) {
      emit('game-state', { state: next });
    }
  }

  // Idle and results are sticky: only a start, a retry or a reset moves
  // them, so a host pause or resume over either changes nothing.
  function syncPhase() {
    if (disposed || phase === 'idle' || phase === 'results') {
      return;
    }
    setPhase(manualPaused || hostPaused ? 'paused' : 'running');
  }

  function scheduleFrame() {
    if (disposed || phase !== 'running' || frameId !== null) {
      return;
    }
    const ticket = generation;
    frameId = requestAnimationFrame((now) => frame(now, ticket));
  }

  // Suspension retires the armed frame, invalidates every callback still
  // holding an older ticket, and drops the stamp so the next frame is a
  // baseline instead of a replay of the hidden gap.
  function cancelFrame() {
    generation += 1;
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
    previous = null;
  }

  function frame(now, ticket) {
    if (disposed || ticket !== generation || phase !== 'running') {
      return;
    }
    frameId = null;
    if (previous !== null) {
      bank += Math.min(FRAME_CAP_MS, Math.max(0, now - previous));
    }
    previous = now;
    const ms = schedule(current.mode).ms;
    while (bank >= ms && yard.outcome === null) {
      bank -= ms;
      yard = step(yard);
    }
    if (yard.outcome !== null) {
      finish();
      return;
    }
    paint();
    scheduleFrame();
  }

  function finish() {
    const sheet = schedule(current.mode);
    if (yard.outcome === 'clear' && (best === null || yard.score > best)) {
      best = yard.score;
      writeBest(current.mode, best);
    }
    const unfinished = sheet.tickets.length - yard.delivered - yard.wrong;
    live.textContent = `${OUTCOME_TEXT[yard.outcome]} Score ${yard.score}. Delivered ${yard.delivered}. Late ${yard.late}. Wrong ${yard.wrong}. Unfinished ${unfinished}.`;
    setPhase('results');
    emit('game-result', {
      name: meta.name,
      mode: current.mode,
      stats: {
        outcome: yard.outcome,
        score: yard.score,
        delivered: yard.delivered,
        late: yard.late,
        wrong: yard.wrong,
        unfinished,
      },
      best,
    });
  }

  // A reset clears the manual pause and the clock, never the host
  // suspension, and every record belongs to the shift now in play.
  function reset() {
    manualPaused = false;
    bank = 0;
    previous = null;
    yard = initial(current.mode);
    best = readBest(current.mode);
    live.textContent = '';
  }

  function start() {
    if (disposed) {
      return;
    }
    reset();
    setPhase(hostPaused ? 'paused' : 'running');
  }

  function restart() {
    if (disposed) {
      return;
    }
    reset();
    setPhase('idle');
  }

  function togglePause() {
    if (disposed || (phase !== 'running' && phase !== 'paused')) {
      return;
    }
    manualPaused = !manualPaused;
    syncPhase();
  }

  function act(action) {
    if (disposed || (phase !== 'running' && phase !== 'paused')) {
      return;
    }
    yard = command(yard, action);
    paint();
  }

  /**
   * The action one keydown drives, or null when the key is not ours to
   * take. Repeats, modified keys and an Enter or Space landing on a
   * focused button all belong to someone else; M and the sound toggle
   * stay reserved for a later ticket.
   * @param {KeyboardEvent} event
   * @returns {string|null}
   */
  function actionForKey(event) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return null;
    }
    const target = event.target;
    if (
      target !== null &&
      typeof target.closest === 'function' &&
      target.closest('button') !== null &&
      (event.key === 'Enter' || event.key === ' ')
    ) {
      return null;
    }
    switch (event.key) {
      case 'Enter':
        return phase === 'idle' || phase === 'results' ? 'start' : null;
      case ' ':
        return phase === 'running' ? 'dispatch' : null;
      case '1':
        return phase === 'running' ? 'A' : null;
      case '2':
        return phase === 'running' ? 'B' : null;
      case '3':
        return phase === 'running' ? 'C' : null;
      case 'p':
      case 'P':
        return phase === 'running' || phase === 'paused' ? 'pause' : null;
      default:
        return null;
    }
  }

  /** Run one action, whether it arrived as a key or as a tap. */
  function activate(action) {
    if (action === 'start') {
      start();
      return;
    }
    if (action === 'pause') {
      togglePause();
      return;
    }
    act(action);
  }

  // One delegated click listener covers the start button and every panel
  // control; the keydown listener below is the only keyboard edge.
  function onRootClick(event) {
    const button = event.target.closest('button[data-action]');
    if (button === null) {
      return;
    }
    activate(button.dataset.action);
    // The keys live on the host, so focus goes back to it after a tap.
    host.focus();
  }

  function onKeydown(event) {
    if (disposed || event.defaultPrevented) {
      return;
    }
    // A key only counts while focus sits inside this host.
    const active = document.activeElement;
    if (active !== null && !host.contains(active)) {
      return;
    }
    const action = actionForKey(event);
    if (action === null) {
      return;
    }
    event.preventDefault();
    activate(action);
  }

  function resize() {
    if (disposed) {
      return;
    }
    panel.resize();
    paint();
  }

  root.addEventListener('click', onRootClick);
  host.addEventListener('keydown', onKeydown);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  observer?.observe(container);

  syncControls();
  resize();
  emit('game-state', { state: 'idle' });

  return {
    resize,
    pause() {
      if (disposed) {
        return;
      }
      hostPaused = true;
      syncPhase();
    },
    resume() {
      if (disposed) {
        return;
      }
      hostPaused = false;
      syncPhase();
    },
    restart,
    setParams(patch) {
      if (disposed) {
        return;
      }
      const next = normalize({ ...current, ...patch });
      const modeChanged = next.mode !== current.mode;
      current = next;
      if (modeChanged) {
        reset();
        setPhase('idle');
        return;
      }
      paint();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      cancelFrame();
      observer?.disconnect();
      root.removeEventListener('click', onRootClick);
      host.removeEventListener('keydown', onKeydown);
      panel.dispose();
      root.remove();
    },
  };
}