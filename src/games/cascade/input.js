// The hands on the glass: one door for the keyboard and one for the touch
// pads, and both end in the same queue. Nothing here reads or writes the run
// state — the host drains a list of commands on its own tick and steps the
// rules with it — so this module owns no clock, no board and no timers.
//
// Three public pieces. HELD_PADS names the pads that hold rather than tap,
// and bindInput(element, pads, callbacks) wires the whole thing up and hands
// back drain, clear and dispose.
//
// A key belongs to the host only while it is unmodified, unrepeated and not
// landing on a focused button: Space and Enter on a button are that button's
// own activation, so they are left alone and the native click does the work,
// while the arrows belong to the host even with a pad focused. Only a key the
// host really takes has its default prevented, so a shortcut, an OS repeat or
// a press heard during the fracture all pass through untouched.
//
// Commands ride one FIFO. A fresh press of a direction queues one shift at
// once and takes the repeat clock over at age zero; every later drain advances
// that clock, and when it comes due the repeat rides out with that drain —
// behind whatever the queue held and the sampled drop key, never re-queued —
// at fifteen ticks and every five after.
// The newest held direction owns the clock, so a second direction pressed over
// the first takes it over, and letting the winner go hands the clock back to
// the older direction with a fresh delay and no press of its own. Releasing
// anything never takes a command out of the queue: a quick tap that is gone
// before the next drain still arrives once, and nothing synthetic arrives with
// the keyup.
//
// Down is not a command of its own but a flag the drain samples, so the drop
// key can be held across ticks without filling the queue. Start and pause are
// heard in every phase and the rest only while the run is falling, which is
// what makes a press attempted during the crack simply not happen.
//
// Pads split the same way. A held pad captures its pointer on pointerdown and
// lets go on up, cancel or lost capture, and the click that follows a pointer
// press is swallowed so one tap is never counted twice; a cancel or a lost
// capture that ends the press without a click leaves no mark behind, so a
// later keyboard tap is still heard. A keyboard-generated click on a held pad
// is a tap instead — exactly one shift and no hold. A tap
// pad captures nothing and takes its command from the click, keyboard or
// pointer alike. Focus leaving the whole host lets go of every hold.
//
// clear() is the piece boundary: it drops the queue, the ages, every source
// and every capture at once, which is what the host calls when a piece locks
// and when the run pauses or restarts, so nothing queued or held survives into
// the next piece. dispose() adds removing the listeners.

// The command each pad carries. A pad the run has no use for is simply not
// bound, so a host may hand over any subset.
const PAD_COMMANDS = Object.freeze({
  left: 'left',
  turn: 'turn',
  right: 'right',
  down: 'down',
  slam: 'slam',
  pause: 'pause',
});

// The commands a key carries, by code. Start rides Enter and pause rides P.
const KEY_COMMANDS = Object.freeze({
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'turn',
  ArrowDown: 'down',
  Space: 'slam',
  Enter: 'start',
  NumpadEnter: 'start',
  KeyP: 'pause',
});

// The directions that own the repeat clock, and the commands whose pads hold
// rather than tap: the two directions plus the drop key.
const DIRECTIONS = Object.freeze(['left', 'right']);
const HELD_COMMANDS = Object.freeze(['left', 'right', 'down']);

// The commands a falling run is needed for. Start and pause are heard in
// every phase, so a restart never waits on the well.
const GAMEPLAY = Object.freeze(['left', 'right', 'turn', 'slam', 'down']);

// The commands Space and Enter carry on a focused button, which the button
// activates itself.
const ACTIVATES = Object.freeze(['slam', 'start']);

// The repeat: the first shift rides with the press itself at age zero, the
// next arrives fifteen ticks later and every five after that.
const REPEAT_FIRST = 15;
const REPEAT_EVERY = 5;

/** The pads that hold a direction or the drop key rather than tapping once. */
export const HELD_PADS = Object.freeze(
  Object.keys(PAD_COMMANDS).filter((name) => HELD_COMMANDS.includes(PAD_COMMANDS[name])),
);

/** Whether a repeat is due at this age, zero meaning the press itself. */
function due(age) {
  return age >= REPEAT_FIRST && (age - REPEAT_FIRST) % REPEAT_EVERY === 0;
}

/** Whether a button, or an ancestor of one, is the far end of this event. */
function onButton(target) {
  return typeof target === 'object' && target !== null
    && typeof target.closest === 'function'
    && target.closest('button') !== null;
}

/** Take the pointer capture, best effort: a pad may not support it. */
function grab(element, pointerId) {
  if (typeof element.setPointerCapture !== 'function') return;
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // A capture that cannot be taken still holds through the element itself.
  }
}

/** Give the pointer capture back, best effort: it may already be gone. */
function drop(element, pointerId) {
  if (typeof element.releasePointerCapture !== 'function') return;
  try {
    element.releasePointerCapture(pointerId);
  } catch {
    // Already released, or never taken.
  }
}

/**
 * Bind the keyboard and the pads of one host. Every press becomes a command
 * in a single FIFO that drain empties, oldest first, with the held drop key
 * sampled onto the end and a due repeat behind it. Presses are heard only while callbacks.running() is
 * true and only from an unmodified, unrepeated key that is not activating a
 * focused button; start and pause are the exceptions and are heard in every
 * phase. Each drain advances the repeat clock of the newest held direction —
 * the first shift rides with the press, the next lands fifteen ticks later and
 * every five after — and hands back a fresh array. clear drops the queue, the
 * ages, the sources and the captures, and dispose adds removing the
 * listeners.
 * @param {EventTarget} element the host the keys are scoped to
 * @param {Object<string, EventTarget>} pads one element per pad name: left,
 *   turn, right, down, slam, pause. A missing pad is simply not bound.
 * @param {{ running: () => boolean }} callbacks whether the run is falling
 * @returns {{ drain: () => string[], clear: () => void, dispose: () => void }}
 */
export function bindInput(element, pads, callbacks) {
  const live = () => (typeof callbacks.running === 'function' ? Boolean(callbacks.running()) : true);

  // The queue, the press sources by id, the pointer captures by pad name, the
  // pads waiting to swallow the click of their pointer press — cleared when a
  // cancel or a lost capture ends the press without one — the commands held
  // right now, the press counter, the newest held direction and its age.
  const queue = [];
  const sources = new Map();
  const grabbed = new Map();
  const pressed = new Set();
  const held = new Set();
  const bound = [];
  let order = 0;
  let winner = null;
  let age = null;

  /** Listen, and remember enough to stop listening again. */
  function on(target, type, handler) {
    target.addEventListener(type, handler);
    bound.push([target, type, handler]);
  }

  /** The direction of the newest source still held, or null for none. */
  function newest() {
    let best = null;
    for (const source of sources.values()) {
      if (!DIRECTIONS.includes(source.command)) continue;
      if (best === null || source.order > best.order) best = source;
    }
    return best === null ? null : best.id;
  }

  /** Whether any source still holds this command. */
  function stillHeld(command) {
    for (const source of sources.values()) {
      if (source.command === command) return true;
    }
    return false;
  }

  /**
   * Record one press against its physical source. A direction takes the
   * repeat clock over and queues its shift, a tap only queues, and the drop
   * key is held but never queued.
   */
  function press(id, command) {
    order += 1;
    sources.set(id, { id, command, order });
    if (HELD_COMMANDS.includes(command)) held.add(command);
    if (command === 'down') return;
    queue.push(command);
    if (!DIRECTIONS.includes(command)) return;
    winner = newest();
    age = 0;
  }

  /** Forget one source, and hand the repeat clock back when it owned it. */
  function release(id) {
    const source = sources.get(id);
    if (source === undefined) return;
    sources.delete(id);
    if (!HELD_COMMANDS.includes(source.command)) return;
    if (!stillHeld(source.command)) held.delete(source.command);
    if (!DIRECTIONS.includes(source.command) || id !== winner) return;
    // The winner is gone: the older direction it covered takes the clock over
    // from zero, and nothing is queued for it on the way.
    winner = newest();
    age = winner === null ? null : 0;
  }

  /** Let go of a pad's pointer capture and forget the pad as held. */
  function ungrab(name) {
    const pointerId = grabbed.get(name);
    if (pointerId === undefined) return;
    grabbed.delete(name);
    drop(pads[name], pointerId);
  }

  /**
   * Queue one command from a click. A tap pad always takes it; a held pad
   * takes only a keyboard-generated click, and only when no pointer press on
   * that pad has already carried the same tap.
   */
  function tap(name, command, event) {
    if (HELD_COMMANDS.includes(command)) {
      if (pressed.has(name)) {
        pressed.delete(name);
        return;
      }
      if (Number(event.detail) > 0) return;
    }
    if (!live() && GAMEPLAY.includes(command)) return;
    queue.push(command);
  }

  /** Drop everything: the queue, the ages, the sources and the captures. */
  function clear() {
    queue.length = 0;
    sources.clear();
    held.clear();
    pressed.clear();
    winner = null;
    age = null;
    for (const name of Array.from(grabbed.keys())) ungrab(name);
  }

  function onKey(event) {
    const command = KEY_COMMANDS[event.code];
    if (command === undefined) return;
    // A button keeps its own activation: Space and Enter on a focused button
    // are that button's, and the click it fires is the command.
    if (ACTIVATES.includes(command) && onButton(event.target)) return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (!live() && GAMEPLAY.includes(command)) return;
    const id = `key:${event.code}`;
    if (!sources.has(id)) press(id, command);
    event.preventDefault();
  }

  function onKeyUp(event) {
    release(`key:${event.code}`);
  }

  function onFocusOut(event) {
    const next = event.relatedTarget;
    if (next !== null && next !== undefined && element.contains(next)) return;
    // Focus left the whole host: nothing stays held and nothing stays queued.
    clear();
  }

  for (const name of Object.keys(pads)) {
    const command = PAD_COMMANDS[name];
    if (command === undefined) continue;
    const pad = pads[name];
    on(pad, 'click', (event) => tap(name, command, event));
    if (!HELD_COMMANDS.includes(command)) continue;

    const onDown = (event) => {
      if (!live()) return;
      const id = `pointer:${name}:${event.pointerId}`;
      pressed.add(name);
      grab(pad, event.pointerId);
      grabbed.set(name, event.pointerId);
      if (sources.has(id)) return;
      press(id, command);
      event.preventDefault();
    };
    const onUp = (event) => {
      ungrab(name);
      release(`pointer:${name}:${event.pointerId}`);
    };
    // A cancel and a lost capture end the press without a click ever
    // following, so the pad must not keep its duplicate mark: a later
    // keyboard tap on it is a real tap, not a swallowed duplicate.
    const onGone = (event) => {
      onUp(event);
      pressed.delete(name);
    };
    on(pad, 'pointerdown', onDown);
    on(pad, 'pointerup', onUp);
    on(pad, 'pointercancel', onGone);
    on(pad, 'lostpointercapture', onGone);
  }

  on(element, 'keydown', onKey);
  on(element, 'keyup', onKeyUp);
  on(element, 'focusout', onFocusOut);

  /**
   * The commands for one tick: whatever the queue holds in the order it
   * arrived, the held drop key sampled onto the end, and the repeat of the
   * newest held direction behind both when it comes due — appended straight
   * to the batch, never pushed back through the queue. The clock is advanced
   * and a fresh array is handed back every call.
   * @returns {string[]}
   */
  function drain() {
    const actions = queue.splice(0, queue.length);
    if (held.has('down')) actions.push('down');
    const owner = winner === null ? null : sources.get(winner);
    if (owner !== null && owner !== undefined && age !== null && due(age)) {
      actions.push(owner.command);
    }
    if (age !== null) age += 1;
    return actions;
  }

  /** Let go of everything and stop listening, for the unmount. */
  function dispose() {
    clear();
    for (const [target, type, handler] of bound) {
      target.removeEventListener(type, handler);
    }
    bound.length = 0;
  }

  return { drain, clear, dispose };
}