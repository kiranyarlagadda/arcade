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
// Holds ride independent sources: held keyboard codes in one set, and one
// entry per captured pointer in another, keyed by pointer id and bound to the
// pad it landed on. A driving pad captures each pointer that lands on it and
// forgets exactly that pointer on up, cancel or lost capture, so a second
// thumb on another pad is never disturbed and a duplicate lost capture after
// a cancel finds nothing left to forget. sample() ORs every source per
// control.
//
// A pad that keeps focus keeps its native activation as well. Enter and Space
// on a focused driving pad belong to that pad: the key is never taken and
// never prevented, and the pad's own control holds for as long as that key
// stays down, until the keyup that lifts it, a blur, a clear or a disposal.
// The click the browser raises after the key is left to itself, so a
// keyboard press is never counted twice and a pointer tap stays with its
// capture.
//
// Recovery is not a hold: C and the recover pad each queue one recovery that
// sample() consumes on the next tick. Start, restart and pause ride Enter, R
// and P — or their buttons' clicks — and reach onAction at once.
//
// clear() is the piece boundary: it empties the held keys, the pad holds, the
// captures and the queue before it releases the remaining captures, which is
// what the host calls on blur, pause and reset. dispose() adds removing every
// listener and restoring each pad's prior touch-action, and is safe twice.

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
 * @property {boolean} left Steer left: a held key, a captured pad or a
 *   driving pad holding while its own key is down.
 * @property {boolean} right Steer right: the same three sources.
 * @property {boolean} slide Hold the slide: the same three sources.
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
 * is bound: the driving pads hold their captured pointers, take touch-action
 * none and hold their own control while their own Enter or Space is down,
 * the recover pad queues one recovery per click, and the moment buttons send
 * their moment at once. Keys are scoped to the root: the steering pair and
 * the slide hold while their keys are down, C queues one recovery, and
 * Enter, R and P send 'start', 'restart' and 'pause' to onAction immediately,
 * with repeats ignored, native button activation kept and only handled keys
 * prevented. Enter and Space on a focused driving pad are never prevented and
 * hold that pad until the key lifts on it. The root takes focus at launch and
 * on every driving-pad press. clear empties the held keys, the pad holds, the
 * captures and the queue before releasing the remaining captures; dispose
 * adds removing every listener and restoring each pad's prior touch-action.
 * @param {HTMLElement} root the focusable game surface the buttons live in
 * @param {OnAction} onAction called at once with each moment
 * @param {HTMLElement} [host] keyboard focus target enclosing the controls
 * @returns {{ sample: () => Sample, clear: () => void, dispose: () => void }}
 */
export function bindInput(root, onAction, host = root) {
  // The held keyboard codes, one entry per captured pointer, one entry per
  // driving pad holding while its own key is down, and the single queued
  // recovery: clear() wipes all four before any capture lets go.
  const heldKeys = new Set();
  const pointers = new Map();
  const keyHolds = new Map();
  const padControls = new Map();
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

  /** Hold one driving pad's control while one of its own keys stays down. */
  function arm(pad, control, code) {
    let entry = keyHolds.get(pad);
    if (entry === undefined) {
      entry = { control, codes: new Set() };
      keyHolds.set(pad, entry);
    }
    entry.codes.add(code);
  }

  /** Empty every hold and the queue, then let every capture go. */
  function clear() {
    const captured = Array.from(pointers.entries());
    pointers.clear();
    heldKeys.clear();
    keyHolds.clear();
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
    // A focused driving pad keeps its own Enter and Space: the key is left
    // unprevented for the native activation, and the pad holds its own
    // control for as long as that key stays down on it.
    if (code === 'Enter' || code === 'Space') {
      const control = padControls.get(event.target);
      if (control !== undefined) {
        arm(event.target, control, code);
        return;
      }
      // Any other focused button keeps its activation too, click and all.
      if (onButton(event.target)) return;
    }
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
    // The keyup that lifts a pad's own Enter or Space is what releases its
    // hold, matched by code alone: a key released after the focus moved to
    // another control still lets the pad go rather than holding it forever.
    for (const [pad, entry] of keyHolds) {
      if (!entry.codes.delete(event.code)) continue;
      if (entry.codes.size === 0) keyHolds.delete(pad);
    }
  }

  // The scoped [data-action] buttons. Only the driving pads take
  // touch-action none — each remembering the one it wore before — so the
  // utility buttons never lock the viewport.
  const padStyles = [];
  for (const button of root.querySelectorAll('[data-action]')) {
    const control = button.getAttribute('data-action');
    if (HOLDS.includes(control)) {
      padStyles.push([button, button.style.touchAction]);
      padControls.set(button, control);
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
   * One tick's controls: the OR of the held keys, the captured pads and the
   * pads holding their own key, plus the queued recovery consumed here.
   * @returns {Sample}
   */
  function sample() {
    const heldPads = new Set();
    for (const entry of pointers.values()) heldPads.add(entry.control);
    const keyedPads = new Set();
    for (const entry of keyHolds.values()) keyedPads.add(entry.control);
    const recover = queuedRecover;
    queuedRecover = false;
    return {
      left: heldKeys.has('ArrowLeft') || heldKeys.has('KeyA')
        || heldPads.has('left') || keyedPads.has('left'),
      right: heldKeys.has('ArrowRight') || heldKeys.has('KeyD')
        || heldPads.has('right') || keyedPads.has('right'),
      slide: heldKeys.has('Space') || heldPads.has('slide') || keyedPads.has('slide'),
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