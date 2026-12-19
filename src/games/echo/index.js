/**
 * The Echo Orchard controller. One instance per <arcade-game> element
 * composes the orchard view, the scoped pad adapter and the pulse
 * scheduler around a single performance.now origin. The frame chain
 * advances the pure run snapshot before anything is judged, recovers
 * interrupted work once a gap passes the threshold, and the calibration
 * session freezes its candidate at the cutoff before a run begins. The
 * correction stays in memory for this mount, practice never touches the
 * score, and dispose retires every owned resource.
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
 * @returns {{dispose: () => void}} the instance controls
 */
export function create({ container, params, element }) {
  const host = element || container;
  const view = createView(container, onAction);
  const audio = createAudio(host, params);
  // The pad adapter normalizes stamps against the clock at bind, so the
  // bind instant turns a normalized elapsed back into the absolute base
  // the round origin lives in.
  const bindClock = performance.now();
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
  let soundOn = params.sound !== false;
  /** Idle breast marks stamped in tap order. */
  let practice = [];
  /** The queued animation frame, 0 when none is pending. */
  let frameId = 0;
  /** The host status last published. */
  let published = null;

  /** The tempo preset in force, falling back to grove. */
  const tempoName = () => (TEMPOS[params.mode] ? params.mode : 'grove');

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
    frameId = requestAnimationFrame(frame);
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
    if (!calibrating && state.phase === 'results') return;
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
      if (now - since <= GAP_MS) return false;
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
  function frame() {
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
    render();
    if (state.phase === 'calibrating' && clock - state.origin >= CALIBRATION_MS) {
      // The cutoff freezes the candidate and ends the chain.
      stopFrames();
      return;
    }
    schedule();
  }

  /**
   * Paints the live snapshot — or the idle scene before one exists — and
   * publishes the host status its phase maps to.
   */
  function render() {
    if (disposed) return;
    const phase = state ? state.phase : 'idle';
    const model = state
      ? {
        ...state,
        elapsed: Math.max(0, Math.round(clock - state.origin)),
        sound: soundOn,
        practice,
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
      };
    view.render(model);
    publish(HOST_STATES[phase] || 'idle');
  }

  /**
   * Opens one run at the current instant. The origin seeds from the same
   * clock the frames read, the audio rewinds and pumps synchronously at
   * the new phase origin, the element takes focus so the scoped keys land
   * and the chain starts.
   */
  function start() {
    if (disposed) return;
    clock = performance.now();
    state = begin(tempoName(), offset, clock);
    lastFrame = clock;
    audio.reset();
    pump();
    render();
    if (typeof host.focus === 'function') host.focus();
    schedule();
  }

  /**
   * Opens a fresh calibration session: the fixed 600 ms pulses run from a
   * new origin, the samples clear and the saved correction plays no part.
   */
  function startCalibration() {
    if (disposed) return;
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
    lastFrame = clock;
    audio.reset();
    pump();
    render();
    schedule();
  }

  /**
   * One pad tap. A replay provoked by this very tap discards it, an event
   * preceding the new origin is rejected, calibration records the raw
   * elapsed without the correction and without pad audio, and practice on
   * the idle scene never touches the score.
   *
   * @param {string} key One of A, S, D or F
   * @param {number} elapsed The adapter's normalized elapsed
   * @param {number} now The clock at handler entry
   */
  function onPad(key, elapsed, now) {
    if (disposed) return;
    clock = now;
    const at = bindClock + elapsed;
    if (!state) {
      if (practice.length < PRACTICE_MARKS) practice = practice.concat([key]);
      audio.hit(key);
      render();
      return;
    }
    if (state.phase === 'calibrating') {
      if (at < state.origin || now - state.origin >= CALIBRATION_MS) return;
      if (sync(now)) return;
      state = { ...state, times: state.times.concat([at - state.origin]) };
      render();
      return;
    }
    if (sync(now)) return;
    if (at < state.origin) return;
    audio.hit(key);
    state = attempt(state, key, at, now);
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
    if (action === 'play' || action === 'again') {
      start();
      return;
    }
    if (action === 'calibrate') {
      startCalibration();
      return;
    }
    if (action === 'sound') {
      soundOn = !soundOn;
      audio.enable(soundOn);
      render();
      return;
    }
    if (!state || state.phase !== 'calibrating') return;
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
   * Retires the instance: the chain stops, the pad listeners go, the view
   * node leaves the host and the shared engine closes. Safe twice.
   */
  function dispose() {
    if (disposed) return;
    disposed = true;
    stopFrames();
    unbind();
    view.dispose();
    audio.dispose();
  }

  // The mount paints the idle scene and announces itself before any
  // control can act; the host owns game-ready.
  render();

  return { dispose };
}