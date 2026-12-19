// The hands on the wheel: the keyboard's held keys and the thumbs' held
// pads, sampled together on the host's tick. Nothing here owns a clock or a
// run state — the host calls sample() and steps the rules with the result —
// so this module is pure wiring over one root element.
//
// The root is the focusable game surface: its [data-action] buttons are
// bound, its keys are heard, it takes focus at launch, and every driving-pad
// press takes it back. A key belongs to the host only while it is unmodified,
// unrepeated and not activating a focused button — Enter and Space on a
// button are that button's own activation, and the native click that follows
// is the command. Only a key the host really takes has its default
// prevented, so an unmapped or exempt press passes through untouched.
//
// Holds ride two independent sources: held keyboard codes in one set, and one
// entry per captured pointer in another, keyed by pointer id and bound to the
// pad it landed on. A driving pad captures each pointer that lands on it and
// forgets exactly that pointer on up, cancel or lost capture, so a second
// thumb on another pad is never disturbed and a duplicate lost capture after
// a cancel finds nothing left to forget. sample() ORs the two sources per
// control.
//
// Recovery is not a hold: C and the recover pad each queue one recovery that
// sample() consumes on the next tick. Start, restart and pause ride Enter, R
// and P — or their buttons' clicks — and reach onAction at once.
//
// clear() is the piece boundary: it empties both maps and the queue before it
// releases the remaining captures, which is what the host calls on blur,
// pause and reset. dispose() adds removing every listener and restoring each
// pad's prior touch-action, and is safe twice.

/** The controls a sample carries; these three pads hold rather than tap. */
const HOLDS = Object.freeze(['left', 'right', 'slide']);

/** Keyboard codes that hold a control while they are down. */
const HOLD_KEYS = Object.freeze({
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'slide',
});

/** The key that queues a recovery until the next sample consumes it. */
const QUEUE_KEY = 'KeyC';

/** The keys that send a moment to onAction at once. */
const MOMENT_KEYS = Object.freeze({
  Enter: 'start',
  KeyR: 'restart',
  KeyP: 'pause',
});

/** The buttons whose click sends a moment at once. */
const MOMENT_BUTTONS = Object.freeze(['start', 'restart', 'pause']);

/**
 * @typedef {'start'|'restart'|'pause'} Moment
 */

/**
 * @typedef {(moment: Moment) => void} OnAction
 */

/**
 * @typedef {object} Sample
 * @property {boolean} left Steer left: a held key or a captured pad.
 * @property {boolean} right Steer right: a held key or a captured pad.
 * @property {boolean} slide Hold the slide: a held key or a captured pad.
 * @property {boolean} recover One queued recovery, consumed by this sample.
 */

/** Whether a button, or an ancestor of one, is the far end of this event. */
function onButton(target) {
  return typeof target === 'object' && target !== null
    && typeof target.closest === 'function'
    && target.closest('button') !== null;
}

/** Take the pointer capture, best effort: a pad may not support it. */
function grab(pad, pointerId) {
  if (typeof pad.setPointerCapture !== 'function') return;
  try {
    pad.setPointerCapture(pointerId);
  } catch {
    // A capture that cannot be taken still holds through the pad itself.
  }
}

/** Give the pointer capture back, best effort: it may already be gone. */
function release(pad, pointerId) {
  if (typeof pad.releasePointerCapture !== 'function') return;
  try {
    pad.releasePointerCapture(pointerId);
  } catch {
    // Already released, or never taken.
  }
}

/**
 * Bind one Dusk Drift cockpit's controls. Every scoped [data-action] button
 * is bound: the driving pads hold their captured pointers and take
 * touch-action none, the recover pad queues one recovery per click, and the
 * moment buttons send their moment at once. Keys are scoped to the root: the
 * steering pair and the slide hold while their keys are down, C queues one
 * recovery, and Enter, R and P send 'start', 'restart' and 'pause' to
 * onAction immediately — repeats ignored, native button activation kept, and
 * only handled keys prevented. The root takes focus at launch and on every
 * driving-pad press. clear empties both maps and the queue before releasing
 * the remaining captures; dispose adds removing every listener and restoring
 * each pad's prior touch-action.
 * @param {HTMLElement} root the focusable game surface the buttons live in
 * @param {OnAction} onAction called at once with each moment
 * @param {HTMLElement} [host] keyboard focus target enclosing the controls
 * @returns {{ sample: () => Sample, clear: () => void, dispose: () => void }}
 */
export function bindInput(root, onAction, host = root) {
  // The held keyboard codes, one entry per captured pointer, and the single
  // queued recovery — all three wiped by clear() before any capture lets go.
  const heldKeys = new Set();
  const pointers = new Map();
  let queuedRecover = false;
  let disposed = false;
  const bound = [];

  /** Listen, and remember enough to stop listening again. */
  function on(target, type, handler) {
    target.addEventListener(type, handler);
    bound.push([target, type, handler]);
  }

  /** Forget one pointer, and release its capture when it landed on this pad. */
  function dropPointer(pad, event) {
    const entry = pointers.get(event.pointerId);
    if (entry === undefined || entry.pad !== pad) return;
    pointers.delete(event.pointerId);
    release(pad, event.pointerId);
  }

  /** Empty both maps and the queue, then let every remaining capture go. */
  function clear() {
    const captured = Array.from(pointers.entries());
    pointers.clear();
    heldKeys.clear();
    queuedRecover = false;
    // The map is already empty when the captures let go, so the
    // lostpointercapture events they raise find nothing left to forget.
    for (const [pointerId, entry] of captured) release(entry.pad, pointerId);
  }

  function onKeyDown(event) {
    const code = event.code;
    const hold = HOLD_KEYS[code];
    const moment = MOMENT_KEYS[code];
    if (hold === undefined && moment === undefined && code !== QUEUE_KEY) return;
    // OS repeats and modified chords never queue, hold or fire.
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    // A focused button keeps its own Enter and Space: the native click that
    // follows is the command, and the key itself is left alone.
    if ((code === 'Enter' || code === 'Space') && onButton(event.target)) return;
    if (moment !== undefined) {
      event.preventDefault();
      onAction(moment);
      return;
    }
    if (code === QUEUE_KEY) {
      queuedRecover = true;
      event.preventDefault();
      return;
    }
    heldKeys.add(code);
    event.preventDefault();
  }

  function onKeyUp(event) {
    heldKeys.delete(event.code);
  }

  // The scoped [data-action] buttons. Only the driving pads take
  // touch-action none — each remembering the one it wore before — so the
  // utility buttons never lock the viewport.
  const padStyles = [];
  for (const button of root.querySelectorAll('[data-action]')) {
    const control = button.getAttribute('data-action');
    if (HOLDS.includes(control)) {
      padStyles.push([button, button.style.touchAction]);
      button.style.touchAction = 'none';
      on(button, 'pointerdown', (event) => {
        host.focus({ preventScroll: true });
        if (!pointers.has(event.pointerId)) {
          pointers.set(event.pointerId, { pad: button, control });
          grab(button, event.pointerId);
        }
        event.preventDefault();
      });
      on(button, 'pointerup', (event) => dropPointer(button, event));
      on(button, 'pointercancel', (event) => dropPointer(button, event));
      on(button, 'lostpointercapture', (event) => dropPointer(button, event));
    } else if (control === 'recover') {
      on(button, 'click', () => {
        queuedRecover = true;
      });
    } else if (MOMENT_BUTTONS.includes(control)) {
      on(button, 'click', () => onAction(control));
    }
  }

  // A key released outside the host won't send its keyup here.
  on(host, 'keydown', onKeyDown);
  on(host, 'keyup', onKeyUp);
  on(host, 'focusout', event => {
    if (!host.contains(event.relatedTarget)) clear();
  });
  on(window, 'blur', () => clear());

  // The root is the focusable game surface: it takes focus at launch, and
  // every driving-pad press above takes it back.
  if (host.tabIndex < 0) host.tabIndex = 0;
  host.focus({ preventScroll: true });

  /**
   * One tick's controls: the OR of held keys and captured pointers per hold,
   * plus the queued recovery consumed here.
   * @returns {Sample}
   */
  function sample() {
    const heldPads = new Set();
    for (const entry of pointers.values()) heldPads.add(entry.control);
    const recover = queuedRecover;
    queuedRecover = false;
    return {
      left: heldKeys.has('ArrowLeft') || heldKeys.has('KeyA') || heldPads.has('left'),
      right: heldKeys.has('ArrowRight') || heldKeys.has('KeyD') || heldPads.has('right'),
      slide: heldKeys.has('Space') || heldPads.has('slide'),
      recover,
    };
  }

  /** Let go of everything, stop listening and restore the pads; safe twice. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    clear();
    for (const [target, type, handler] of bound) {
      target.removeEventListener(type, handler);
    }
    bound.length = 0;
    // Every driving pad goes back to the touch-action it wore before
    // binding, so the released root keeps none of ours.
    for (const [button, prior] of padStyles) button.style.touchAction = prior;
    padStyles.length = 0;
  }

  return { sample, clear, dispose };
}