/**
 * Switchyard — the cartridge mount. It owns the params, the shift clock,
 * the two pause flags, the phase machine, the events and the record. The
 * yard itself lives in rules.js and the pixels in view.js.
 */

import { command, initial, schedule, step } from './rules.js';
import { createPanel, outcomeHeadline } from './view.js';
import { mountSound } from '../../audio/sound.js';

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
// The cue each station plays when a ticket leaves through it, A, B, C.
const STATION_CUE = ['A', 'B', 'C'];

const MOUNT_CSS = `
/* A tall minimum height must not force the demo grid wider via 3:2. */
arcade-game:has(> .switchyard-mount) {
  aspect-ratio: auto;
  min-width: 0;
}
.switchyard-mount {
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-sizing: border-box;
  padding: 8px;
  font: 600 14px/1.2 system-ui, sans-serif;
  border-radius: 12px;
  background: #101827;
}
.switchyard-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: 8px;
  background: #101827;
}
.switchyard-start {
  min-height: 44px;
  min-width: 44px;
  padding: 6px 12px;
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
.switchyard-sound {
  min-height: 44px;
  min-width: 44px;
  padding: 6px 12px;
  border: 1px solid #718399;
  border-radius: 8px;
  background: #101827;
  color: #FFF2CF;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.switchyard-sound[aria-pressed="true"] {
  border-color: #71E3CA;
  color: #71E3CA;
}
.switchyard-sound:focus-visible {
  outline: 3px solid #FFBB52;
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

/**
 * The highest cleared score stored for one shift, or null when nothing
 * usable is stored. A record has to read as a whole, non-negative score:
 * an absent, blank, fractional, negative or nonfinite value counts as no
 * record at all. The read is guarded on its own, so a denied store is
 * simply no record and never stops a shift.
 * @param {string} mode
 * @returns {number|null}
 */
function bestFor(mode) {
  try {
    const raw = window.localStorage.getItem(BEST_PREFIX + mode);
    if (raw === null || raw === undefined) {
      return null;
    }
    const text = String(raw).trim();
    if (text === '') {
      return null;
    }
    const value = Number(text);
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

// The write is guarded separately from the read: a store that refuses
// writes still reports whatever score the run earned.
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
  // armed frame and the generation that retires it, the record, the latch
  // that lets one run publish once, the snapshot that run published, and
  // the disposal guard.
  let current = normalize(params);
  let yard = initial(current.mode);
  let phase = 'idle';
  let hostPaused = false;
  let manualPaused = false;
  let bank = 0;
  let previous = null;
  let frameId = null;
  let generation = 0;
  // Keep records for the lifetime of this mount, even across denied reads
  // and writes. A different shift has its own record.
  const bests = new Map();
  function rememberBest(mode, score) {
    const known = bests.get(mode) ?? null;
    if (score !== null && (known === null || score > known)) {
      bests.set(mode, score);
    }
    return bests.get(mode) ?? null;
  }
  rememberBest(current.mode, bestFor(current.mode));
  let finished = false;
  let resultDetail = null;
  let disposed = false;

  // Sound: one shared instance, the local enabled state M and the Sound
  // tap toggle, and the last sound value the host sent. Keeping the
  // received value separate lets an unchanged host param ride through a
  // mode change without undoing a local M toggle.
  let soundOn = current.sound;
  let receivedSound = current.sound;
  const sound = mountSound(host, meta.name, soundOn);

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
  const soundButton = document.createElement('button');
  soundButton.type = 'button';
  soundButton.className = 'switchyard-sound';
  soundButton.dataset.action = 'sound';
  soundButton.setAttribute('aria-pressed', String(soundOn));
  soundButton.textContent = 'Sound';
  bar.append(startButton, soundButton);
  const live = document.createElement('p');
  live.className = 'switchyard-live';
  live.setAttribute('aria-live', 'polite');
  root.append(style, bar);
  container.append(root);
  const panel = createPanel(root, container);
  bar.append(panel.root.querySelector('[data-punched]'));
  root.append(live);
  const pauseTap = panel.root.querySelector('[data-action="pause"]');
  // The routing taps live in the panel: Dispatch plus the three points.
  const yardTaps = ['dispatch', 'A', 'B', 'C']
    .map((action) => panel.root.querySelector(`[data-action="${action}"]`))
    .filter((button) => button !== null);

  function emit(type, detail) {
    host.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  function paint() {
    if (disposed) {
      return;
    }
    const remaining = Math.max(0, schedule(current.mode).ms - bank);
    panel.render(yard, phase, remaining, soundOn, resultDetail);
  }

  function syncSoundButton() {
    soundButton.setAttribute('aria-pressed', String(soundOn));
  }

  // Apply the enabled state. Enabling through a real gesture also unlocks
  // synchronously: the adapter's capture-phase listener already ran and
  // bailed while the switch was still off, so the context would otherwise
  // stay suspended. A host param change carries no gesture and never
  // fabricates one.
  function setSound(on, gesture) {
    soundOn = on;
    sound.setEnabled(on);
    if (gesture && on) {
      sound.unlock();
    }
    syncSoundButton();
  }

  function toggleSound() {
    setSound(!soundOn, true);
    paint();
  }

  // One tick of sound and speech. Committed exits are read off the
  // pre-step board in A, B, C order: a ticket leaving through its own
  // station rings that station's bell even when it was late, anything
  // else rings wrong and is announced on the polite live region the
  // moment it happens. A filled gate from the admission click follows,
  // then the jam cue. Net points never stand in for these individual
  // outcomes.
  function playTick(before, after) {
    for (let i = 1; i <= 3; i += 1) {
      const id = before.blocks[i];
      if (id !== null && (before.outMask & (1 << (i - 1))) !== 0) {
        const ticket = schedule(current.mode).tickets[id - 1];
        if (ticket.dest === i) {
          sound.play(STATION_CUE[i - 1]);
        } else {
          sound.play('wrong');
          live.textContent = `Ticket ${id} left at the wrong station.`;
        }
      }
    }
    if (after.launched > before.launched) {
      sound.play('click');
    }
    if (after.jam > before.jam) {
      sound.play('jam');
    }
  }

  function syncControls() {
    const running = phase === 'running';
    const paused = phase === 'paused';
    startButton.hidden = running || paused;
    startButton.textContent = phase === 'results' ? 'Retry' : 'Start';
    // Only a running shift can act on a routing command, so Dispatch and
    // the three points sit out every other phase instead of taking a tap
    // the phase guard would drop. Pause alone keeps Resume reachable.
    const focused = host.ownerDocument.activeElement;
    for (const button of yardTaps) {
      button.disabled = !running;
    }
    // A focused tap that just switched off would drop focus to the page and
    // take the keys with it, so focus goes back to the host instead.
    if (focused !== null && yardTaps.includes(focused) && focused.disabled) {
      host.focus();
    }
    if (pauseTap !== null) {
      pauseTap.disabled = !(running || paused);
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
    if (next === 'paused') {
      sound.stop();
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
      const before = yard;
      yard = step(yard);
      playTick(before, yard);
    }
    if (yard.outcome !== null) {
      finish();
      return;
    }
    paint();
    scheduleFrame();
  }

  // One run publishes exactly one result. The terminal phase, the halted
  // clock and the latch all land before any listener runs, and the
  // snapshot is built and frozen before it reaches anybody, so a later
  // retry can never reach back into the detail it already published.
  function finish() {
    if (disposed || finished) {
      return;
    }
    finished = true;
    const sheet = schedule(current.mode);
    // Only a clear earns a record, a record only ever climbs, and a
    // denied write still leaves the earned score to be reported.
    const stored = bestFor(current.mode);
    let best = rememberBest(current.mode, stored);
    if (yard.outcome === 'clear') {
      best = rememberBest(current.mode, yard.score);
      // A later clear can persist a previous record if its write failed.
      if (stored === null || best > stored) writeBest(current.mode, best);
    }
    const detail = Object.freeze({
      name: meta.name,
      mode: current.mode,
      stats: Object.freeze({
        outcome: yard.outcome,
        tick: yard.tick,
        score: yard.score,
        delivered: yard.delivered,
        late: yard.late,
        wrong: yard.wrong,
        unfinished: sheet.tickets.length - yard.delivered - yard.wrong,
      }),
      best,
    });
    resultDetail = detail;
    live.textContent = `${outcomeHeadline(detail.stats)} Score ${detail.stats.score}. Delivered ${detail.stats.delivered}. Late ${detail.stats.late}. Wrong ${detail.stats.wrong}. Unfinished ${detail.stats.unfinished}.`;
    setPhase('results');
    emit('game-result', detail);
  }

  // A reset clears the manual pause, the clock, the latch and the last
  // published snapshot, never the host suspension, and every record
  // belongs to the shift now in play.
  function reset() {
    manualPaused = false;
    bank = 0;
    previous = null;
    yard = initial(current.mode);
    rememberBest(current.mode, bestFor(current.mode));
    finished = false;
    resultDetail = null;
    live.textContent = '';
    sound.stop();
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
    if (disposed || phase !== 'running') {
      return;
    }
    const before = yard;
    yard = command(yard, action);
    // A point press that actually moved the switch clicks; a blocked
    // dispatch never reaches here as a flip and never admits on its own.
    if ((action === 'A' || action === 'B' || action === 'C') && yard.outMask !== before.outMask) {
      sound.play('click');
    }
    paint();
  }

  /**
   * The action one keydown drives, or null when the key is not ours to
   * take. Repeats, modified keys and an Enter or Space landing on a
   * focused button all belong to someone else. M never reaches here: it
   * toggles sound in onKeydown before this runs.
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
    if (action === 'sound') {
      toggleSound();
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
    // M toggles sound in any phase, outside the action map.
    if (event.key === 'm' || event.key === 'M') {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      toggleSound();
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
      // Only a value the host actually changed reaches the switch. An
      // unchanged sound param riding along with a mode change must not
      // undo a local M toggle, so it is compared against the last
      // received value rather than the local one.
      const soundChanged = next.sound !== receivedSound;
      current = next;
      if (soundChanged) {
        receivedSound = next.sound;
        setSound(next.sound, false);
      }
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
      sound.dispose();
      root.remove();
    },
  };
}