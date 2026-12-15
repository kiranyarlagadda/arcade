/**
 * DOM input adapter for Volley: held movement keys sampled as down minus up,
 * queued hook tap edges drained once per sample, drag pointers locked to the
 * court half captured at down, and Space/P plus labelled button clicks mapped
 * through the host's action callback. Owns its buttons, scoped styles and
 * every listener it adds. No host registration and no game state.
 */

const LEFT_KEYS = new Set(['w', 's']);
const RIGHT_KEYS = new Set(['arrowup', 'arrowdown']);
const TAP_KEYS = new Map([
  ['e', [0, -1]],
  ['d', [0, 1]],
  ['o', [1, -1]],
  ['l', [1, 1]],
]);
const NATIVE_CONTROLS = 'button, a, input, select, textarea, [contenteditable]';

const CONTROL_CSS = `
.volley-input { display: flex; flex-wrap: wrap; gap: 4px; }
.volley-input button {
  font: inherit;
  color: inherit;
  background: none;
  border: 1px solid currentColor;
  border-radius: 4px;
  touch-action: manipulation;
}
.volley-input button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
`;

/**
 * @typedef {object} VolleyCourt
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {object} VolleyPoint
 * @property {number} x
 * @property {number} y
 */

/**
 * @typedef {object} VolleyInputOptions
 * @property {() => string} mode
 * @property {(event: Event) => VolleyPoint | null} toCourt
 * @property {(name: string) => void} action
 */

/**
 * @typedef {object} VolleySampledInput
 * @property {number} axis
 * @property {number | null} target
 * @property {number[]} taps
 */

/**
 * Binds one focusable play surface. The element receives keydown, pointer and
 * blur events; keyup is watched on the window so a release clears its key even
 * after focus moved away, and a window blur clears the held state and
 * releases every capture at once. Pointer capture is requested per side on
 * down, the side locks at capture, and up, cancel and lostpointercapture clear
 * that pointer's target by id.
 * @param {HTMLElement} element
 * @param {VolleyCourt} court
 * @param {VolleyInputOptions} options
 * @returns {{
 *   sample: () => [VolleySampledInput, VolleySampledInput],
 *   clear: () => void,
 *   queueTap: (side: number, tap: number) => void,
 *   dispose: () => void,
 * }}
 */
export function bindInput(element, court, options) {
  /** @type {Set<string>} */
  const held = new Set();
  /** @type {number[][]} */
  const taps = [[], []];
  /** @type {(number | null)[]} */
  const targets = [null, null];
  /** @type {Map<number, number>} */
  const sideById = new Map();
  /** @type {[number | null, number | null]} */
  const idBySide = [null, null];
  /** @type {Array<{ button: HTMLElement, onClick: (event: Event) => void }>} */
  const buttons = [];
  let disposed = false;

  const previousTouchAction = element.style.touchAction;
  element.style.touchAction = 'none';

  const style = document.createElement('style');
  style.textContent = CONTROL_CSS;
  const panel = document.createElement('div');
  panel.className = 'volley-input';
  element.append(style, panel);

  function addControl(label, run) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.textContent = label;
    const onClick = () => {
      if (!disposed) {
        run();
      }
    };
    button.addEventListener('click', onClick);
    buttons.push({ button, onClick });
    panel.append(button);
  }

  function queueTap(side, tap) {
    if (side === 1 && options.mode() === 'solo') {
      return;
    }
    taps[side].push(tap);
  }

  addControl('Left hook up', () => queueTap(0, -1));
  addControl('Left hook down', () => queueTap(0, 1));
  addControl('Right hook up', () => queueTap(1, -1));
  addControl('Right hook down', () => queueTap(1, 1));
  addControl('Serve', () => options.action('serve'));
  addControl('Pause', () => options.action('pause'));

  function isNativeControl(target) {
    return target instanceof Element && target.closest(NATIVE_CONTROLS) !== null;
  }

  function onKeyDown(event) {
    if (disposed || isNativeControl(event.target)) {
      return;
    }
    const key = event.key.toLowerCase();
    const solo = options.mode() === 'solo';
    if (key === ' ') {
      event.preventDefault();
      if (!event.repeat) {
        options.action('serve');
      }
      return;
    }
    if (key === 'p') {
      event.preventDefault();
      if (!event.repeat) {
        options.action('pause');
      }
      return;
    }
    if (event.repeat) {
      return;
    }
    if (LEFT_KEYS.has(key)) {
      event.preventDefault();
      held.add(key);
      return;
    }
    if (RIGHT_KEYS.has(key)) {
      if (solo) {
        return;
      }
      event.preventDefault();
      held.add(key);
      return;
    }
    const tap = TAP_KEYS.get(key);
    if (tap) {
      event.preventDefault();
      queueTap(tap[0], tap[1]);
    }
  }

  function onKeyUp(event) {
    held.delete(event.key.toLowerCase());
  }

  function onSurfaceBlur() {
    held.clear();
  }

  /** A window blur clears the whole held state and releases every capture. */
  function onWindowBlur() {
    if (disposed) {
      return;
    }
    clear();
  }

  function releaseCapture(id) {
    try {
      element.releasePointerCapture(id);
    } catch {
      // Capture is already gone; the ownership maps below stay the source of truth.
    }
  }

  function onPointerDown(event) {
    if (disposed || sideById.has(event.pointerId)) {
      return;
    }
    const point = options.toCourt(event);
    if (!point) {
      return;
    }
    const side = options.mode() === 'solo' || point.x < court.width / 2 ? 0 : 1;
    if (idBySide[side] !== null) {
      return;
    }
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    idBySide[side] = event.pointerId;
    sideById.set(event.pointerId, side);
    targets[side] = Math.min(court.height, Math.max(0, point.y));
  }

  function onPointerMove(event) {
    const side = sideById.get(event.pointerId);
    if (disposed || side === undefined) {
      return;
    }
    const point = options.toCourt(event);
    if (point) {
      targets[side] = Math.min(court.height, Math.max(0, point.y));
    }
  }

  function onPointerRelease(event) {
    const side = sideById.get(event.pointerId);
    if (side === undefined) {
      return;
    }
    sideById.delete(event.pointerId);
    idBySide[side] = null;
    targets[side] = null;
    releaseCapture(event.pointerId);
  }

  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('blur', onSurfaceBlur);
  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerRelease);
  element.addEventListener('pointercancel', onPointerRelease);
  element.addEventListener('lostpointercapture', onPointerRelease);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  function sample() {
    const solo = options.mode() === 'solo';
    const leftTaps = taps[0];
    const rightTaps = taps[1];
    taps[0] = [];
    taps[1] = [];
    const left = {
      axis: (held.has('s') ? 1 : 0) - (held.has('w') ? 1 : 0),
      target: targets[0],
      taps: leftTaps,
    };
    const right = solo
      ? { axis: 0, target: null, taps: [] }
      : {
          axis: (held.has('arrowdown') ? 1 : 0) - (held.has('arrowup') ? 1 : 0),
          target: targets[1],
          taps: rightTaps,
        };
    return [left, right];
  }

  function clear() {
    held.clear();
    taps[0] = [];
    taps[1] = [];
    for (const id of sideById.keys()) {
      releaseCapture(id);
    }
    sideById.clear();
    idBySide[0] = null;
    idBySide[1] = null;
    targets[0] = null;
    targets[1] = null;
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    clear();
    element.removeEventListener('keydown', onKeyDown);
    element.removeEventListener('blur', onSurfaceBlur);
    element.removeEventListener('pointerdown', onPointerDown);
    element.removeEventListener('pointermove', onPointerMove);
    element.removeEventListener('pointerup', onPointerRelease);
    element.removeEventListener('pointercancel', onPointerRelease);
    element.removeEventListener('lostpointercapture', onPointerRelease);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    for (const { button, onClick } of buttons) {
      button.removeEventListener('click', onClick);
      button.remove();
    }
    panel.remove();
    style.remove();
    element.style.touchAction = previousTouchAction;
  }

  return { sample, clear, queueTap, dispose };
}