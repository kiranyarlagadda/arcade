/**
 * Physical input transfer for Undertow. One binder per game instance turns
 * focused-host keys and pad pointers into the stroke record the controller
 * reads with take(): an insertion-ordered held map keyed by physical code
 * or pointer id, plus a single pending press buffered for one tick even
 * when its source releases early.
 */

/** Physical keys and their strokes on the focused host. */
const KEY_DIRS = {
  ArrowUp: 'U',
  KeyW: 'U',
  ArrowDown: 'D',
  KeyS: 'D',
  ArrowLeft: 'L',
  KeyA: 'L',
  ArrowRight: 'R',
  KeyD: 'R',
};

/** The pad's four real buttons in strip order. */
const PAD_BUTTONS = [
  { dir: 'U', label: 'Up' },
  { dir: 'D', label: 'Down' },
  { dir: 'L', label: 'Left' },
  { dir: 'R', label: 'Right' },
];

/** Scoped pad styling: a horizontal strip of 44 px buttons in the palette. */
const PAD_CSS = `
.undertow-pad {
  display: flex;
  gap: 8px;
  touch-action: none;
}
.undertow-pad .undertow-key {
  flex: 1 1 0;
  padding: 0;
  min-width: 44px;
  min-height: 44px;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  color: #eef1f8;
  background: #102940;
  border: 2px solid #5eead4;
  border-radius: 8px;
  cursor: pointer;
}
.undertow-pad .undertow-key:active {
  background: #04050a;
  border-color: #ffb454;
}
.undertow-pad .undertow-key:focus-visible {
  outline: 2px solid #ffb454;
  outline-offset: 2px;
}
`;

let styleEl = null;
let styleRefs = 0;

/**
 * Binds the physical input of one game instance. The element is the
 * focusable host, the pad receives its four labeled buttons and the scoped
 * styling, and actions offers pressDown(), which synchronously attempts
 * the launch and reports success, and canSwim(), which reports whether
 * ordinary strokes are allowed. The binder returns take(), clear() and
 * dispose().
 * @param {HTMLElement} element the focusable host
 * @param {HTMLElement} pad the pad container receiving the four buttons
 * @param {{ pressDown: () => boolean, canSwim: () => boolean }} actions
 * @returns {{ take: () => string, clear: () => void, dispose: () => void }}
 */
export function bindInput(element, pad, actions) {
  /** @type {Map<string, string>} insertion-ordered held sources by id */
  const held = new Map();
  /** @type {{ id: string, dir: string } | null} the buffered newest press */
  let pending = null;
  /** @type {Map<string, HTMLElement>} live pointer captures by pointer id */
  const captures = new Map();
  const buttons = [];
  let disposed = false;

  pad.classList.add('undertow-pad');
  styleRefs += 1;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.textContent = PAD_CSS;
    document.head.append(styleEl);
  }
  for (const { dir, label } of PAD_BUTTONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'undertow-key';
    button.dataset.dir = dir;
    button.setAttribute('aria-label', label);
    button.textContent = label;
    pad.append(button);
    buttons.push(button);
  }

  const capture = (id, target) => {
    if (typeof target.setPointerCapture === 'function') {
      target.setPointerCapture(id);
      captures.set(id, target);
    }
  };
  const release = (id) => {
    const target = captures.get(id);
    captures.delete(id);
    if (target && typeof target.releasePointerCapture === 'function') {
      target.releasePointerCapture(id);
    }
  };

  /**
   * Records one fresh press, ignoring duplicates. A Down that launches
   * clears the older sources first and installs the hold without queuing
   * it; any other stroke the swim allows joins the held map as the
   * buffered newest press.
   * @param {string} id physical code or pointer id
   * @param {string} dir one of 'U', 'D', 'L' or 'R'
   */
  const pressSource = (id, dir) => {
    if (held.has(id)) return;
    if (dir === 'D') {
      if (actions.pressDown() === true) {
        held.clear();
        held.set(id, 'D');
        pending = null;
        return;
      }
    }
    if (!actions.canSwim()) return;
    held.set(id, dir);
    pending = { id, dir };
  };
  const releaseSource = (id) => {
    held.delete(id);
  };
  const cancelSource = (id) => {
    held.delete(id);
    if (pending && pending.id === id) pending = null;
  };

  const onKeyDown = (event) => {
    if (event.target !== element || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const dir = KEY_DIRS[event.code];
    if (!dir) return;
    event.preventDefault();
    if (event.repeat) return;
    pressSource(event.code, dir);
  };
  const onKeyUp = (event) => {
    if (!KEY_DIRS[event.code]) return;
    releaseSource(event.code);
  };
  const onBlur = () => clear();

  const padDir = (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    return button ? button.dataset.dir : undefined;
  };
  const onPointerDown = (event) => {
    const dir = padDir(event);
    if (!dir) return;
    element.focus();
    event.preventDefault();
    pressSource(event.pointerId, dir);
    // Launch clears the previous dive synchronously. Capture only the new hold.
    if (held.has(event.pointerId)) capture(event.pointerId, event.target.closest('button'));
  };
  const onPointerUp = (event) => {
    if (!padDir(event)) return;
    releaseSource(event.pointerId);
    release(event.pointerId);
  };
  const onPointerCancel = (event) => {
    if (!padDir(event)) return;
    cancelSource(event.pointerId);
    release(event.pointerId);
  };
  const onLostCapture = (event) => {
    captures.delete(event.pointerId);
    if (held.has(event.pointerId)) cancelSource(event.pointerId);
  };
  const onClick = (event) => {
    const dir = padDir(event);
    if (!dir || event.detail !== 0) return;
    pressSource('pad-key', dir);
    releaseSource('pad-key');
  };

  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('keyup', onKeyUp);
  element.addEventListener('blur', onBlur);
  pad.addEventListener('pointerdown', onPointerDown);
  pad.addEventListener('pointerup', onPointerUp);
  pad.addEventListener('pointercancel', onPointerCancel);
  pad.addEventListener('lostpointercapture', onLostCapture);
  pad.addEventListener('click', onClick);

  /**
   * Reads one stroke: the buffered press if there is one, else the newest
   * still-held direction, else a wait. Only the buffer is consumed.
   * @returns {string} 'D', 'U', 'L', 'R' or '.'
   */
  const take = () => {
    const press = pending;
    pending = null;
    if (press) return press.dir;
    let dir = '.';
    for (const value of held.values()) dir = value;
    return dir;
  };

  /** Drops every held and buffered source and releases live captures. */
  const clear = () => {
    held.clear();
    pending = null;
    for (const id of [...captures.keys()]) release(id);
  };

  /** Removes every listener, releases captures and removes owned DOM. */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    element.removeEventListener('keydown', onKeyDown);
    element.removeEventListener('keyup', onKeyUp);
    element.removeEventListener('blur', onBlur);
    pad.removeEventListener('pointerdown', onPointerDown);
    pad.removeEventListener('pointerup', onPointerUp);
    pad.removeEventListener('pointercancel', onPointerCancel);
    pad.removeEventListener('lostpointercapture', onLostCapture);
    pad.removeEventListener('click', onClick);
    clear();
    for (const button of buttons) button.remove();
    pad.classList.remove('undertow-pad');
    styleRefs -= 1;
    if (styleRefs <= 0 && styleEl) {
      styleEl.remove();
      styleEl = null;
    }
  };

  return { take, clear, dispose };
}