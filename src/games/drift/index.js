// Dusk Drift: the one playable instance. This module composes the pure
// rules, the record boundary, the scoped cockpit view, the input hands, the
// shared sound adapter and the personal-best store into a single host
// boundary: meta plus create({container, params, element}).
//
// The instance owns one requestAnimationFrame accumulator at 60 Hz. Every
// frame adds the clamped delta to the credit, drains whole 1000-credit
// steps while the race is active, and repaints. Countdown steps, running
// steps and the terminal settle all ride that one loop, so a paused race —
// host or player — freezes the credit, the timestamp and the sound
// together, and an offline timeout settles exactly once.
//
// Every state change announces itself as a bubbling composed game-state
// event carrying only the phase string; a completed attempt then emits
// game-result once. Attempt generations guard every dispatch against a
// listener that disposes or resets mid-announcement.

import { COURSES } from './course.js';
import { newRun, step } from './rules.js';
import { encodePose, formatTime, medal } from './records.js';
import { createView } from './render.js';
import { bindInput } from './input.js';
import { bindAudio } from './audio.js';
import { createStore } from './storage.js';

/**
 * Cartridge metadata: the picker entry and the declared parameter schema.
 */
export const meta = {
  id: 'drift',
  title: 'Dusk Drift',
  tags: ['racing', 'canvas'],
  blurb: 'I slide through eight gates on the salt flats and chase my best ghost.',
  params: {
    course: { type: 'select', label: 'Course', options: ['wide', 'needle'], default: 'wide' },
    ghost: { type: 'boolean', label: 'Ghost', default: true },
    sound: { type: 'boolean', label: 'Sound', default: false },
  },
};

/** Countdown length in steps: three bulbs, one per half second. */
const COUNTDOWN_STEPS = 90;

/** Credit one simulation step costs. */
const STEP_CREDIT = 1000;

/** Frame delta clamp, in milliseconds. */
const FRAME_CLAMP_MS = 100;

/** The running tick cap: a run still live at it times out. */
const TIMEOUT_TICKS = 7200;

/** Rate the credit accumulates at: sixty steps per second. */
const STEPS_PER_SECOND = 60;

/**
 * Resolve the declared parameters against their defaults.
 *
 * @param {unknown} params The caller-supplied parameters, if any.
 * @returns {{ course: string, ghost: boolean, sound: boolean }} The live settings.
 */
function readSettings(params) {
  const source = params === undefined || params === null ? {} : params;
  return {
    course: source.course === 'needle' ? 'needle' : 'wide',
    ghost: Boolean(source.ghost ?? true),
    sound: Boolean(source.sound),
  };
}

/**
 * Whether the host asks for reduced motion; absent means no.
 *
 * @returns {boolean} True when the scene must strip motion.
 */
function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
}

/**
 * Create one playable Dusk Drift instance.
 *
 * The instance appends its scoped view to the container, binds the shared
 * sound adapter to the element, and returns the host boundary: resize,
 * pause, resume, restart, setParams and dispose. Nothing registers itself;
 * DRIFT-12 owns the registry.
 *
 * @param {{ container: HTMLElement, params?: object, element: HTMLElement }} host
 *   The mount container, the declared parameters and the element events ride.
 * @returns {{
 *   resize: (width: number, height: number) => void,
 *   pause: () => void,
 *   resume: () => void,
 *   restart: () => void,
 *   setParams: (next: object) => void,
 *   dispose: () => void,
 * }} The host boundary.
 */
export function create({ container, params, element }) {
  const settings = readSettings(params);
  const store = createStore();
  const view = createView(container);
  const audio = bindAudio(element, settings);
  const host = element.contains(view.root) ? element : view.root;
  const input = bindInput(view.root, handleMoment, host);

  /** @type {'idle'|'countdown'|'running'|'results'} The race phase beneath any pause. */
  let phase = 'idle';
  let hostPaused = false;
  let manualPaused = false;
  /** The last announced state; starts at idle so mount stays silent. */
  let lastState = 'idle';
  /** Bumped by every reset boundary; dispatches stale against it. */
  let generation = 0;
  let disposed = false;
  /** Set before results are announced, so one attempt settles once. */
  let settled = false;

  let run = newRun();
  let best = null;
  let sessionOnly = false;
  /** @type {number[][]} Encoded pose triples, spawn first. */
  let poses = [];
  /** @type {number[][]} Recent car positions as metre pairs, for the wakes. */
  let wake = [];
  let remaining = COUNTDOWN_STEPS;
  let countdownElapsed = 0;
  let credit = 0;
  let last = null;
  let pending = null;

  /**
   * Dispatch one bubbling composed event on the host element.
   *
   * @param {string} name Event name.
   * @param {object} detail Event payload.
   */
  function emit(name, detail) {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  /** Whether either pause flag holds the race. */
  function suspended() {
    return hostPaused || manualPaused;
  }

  /** Whether the race wants continuous frames right now. */
  function active() {
    return !suspended() && (phase === 'countdown' || phase === 'running');
  }

  /** The state the world currently shows: a pause hides the phase beneath. */
  function effectiveState() {
    return suspended() && (phase === 'countdown' || phase === 'running') ? 'paused' : phase;
  }

  /**
   * Whether a dispatch has been invalidated by disposal or a reset.
   *
   * @param {number} since The generation captured before the dispatch.
   * @returns {boolean} True when the world moved under the dispatch.
   */
  function stale(since) {
    return disposed || since !== generation;
  }

  /** Announce the effective state, but only when it actually changed. */
  function syncState() {
    const next = effectiveState();
    if (next === lastState) return;
    lastState = next;
    emit('game-state', { state: next });
  }

  /** Queue the next frame, but only while the race is active and none is out. */
  function schedule() {
    if (disposed || pending !== null || !active()) return;
    const attempt = generation;
    const id = requestAnimationFrame(now => {
      if (pending === id && !stale(attempt)) frame(now);
    });
    pending = id;
  }

  /** Let the queued frame go, if one is queued. */
  function cancelFrame() {
    if (pending === null) return;
    cancelAnimationFrame(pending);
    pending = null;
  }

  /**
   * Apply one mutation's consequences: freeze or release the race, announce
   * the new state, then repaint and re-arm the loop.
   */
  function refresh() {
    if (disposed) return;
    if (suspended() && (phase === 'countdown' || phase === 'running')) {
      cancelFrame();
      audio.stop();
      input.clear();
      credit = 0;
      last = null;
    }
    const since = generation;
    syncState();
    if (stale(since)) return;
    render();
    schedule();
  }

  /** Paint the current world into the cockpit view. */
  function render() {
    if (disposed) return;
    view.render({
      phase: effectiveState(),
      run,
      best: phase === 'idle' ? null : best,
      sessionOnly,
      params: { course: settings.course, ghost: settings.ghost, sound: settings.sound },
      reducedMotion: prefersReducedMotion(),
      wake,
      countdown: countdownElapsed,
    });
  }

  /** Begin a fresh attempt: snapshot the best, record the spawn, count down. */
  function start() {
    if (disposed || (phase !== 'idle' && phase !== 'results')) return;
    host.focus({ preventScroll: true });
    generation += 1;
    settled = false;
    phase = 'countdown';
    run = newRun();
    poses = [encodePose(run)];
    wake = [];
    remaining = COUNTDOWN_STEPS;
    countdownElapsed = 0;
    credit = 0;
    last = null;
    const snapshot = store.read(settings.course);
    best = snapshot.best;
    sessionOnly = snapshot.sessionOnly;
    input.clear();
    refresh();
  }

  /** Return to idle, clearing the manual pause even under host suspension. */
  function restart() {
    if (disposed) return;
    generation += 1;
    manualPaused = false;
    settled = false;
    phase = 'idle';
    run = newRun();
    poses = [];
    wake = [];
    remaining = COUNTDOWN_STEPS;
    countdownElapsed = 0;
    credit = 0;
    last = null;
    cancelFrame();
    audio.stop();
    input.clear();
    refresh();
  }

  /**
   * Settle one completed attempt: save the finish only, refresh the best,
   * announce the phase, then publish the result once.
   */
  function settle() {
    if (settled) return;
    settled = true;
    const since = generation;
    if (run.outcome === 'finish') {
      store.save(settings.course, { ticks: run.ticks, splits: run.splits, poses });
    }
    const snapshot = store.read(settings.course);
    best = snapshot.best;
    sessionOnly = snapshot.sessionOnly;
    phase = 'results';
    if (host.contains(document.activeElement)) host.focus({ preventScroll: true });
    if (stale(since)) return;
    syncState();
    if (stale(since)) return;
    emit('game-result', {
      name: 'drift',
      mode: settings.course,
      stats: {
        time: run.outcome === 'finish' ? formatTime(run.ticks) : 'DNF',
        medal: run.outcome === 'finish' ? medal(run.ticks, settings.course) : null,
        recoveries: run.recoveries,
      },
      best: best === null ? null : formatTime(best.ticks),
    });
  }

  /**
   * One animation frame: bank the clamped delta, drain whole steps while
   * the race is active, repaint, and re-arm only when still active.
   *
   * @param {number} now The frame timestamp in milliseconds.
   */
  function frame(now) {
    pending = null;
    if (disposed) return;
    const since = generation;
    if (last === null) last = now;
    credit += Math.min(Math.max(now - last, 0), FRAME_CLAMP_MS) * STEPS_PER_SECOND;
    last = now;
    while (credit >= STEP_CREDIT && active()) {
      credit -= STEP_CREDIT;
      if (phase === 'countdown') {
        remaining -= 1;
        countdownElapsed += 1;
        if (remaining === 0) {
          phase = 'running';
          syncState();
          if (stale(since)) return;
        }
        continue;
      }
      const sample = input.sample();
      const before = run;
      run = step(run, sample, COURSES[settings.course]);
      // The integration owns the limit: a run still live at the tick cap is
      // a timeout, and only a live run can be one — sweeping the eighth gate
      // on the final tick still wins.
      if (run.outcome === 'live' && run.ticks >= TIMEOUT_TICKS) {
        run = { ...run, outcome: 'timeout' };
      }
      poses.push(encodePose(run));
      if (wake.length === 90) wake.shift();
      wake.push([run.x, run.y]);
      audio.tick(before, run, sample);
      if (run.outcome !== 'live') {
        settle();
        break;
      }
    }
    if (stale(since)) return;
    render();
    schedule();
  }

  /**
   * Route one input moment: start, restart or toggle the manual pause.
   *
   * @param {'start'|'restart'|'pause'} moment The moment the input heard.
   */
  function handleMoment(moment) {
    if (disposed) return;
    if (moment === 'start') start();
    else if (moment === 'restart') restart();
    else if (moment === 'pause' && (phase === 'countdown' || phase === 'running')) {
      manualPaused = !manualPaused;
      refresh();
    }
  }

  render();

  return {
    /**
     * Resize the view to the host's box.
     *
     * @param {number} width Whole view width in CSS pixels.
     * @param {number} height Whole view height in CSS pixels.
     */
    resize(width, height) {
      view.resize(width, height);
    },
    /** Suspend the race from the host side. */
    pause() {
      hostPaused = true;
      refresh();
    },
    /** Release the host-side suspension. */
    resume() {
      hostPaused = false;
      refresh();
    },
    /** Return the race to idle, clearing the manual pause. */
    restart,
    /**
     * Apply new parameters live; a course change resets and re-reads.
     *
     * @param {object} next The next declared parameters.
     */
    setParams(next) {
      if (disposed) return;
      const source = next === undefined || next === null ? {} : next;
      const courseChanged = source.course !== undefined && source.course !== settings.course;
      if (source.course !== undefined) {
        settings.course = source.course === 'needle' ? 'needle' : 'wide';
      }
      if (source.ghost !== undefined) settings.ghost = Boolean(source.ghost);
      if (source.sound !== undefined) settings.sound = Boolean(source.sound);
      audio.setEnabled(settings.sound);
      if (courseChanged) {
        restart();
        const snapshot = store.read(settings.course);
        best = snapshot.best;
        sessionOnly = snapshot.sessionOnly;
        return;
      }
      render();
    },
    /**
     * Invalidate the generation, then release every resource: the queued
     * frame, the input hands while the pads still exist, the shared sound
     * once, and finally the view. Safe twice.
     */
    dispose() {
      if (disposed) return;
      generation += 1;
      disposed = true;
      cancelFrame();
      input.dispose();
      audio.dispose();
      view.dispose();
    },
  };
}