/**
 * Echo Orchard browser input adapter.
 *
 * Converts raw event stamps into round-relative elapsed milliseconds and
 * delegates pad taps from scoped pointer, click and key events. Keeps no
 * game state of its own; it only normalizes timing and forwards taps.
 */

/** Maps scoped keyboard codes to pad keys. Space/Enter stay with native buttons. */
const KEYS = { KeyA: 'A', KeyS: 'S', KeyD: 'D', KeyF: 'F' };

/**
 * Normalize a raw event stamp into elapsed milliseconds against the round.
 *
 * Epoch instants (>= 1e12) are converted by subtracting the round origin;
 * smaller stamps are already round-relative. The result never runs ahead of
 * the captured clock, and unusable stamps fall back to now.
 *
 * @param {number} stamp Raw event timestamp, epoch or round-relative.
 * @param {number} now performance.now() captured once at handler entry.
 * @param {number} timeOrigin performance.now() value of the round origin.
 * @returns {number} Elapsed milliseconds, clamped to now.
 */
export function eventMs(stamp, now, timeOrigin) {
  if (!Number.isFinite(stamp) || stamp <= 0) return now;
  const t = stamp >= 1e12 ? stamp - timeOrigin : stamp;
  return Math.min(t, now);
}

/**
 * Bind scoped pad input on a root element.
 *
 * Pointer taps use the primary button on pointerdown once per down, so
 * separate fingers each register. Compatibility moves, ups and positive-detail
 * clicks are ignored; a zero-detail click is accepted for accessible
 * activation. Scoped keydown maps A/S/D/F and rejects composing, autorepeat
 * and any modifier, leaving Space/Enter to native buttons. Deliberate
 * simultaneous attempts are passed through without debouncing.
 *
 * @param {Element} root Container that owns the pads.
 * @param {(key: string, elapsed: number, now: number) => void} onPad Tap sink.
 * @returns {() => void} Unbind function removing every listener.
 */
export function bindPads(root, onPad) {
  const timeOrigin = performance.now();

  const padFor = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return null;
    const button = target.closest('button[data-pad]');
    // An ancestor lookup can walk above the root, so only a pad the root
    // contains is inside the delegated scope.
    return button && root.contains(button) ? button : null;
  };

  const emit = (key, event) => {
    const now = performance.now();
    onPad(key, eventMs(event.timeStamp, now, timeOrigin), now);
  };

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    const button = padFor(event);
    if (!button) return;
    emit(button.dataset.pad, event);
  };

  const onClick = (event) => {
    if (event.detail > 0) return;
    const button = padFor(event);
    if (!button) return;
    emit(button.dataset.pad, event);
  };

  const onKeyDown = (event) => {
    if (event.isComposing || event.repeat) return;
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    const key = KEYS[event.code];
    if (!key) return;
    event.preventDefault();
    emit(key, event);
  };

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeyDown);

  return () => {
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('click', onClick);
    root.removeEventListener('keydown', onKeyDown);
  };
}