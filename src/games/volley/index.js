// The volley match controller: the wrapper that owns one mounted game. It
// builds the view and the input adapter, keeps the only match state the page
// carries, and runs the one clock every tick of play hangs from. Nothing
// here is exported beyond the registry entry and the mount itself.
//
// The clock is a single requestAnimationFrame chain over an accumulator in
// tick debt: every callback adds elapsed milliseconds times sixty, the debt
// is capped at six thousand — six ticks — so a stalled tab never buries the
// court under a flood of catch-up frames, and each tick spends one thousand.
// The first callback of a chain only establishes the timestamp, and serving,
// restarting, pausing or resuming re-establishes it, so no hidden wall time
// ever becomes motion. Idle schedules nothing at all.
//
// Each tick samples the adapter, commits the stepped state, consumes the
// effects the rules ordered as sound and announcements, and only then
// transitions. A transition to a new phase dispatches one bubbling composed
// game-state carrying only the phase string. The host sees paused
// while either pause reason stands; the first arrival at results spends the
// single game-result of the match, and redrawing the terminal frame never
// spends it twice. The shared sound module is a live preference: the sound
// flag applies the moment it changes and muting never disturbs play, while
// every other parameter change clears the match back to idle.
//
// Suspension has one door. The host pause and the manual P pause each raise
// their own flag, and reconcile is the single function that acts on the
// union: whenever either stands it cancels the chain, releases the captures,
// clears the held input, the timestamps and the debt, and stops the sound,
// while the underlying countdown or running is preserved. Live play returns
// only once both flags are clear, idle and results never wake, a window
// blur clears the held state and the debt, and a restart keeps the host
// block standing.
//
// The mount owns one ResizeObserver over the canvas and every listener it
// adds. dispose is safe twice: it cancels the chain, disconnects the
// observer, releases the adapter, the sound and the view, and every late
// callback, click and observer fire finds the disposal guard closed.

import { mountSound } from '../../audio/sound.js';
import { bindInput } from './input.js';
import { createView } from './render.js';
import { idleCourt, newMatch, step } from './rules.js';

/** The registry entry: title, sentence, tags and the params schema. */
export const meta = Object.freeze({
  name: 'volley',
  title: 'Volley',
  blurb: 'I catch the ball dead centre to bank a curve, then bend my next shot past a friend or the CPU.',
  tags: Object.freeze(['reflex', 'canvas']),
  params: Object.freeze({
    mode: Object.freeze({
      type: 'select',
      label: 'Mode',
      options: Object.freeze(['solo', 'local']),
      default: 'solo',
    }),
    level: Object.freeze({
      type: 'select',
      label: 'Level',
      options: Object.freeze(['normal', 'easy', 'hard']),
      default: 'normal',
    }),
    target: Object.freeze({
      type: 'select',
      label: 'Target',
      options: Object.freeze(['7', '5', '11']),
      default: '7',
    }),
    sound: Object.freeze({
      type: 'boolean',
      label: 'Sound',
      default: false,
    }),
  }),
});

const COURT = Object.freeze({ width: 600, height: 320 });
const TICK_MS = 1000;
const MAX_DEBT = 6000;
const TRAIL_SLOTS = 4;
/** The logical frame size for a solo or local match, sound excluded. */
function rulesFor(current) {
  return { mode: current.mode, level: current.level, target: current.target };
}

/**
 * Merges raw host values into the four normalised parameters. Anything the
 * schema does not name falls back to its first default, and the target — a
 * string under the menu and a number under the rules — lands on the number.
 * @param {object} [raw]
 * @returns {{ mode: string, level: string, target: number, sound: boolean }}
 */
function normalize(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const target = Number(source.target);
  return {
    mode: source.mode === 'local' ? 'local' : 'solo',
    level: source.level === 'easy' || source.level === 'hard' ? source.level : 'normal',
    target: target === 5 || target === 11 ? target : 7,
    sound: source.sound === true,
  };
}

/**
 * Builds one mounted match. The host receives the keys and the events; the
 * container receives the owned view. Everything the mount owns is created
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

  // The mount state: the normalised params, the live match or null while
  // idle, the last phase reported to the host, the two block flags, the
  // once-per-match result guard, the disposal guard, and the chain
  // generation every queued callback is stamped with.
  let current = normalize(params);
  let state = null;
  let idle = idleCourt(rulesFor(current));
  let reported = null;
  let hostBlocked = false;
  let manualBlocked = false;
  let resultEmitted = false;
  let disposed = false;
  let generation = 0;

  // The owned pieces: the view paints, the adapter samples, the shared sound
  // speaks. The observer and the rAF chain are each single.
  const view = createView(container);
  const sound = mountSound(host, meta.name, current.sound);
  const input = bindInput(host, COURT, {
    controls: view.element,
    mode: () => current.mode,
    toCourt: view.toCourt,
    action: handleAction,
  });
  const status = view.element.querySelector('.volley-status');
  const selects = [...view.element.querySelectorAll('select')];
  const soundButton = view.element.querySelector('[data-action=sound]');
  const pauseButton = view.element.querySelector('[data-action=pause]');
  const rightHooks = view.element.querySelectorAll('[data-action^="right-"]');
  let observer = null;
  let rafId = null;
  let last = null;
  let debt = 0;
  /** @type {Array<{ x: number, y: number }>} */
  let trail = [];
  let catchStamp = null;

  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => resize());
    observer.observe(view.canvas);
  }

  function emit(type, detail) {
    host.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  function announce(text) {
    if (status) {
      status.textContent = text;
    }
  }

  /** Pushes the normalised parameters into the menu selects. */
  function syncMenus() {
    for (const select of selects) {
      const param = select.dataset.param;
      if (param in current) {
        select.value = String(current[param]);
      }
    }
  }

  /** Skip equal writes so the host observer can echo a full patch safely. */
  function reflect() {
    const data = view.element.dataset;
    data.mode = current.mode;
    for (const button of rightHooks) button.hidden = current.mode === 'solo';
    data.level = current.level;
    data.target = String(current.target);
    data.sound = String(current.sound);
    soundButton.setAttribute('aria-pressed', data.sound);
    soundButton.textContent = current.sound ? 'On' : 'Off';
    for (const [key, value] of Object.entries(current)) {
      if (host.getAttribute(key) !== String(value)) host.setAttribute(key, String(value));
    }
  }

  /** The phase the host sees: idle, paused or the rules phase of the match. */
  function currentPhase() {
    if (state === null) {
      return 'idle';
    }
    if (state.phase === 'results') {
      return 'results';
    }
    if (hostBlocked || manualBlocked) {
      return 'paused';
    }
    return state.phase;
  }

  /** Paints the committed match with the decoration the last ticks left. */
  function draw() {
    if (disposed) return;
    view.draw(state ?? idle, {
      trail,
      glow: catchStamp === null || last === null ? null : last - catchStamp,
      now: last ?? 0,
    });
  }

  /** Whether the chain may run: a live match, neither block up, not disposed. */
  function loopActive() {
    return !disposed && state !== null && !hostBlocked && !manualBlocked
      && state.phase !== 'results';
  }

  function resetClock() {
    last = null;
    debt = 0;
  }

  /** Stops the chain and invalidates every callback queued under its generation. */
  function cancelLoop() {
    generation++;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function startLoop() {
    if (rafId === null && loopActive()) {
      const stamp = generation;
      rafId = window.requestAnimationFrame((now) => frame(now, stamp));
    }
  }

  /** One committed tick: sample, commit, consume effects, transition, draw. */
  function tick() {
    const before = { x: state.ball.x, y: state.ball.y };
    const outcome = step(state, input.sample());
    state = outcome.state;
    consume(outcome.effects);
    transition();
    // A bubbling result listener can synchronously dispose, reset or restart.
    if (disposed || state !== outcome.state) return;
    if (state.phase === 'running') {
      trail.push(before);
      if (trail.length > TRAIL_SLOTS) {
        trail.shift();
      }
    } else {
      trail = [];
      catchStamp = null;
    }
    draw();
  }

  /**
   * The rAF callback: a stale generation or a closed disposal guard returns
   * without touching the chain bookkeeping, then the debt is capped and
   * spent in whole ticks and the chain continues.
   * @param {number} now
   * @param {number} stamp the generation the callback was queued under
   */
  function frame(now, stamp) {
    if (disposed || stamp !== generation) {
      return;
    }
    rafId = null;
    if (!loopActive()) {
      resetClock();
      return;
    }
    if (last === null) {
      last = now;
    }
    debt = Math.min(MAX_DEBT, debt + Math.max(0, now - last) * 60);
    last = now;
    while (debt >= TICK_MS && loopActive()) {
      debt -= TICK_MS;
      tick();
    }
    startLoop();
  }

  /** Sounds the ordered effects and stamps the catch glow behind them. */
  function consume(effects) {
    for (const effect of effects) {
      sound.play(effect);
      if (effect === 'left' || effect === 'right') {
        catchStamp = last;
      }
    }
    if (effects.includes('point') && state !== null) {
      announce(`Point — ${state.scores[0]} to ${state.scores[1]}`);
    }
  }

  /** Spends the single result of the match, once. */
  function finish() {
    if (resultEmitted) {
      return;
    }
    resultEmitted = true;
    announce(`${state.winner} wins ${state.scores[0]} to ${state.scores[1]}`);
    emit('game-result', {
      name: meta.name,
      mode: current.mode,
      stats: {
        left: state.scores[0],
        right: state.scores[1],
        winner: state.winner,
        longest: state.longest,
        leftCurves: state.curves[0],
        rightCurves: state.curves[1],
        level: current.level,
        target: current.target,
      },
      best: null,
    });
  }

  /**
   * Reports one phase change to the host and finishes the match at results.
   * While either pause reason stands the reported state projects the phase
   * to paused, so the host sees the suspension without the match losing its
   * underlying countdown or running.
   */
  function transition() {
    const next = currentPhase();
    if (next === reported) {
      return;
    }
    reported = next;
    const before = state;
    pauseButton.textContent = manualBlocked ? 'Resume' : 'Pause';
    pauseButton.setAttribute('aria-pressed', String(manualBlocked));
    emit('game-state', { state: next });
    if (!disposed && state === before && next === 'results') {
      finish();
    }
  }

  /**
   * The single door of suspension. Whenever either block flag stands the
   * chain is cancelled, the captures released, the held input, the
   * timestamps and the debt cleared, and the sound stopped, while the match
   * underneath keeps its phase. Live play chains back on only when both
   * flags are clear; idle and results never wake.
   */
  function reconcile() {
    if (disposed) {
      return;
    }
    if (hostBlocked || manualBlocked) {
      input.clear();
      sound.stop();
      resetClock();
      cancelLoop();
    } else if (state !== null && state.phase !== 'results') {
      resetClock();
      startLoop();
    }
    transition();
  }

  /** Clears the way for a fresh match; the host block survives the restart. */
  function beginMatch() {
    // Only an existing match can have voices left to silence.
    if (state !== null) sound.stop();
    manualBlocked = false;
    announce('');
    state = newMatch(rulesFor(current));
    resultEmitted = false;
    trail = [];
    catchStamp = null;
    input.clear();
    resetClock();
    reconcile();
  }

  /** Serves from idle or the results; ignored while a match is live. */
  function serve() {
    if (disposed || (state !== null && state.phase !== 'results')) {
      return;
    }
    beginMatch();
  }

  function restart() {
    if (disposed) {
      return;
    }
    beginMatch();
  }

  /** Toggles the manual block the P key and the pause buttons drive. */
  function togglePause() {
    if (disposed) {
      return;
    }
    if (!state || state.phase === 'results') return;
    manualBlocked = !manualBlocked;
    reconcile();
  }

  /** Routes one named action from the adapter or the view's buttons. */
  function handleAction(name) {
    if (disposed) {
      return;
    }
    if (name === 'serve') {
      serve();
    } else if (name === 'pause') {
      togglePause();
    } else if (name === 'sound') {
      setParams({ sound: !current.sound });
      if (current.sound) {
        // The button lives in the container, outside the sound host, so the
        // capture unlock listeners never see this gesture: enable and unlock
        // in the same synchronous click.
        sound.unlock();
      }
    }
  }

  function onMenu(event) {
    const select = event.currentTarget;
    if (select && select.dataset.param) {
      setParams({ [select.dataset.param]: select.value });
    }
  }

  for (const select of selects) {
    select.addEventListener('change', onMenu);
  }
  window.addEventListener('blur', onBlur);
  syncMenus();
  reflect();
  resize();
  transition();

  function resize() {
    if (disposed) {
      return;
    }
    view.resize();
    draw();
  }

  /** The host pause: raises the host block and lets reconcile hold play. */
  function pause() {
    if (disposed) {
      return;
    }
    hostBlocked = true;
    reconcile();
  }

  /** The host resume: play returns only when the manual block is clear too. */
  function resume() {
    if (disposed) {
      return;
    }
    hostBlocked = false;
    reconcile();
  }

  /** A window blur clears the held state and the debt; the flags stand. */
  function onBlur() {
    if (disposed) {
      return;
    }
    input.clear();
    resetClock();
  }

  /**
   * Applies a host patch. Equal parameters do nothing at all; the sound flag
   * is live and preserves play; any other change clears the match to idle.
   * @param {object} [patch]
   */
  function setParams(patch = {}) {
    if (disposed) {
      return;
    }
    const next = normalize({ ...current, ...patch });
    const reset = next.mode !== current.mode || next.level !== current.level
      || next.target !== current.target;
    const soundChanged = next.sound !== current.sound;
    if (!reset && !soundChanged) {
      return;
    }
    current = next;
    sound.setEnabled(next.sound);
    syncMenus();
    reflect();
    if (reset) {
      state = null;
      idle = idleCourt(rulesFor(current));
      manualBlocked = false;
      announce('');
      trail = [];
      catchStamp = null;
      resultEmitted = false;
      input.clear();
      sound.stop();
      resetClock();
      cancelLoop();
      draw();
      transition();
    }
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelLoop();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    for (const select of selects) {
      select.removeEventListener('change', onMenu);
    }
    window.removeEventListener('blur', onBlur);
    input.dispose();
    sound.dispose();
    view.dispose();
    state = null;
  }

  return { resize, pause, resume, restart, setParams, dispose };
}