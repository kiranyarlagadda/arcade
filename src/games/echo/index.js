/**
 * The Echo Orchard controller. One instance per <arcade-game> element
 * composes the orchard view, the scoped pad adapter and the pulse
 * scheduler around a single performance.now origin. The frame chain
 * advances the pure run snapshot before anything is judged, recovers
 * interrupted work once a gap passes the threshold, and the calibration
 * session freezes its candidate at the cutoff before a run begins. The
 * correction stays in memory for this mount, practice never touches the
 * score, and dispose retires every owned resource.
 *
 * The lifetime wraps that core: the host drives pause, resume, restart
 * and setParams through the returned controls, a generation counter
 * retires every queued frame the moment the instance is suspended,
 * reset or torn down, and the run's finish latches before its single
 * game-result leaves the host.
 */

import { createAudio } from './audio.js';
import { bindPads } from './input.js';
import {
  ROWS,
  TEMPOS,
  attempt,
  begin,
  calibrate,
  recover,
  step,
  totals,
} from './rules.js';
import { createView } from './view.js';

/** The selector copy and declared params the host reads. */
export const meta = {
  title: 'Echo Orchard',
  blurb: 'Four birds sing a pattern. Tap it back, silences and all, to ripen the orchard.',
  tags: ['rhythm', 'memory'],
  params: {
    mode: {
      type: 'select',
      label: 'Tempo',
      default: 'grove',
      options: ['grove', 'dusk'],
    },
    sound: { type: 'boolean', label: 'Sound', default: true },
  },
};

/** A frame gap past this many milliseconds replays the interrupted work. */
const GAP_MS = 250;

/** Calibration collects samples for this long, then freezes its candidate. */
const CALIBRATION_MS = 6000;

/** The practice apple holds at most one mark per seed pocket. */
const PRACTICE_MARKS = 8;

/** The host status each phase publishes; the host owns game-ready. */
const HOST_STATES = {
  idle: 'idle',
  count: 'countdown',
  call: 'running',
  ready: 'running',
  answer: 'running',
  review: 'running',
  results: 'results',
  calibrating: 'running',
};

/**
 * Creates one instance inside the host element. The view owns the DOM,
 * the adapter owns the stamps and the scheduler owns the cues; this
 * module only keeps the one clock, the one snapshot and the correction
 * this mount earned.
 *
 * @param {{container: HTMLElement, params: {mode?: 'grove'|'dusk', sound?: boolean}, element: HTMLElement}} host
 *   the mount point, the declared params and the arcade element
 * @returns {{
 *   pause: () => void,
 *   resume: () => void,
 *   restart: () => void,
 *   setParams: (next: {mode?: 'grove'|'dusk', sound?: boolean}) => void,
 *   dispose: () => void
 * }} the instance controls
 */
export function create({ container, params, element }) {
  const host = element || container;
  // The instance runs under its own merged params, seeded from the
  // declared schema so an absent or invalid key falls back to the
  // meta.params default.
  let current = {
    mode: TEMPOS[params.mode] ? params.mode : meta.params.mode.default,
    sound: params.sound !== false,
  };
  const view = createView(container, onAction);
  // The scheduler reads the tempo from the object it is handed, so the
  // instance owns a copy and advances it when setParams changes tempo.
  const audioParams = { mode: current.mode, sound: current.sound };
  const audio = createAudio(host, audioParams);
  const unbind = bindPads(host, onPad);

  let disposed = false;
  /** The live snapshot, or null while the idle scene stands. */
  let state = null;
  /** The last frame or recovery clock; null before the first. */
  let lastFrame = null;
  /** The clock the last paint read. */
  let clock = 0;
  /** The correction this mount earned, in integer milliseconds. */
  let offset = 0;
  let soundOn = current.sound;
  /** Idle breast marks stamped in tap order. */
  let practice = [];
  /** The queued animation frame, 0 when none is pending. */
  let frameId = 0;
  /** The host status last published. */
  let published = null;
  /** Bumped by every pause, reset and teardown; retires queued frames. */
  let generation = 0;
  /** The snapshot saved at pause, or null while no run is suspended. */
  let pausedSnapshot = null;
  /** Latches the current run's single game-result emission. */
  let finished = false;
  /** The highest score this mount earned per mode, current run included. */
  const best = {};

  /** The tempo preset in force. */
  const tempoName = () => current.mode;

  /**
   * Publishes one host status, and only when it changes.
   *
   * @param {string} next One of idle, countdown, running, paused, results
   */
  function publish(next) {
    if (disposed || next === published) return;
    published = next;
    host.dispatchEvent(
      new CustomEvent('game-state', {
        detail: { state: next },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /** Queues the next frame of the chain, at most one at a time. */
  function schedule() {
    if (disposed || frameId) return;
    const gen = generation;
    // The generation rides along: a frame queued before a pause, reset
    // or teardown is stale by the time it fires and never reschedules.
    frameId = requestAnimationFrame(() => {
      if (gen !== generation) return;
      frame(gen);
    });
  }

  /** Retires the queued frame, if any. */
  function stopFrames() {
    if (!frameId) return;
    cancelAnimationFrame(frameId);
    frameId = 0;
  }

  /**
   * Schedules the cues the live snapshot has reached at the current
   * clock. Calibration walks its own fixed pulse; a live round walks the
   * row's pulses and lets the scheduler carry the cursor over the round
   * boundary on its own.
   */
  function pump() {
    if (!state) return;
    const calibrating = state.phase === 'calibrating';
    if (state.phase === 'decision' || state.phase === 'results') return;
    audio.pump(Math.max(0, Math.round(clock - state.origin)), {
      row: calibrating ? '' : ROWS[state.round] || '',
      run: !calibrating,
      final: state.round === ROWS.length - 1,
      calibrating,
    });
  }

  /**
   * Brings the live snapshot to `now`. Past the interruption gap the
   * interrupted work recovers — the calibration restarts, an uncommitted
   * round replays its count-in and a committed review replays its two
   * pulses — the audio resets at the new phase origin and pumps there
   * synchronously, and the replay is reported so the caller drops
   * whatever input provoked it. Only a frame or a recovery moves
   * lastFrame, so a quiet player is never mistaken for a stall.
   *
   * @param {number} now Monotonic absolute milliseconds of this dispatch
   * @returns {boolean} whether interrupted work replayed
   */
  function sync(now) {
    const since = lastFrame ?? state.origin;
    if (state.phase === 'calibrating') {
      if (now - since <= GAP_MS) {
        if (Math.round(now - state.origin) >= CALIBRATION_MS) {
          state = { ...state, phase: 'decision' };
          stopFrames();
        }
        return false;
      }
      state = recover(state, now);
      lastFrame = now;
      audio.reset();
      pump();
      return true;
    }
    const result = step(state, since, now);
    state = result.state;
    if (!result.replayed) return false;
    lastFrame = now;
    audio.reset(state.phase === 'review');
    pump();
    return true;
  }

  /** One frame of the chain: advance before anything is judged, then paint. */
  function frame(gen) {
    frameId = 0;
    if (disposed) return;
    if (!state) {
      stopFrames();
      return;
    }
    clock = performance.now();
    const replayed = sync(clock);
    if (!replayed) {
      lastFrame = clock;
      pump();
    }
    // The finished run latches before the transition publishes: a
    // listener may restart or dispose during that dispatch, and the
    // captured report still leaves the host exactly once.
    const finishing = state.phase === 'results';
    const report = finishing ? latchFinish() : null;
    render();
    if (finishing) {
      if (report) {
        host.dispatchEvent(
          new CustomEvent('game-result', {
            detail: report,
            bubbles: true,
            composed: true,
          }),
        );
      }
      // The chain is at rest at results whatever the listeners did.
      return;
    }
    // render dispatched game-state; a listener may have paused,
    // restarted or disposed, and the generation says so.
    if (gen !== generation) return;
    if (state?.phase === 'decision') {
      // The cutoff freezes the candidate and ends the chain.
      stopFrames();
      return;
    }
    schedule();
  }

  /**
   * Paints the live snapshot — or the idle scene before one exists — and
   * publishes the host status its phase maps to. A suspended run
   * publishes paused literally and freezes the scene through the view;
   * a frozen calibration decision publishes idle.
   */
  function render() {
    if (disposed) return;
    const phase = state ? state.phase : 'idle';
    const paused = Boolean(pausedSnapshot);
    const model = state
      ? {
        ...state,
        elapsed: Math.max(0, Math.round(clock - state.origin)),
        sound: soundOn,
        practice,
        paused,
      }
      : {
        mode: tempoName(),
        offset,
        origin: clock,
        round: 0,
        phase: 'idle',
        attempts: [],
        records: [],
        stats: totals([]),
        elapsed: 0,
        sound: soundOn,
        practice,
        paused: false,
      };
    view.render(model);
    let next = HOST_STATES[phase] || 'idle';
    if (paused) next = 'paused';
    publish(next);
  }

  /**
   * Opens one run at the current instant. The origin seeds from the same
   * clock the frames read, the audio rewinds and pumps synchronously at
   * the new phase origin, the element takes focus so the scoped keys land
   * and the chain starts.
   */
  function start() {
    if (disposed) return;
    const gen = generation;
    clock = performance.now();
    state = begin(tempoName(), offset, clock);
    // A fresh run may finish and report exactly once more.
    finished = false;
    startClock(gen);
  }

  // Play, Calibrate and Retry hide the activating button. Restore scoped
  // keyboard input after rendering, before scheduling the first frame.
  function startClock(gen) {
    lastFrame = clock;
    audio.reset();
    pump();
    render();
    if (generation !== gen) return;
    if (typeof host.focus === 'function') host.focus();
    if (generation === gen) schedule();
  }

  /**
   * Opens a fresh calibration session: the fixed 600 ms pulses run from a
   * new origin, the samples clear and the saved correction plays no part.
   */
  function startCalibration() {
    if (disposed) return;
    const gen = generation;
    clock = performance.now();
    state = {
      mode: tempoName(),
      offset,
      origin: clock,
      round: 0,
      phase: 'calibrating',
      attempts: [],
      records: [],
      stats: totals([]),
      times: [],
    };
    startClock(gen);
  }

  /**
   * One pad tap. A replay provoked by this very tap discards it, an event
   * preceding the new origin is rejected, calibration records the raw
   * elapsed without the correction and without pad audio, and practice on
   * the idle scene never touches the score.
   *
   * @param {string} key One of A, S, D or F
   * @param {number} at Monotonic event timestamp
   * @param {number} now The clock at handler entry
   */
  function onPad(key, at, now) {
    // A suspended run blocks every gameplay input.
    if (disposed || pausedSnapshot) return;
    clock = now;
    if (state?.phase === 'decision' || state?.phase === 'results') return;
    if (!state) {
      practice = practice.concat(key).slice(-PRACTICE_MARKS);
      audio.hit(key);
      render();
      return;
    }
    if (sync(now) || state.phase === 'decision') {
      render();
      return;
    }
    if (at < state.origin) return;
    if (state.phase === 'calibrating') {
      state = { ...state, times: state.times.concat(Math.round(at - state.origin)) };
    } else {
      const next = attempt(state, key, at, now);
      if (next.attempts.length > state.attempts.length) audio.hit(key);
      state = next;
    }
    render();
  }

  /**
   * The menu sink. Play and Play again open a run, Calibrate opens a
   * fresh session, Sound flips the shared engine at once, and the three
   * calibration decisions close the session back on the idle scene: Use
   * saves a valid correction, Reset saves zero and Retry starts fresh.
   *
   * @param {string} action The menu action name from the view
   */
  function onAction(action) {
    if (disposed) return;
    if (action === 'sound') {
      soundOn = !soundOn;
      current.sound = soundOn;
      audio.enable(soundOn, { gesture: true });
      render();
      return;
    }
    // A suspended run keeps only its sound toggle usable.
    if (pausedSnapshot) return;
    if (action === 'play' || action === 'again') {
      start();
      return;
    }
    if (action === 'calibrate') {
      startCalibration();
      return;
    }
    if (state?.phase !== 'decision') return;
    const { candidate } = calibrate(state.times);
    if (action === 'retry') {
      startCalibration();
      return;
    }
    if (action === 'use') {
      // Insufficient samples leave the prior correction untouched.
      if (candidate === null) return;
      offset = candidate;
    } else if (action === 'reset') {
      offset = 0;
    } else {
      return;
    }
    state = null;
    lastFrame = null;
    stopFrames();
    render();
  }

  /**
   * Suspends the live run: the generation retires every queued frame,
   * the frames cancel, the engine stops its queued voices and the
   * snapshot waits for a resume that recovers exactly once. A second
   * pause, or a pause with nothing live to suspend, is redundant and
   * ignored.
   */
  function pause() {
    if (disposed || pausedSnapshot) return;
    if (!state || state.phase === 'decision' || state.phase === 'results') return;
    generation += 1;
    stopFrames();
    pausedSnapshot = state;
    audio.reset();
    render();
  }

  /**
   * Recovers the suspended run exactly once: recover re-anchors the
   * snapshot at the resume instant regardless of any gap, the audio
   * rewinds for the replayed work and the chain restarts. A resume
   * with nothing suspended is redundant and ignored.
   */
  function resume() {
    if (disposed || !pausedSnapshot) return;
    const gen = generation;
    const snapshot = pausedSnapshot;
    pausedSnapshot = null;
    clock = performance.now();
    state = recover(snapshot, clock);
    lastFrame = clock;
    audio.reset(state.phase === 'review');
    pump();
    render();
    // render dispatched game-state; a listener may have acted, and the
    // generation says so before the chain restarts.
    if (gen !== generation) return;
    schedule();
  }

  /**
   * Clears the run back to the idle scene, keeping the correction and
   * every per-mode best. The generation retires queued frames and the
   * engine stops before the scene repaints; a suspended run stops
   * being suspended.
   */
  function resetToIdle() {
    generation += 1;
    stopFrames();
    audio.reset();
    pausedSnapshot = null;
    finished = false;
    state = null;
    lastFrame = null;
    render();
  }

  /** The host restart control: the run clears to idle. */
  function restart() {
    if (disposed) return;
    resetToIdle();
  }

  /**
   * Merges new params over the live ones. A sound change reaches the
   * shared engine at once; a tempo change resets the run to idle even
   * while it is suspended, and the scheduler's tempo copy advances
   * with it.
   *
   * @param {{mode?: 'grove'|'dusk', sound?: boolean}} [next] the params
   *   to merge over the current ones
   */
  function setParams(next) {
    if (disposed) return;
    const merged = { ...current, ...next };
    const mode = TEMPOS[merged.mode] ? merged.mode : meta.params.mode.default;
    const sound = merged.sound !== false;
    const tempoChanged = mode !== current.mode;
    const soundChanged = sound !== soundOn;
    current = { mode, sound };
    audioParams.mode = mode;
    if (soundChanged) {
      soundOn = sound;
      audio.enable(soundOn);
    }
    if (tempoChanged) resetToIdle();
    else if (soundChanged) render();
  }

  /**
   * Latches the finished run before its transition publishes: the latch
   * sets, the mode's best absorbs the final score and the report is
   * captured, so a listener that restarts or disposes during the
   * game-state dispatch cannot cost the run its single result.
   *
   * @returns {object|null} the captured report, or null when the run
   *   has already latched
   */
  function latchFinish() {
    if (finished || !state) return null;
    finished = true;
    best[state.mode] = Math.max(best[state.mode] || 0, state.stats.score);
    return {
      name: 'echo',
      mode: state.mode,
      stats: state.stats,
      best: best[state.mode],
    };
  }

  /**
   * Retires the instance: the generation invalidates, the chain stops,
   * the pad listeners go, the view node leaves the host and the shared
   * engine closes. Safe twice.
   */
  function dispose() {
    if (disposed) return;
    disposed = true;
    generation += 1;
    stopFrames();
    unbind();
    view.dispose();
    audio.dispose();
  }

  // The mount paints the idle scene and announces itself before any
  // control can act; the host owns game-ready.
  render();

  return { pause, resume, restart, setParams, dispose };
}