import { expect, it, vi } from 'vitest';
import { bindInput } from '../src/games/undertow/input.js';
import { createSession } from '../src/games/undertow/session.js';

it('UNDERTOW-07 transfers the launch hold and restores older directions', () => {
  // A focusable test host and an empty pad: the binder installs the four
  // real buttons and their scoped styling, with no clock anywhere.
  const host = document.createElement('div');
  host.tabIndex = 0;
  const pad = document.createElement('div');
  document.body.append(host, pad);

  // Action spies: pressDown attempts the launch and reports success from
  // deck and receipt but never from wet; canSwim reports the wet phase.
  const phase = { name: 'deck' };
  const actions = {
    pressDown: vi.fn(() => phase.name !== 'wet'),
    canSwim: vi.fn(() => phase.name === 'wet'),
  };

  const input = bindInput(host, pad, actions);

  const keys = [...pad.querySelectorAll('button')];
  expect(keys.length).toBe(4);
  expect(pad.classList.contains('undertow-pad')).toBe(true);
  expect(keys.map((b) => b.getAttribute('aria-label'))).toEqual(['Up', 'Down', 'Left', 'Right']);
  expect(keys.map((b) => b.dataset.dir)).toEqual(['U', 'D', 'L', 'R']);

  const left = pad.querySelector('button[data-dir="L"]');
  const right = pad.querySelector('button[data-dir="R"]');
  for (const b of keys) {
    b.setPointerCapture = vi.fn();
    b.releasePointerCapture = vi.fn();
  }

  const pointer = (type, target, id) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    e.pointerId = id;
    target.dispatchEvent(e);
  };
  const key = (type, code, repeat = false) => {
    host.dispatchEvent(new KeyboardEvent(type, { code, repeat, bubbles: true, cancelable: true }));
  };

  // Focused-host precondition for every keyboard stroke below.
  host.focus();

  // Down held from deck launches exactly once; the auto-repeat is ignored
  // and the forced tick one commits the launch stroke without a take.
  key('keydown', 'ArrowDown');
  expect(actions.pressDown).toHaveBeenCalledTimes(1);
  key('keydown', 'ArrowDown', true);
  expect(input.take()).toBe('D');
  expect(actions.pressDown).toHaveBeenCalledTimes(1);

  phase.name = 'wet';

  // Pointer 7 holds Left; pointer 8 taps Right and releases while the
  // newest press stays buffered. Consecutive takes yield R then L.
  const focusSpy = vi.spyOn(host, 'focus');
  pointer('pointerdown', left, 7);
  expect(focusSpy).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(host);
  expect(left.setPointerCapture).toHaveBeenCalledWith(7);
  pointer('pointerdown', right, 8);
  expect(right.setPointerCapture).toHaveBeenCalledWith(8);
  pointer('pointerup', right, 8);
  expect(right.releasePointerCapture).toHaveBeenCalledWith(8);
  expect(input.take()).toBe('R');
  expect(input.take()).toBe('L');

  // Cancelling pointer 7 drops its Left; the still-held Down restores.
  pointer('pointercancel', left, 7);
  expect(left.releasePointerCapture).toHaveBeenCalledWith(7);
  expect(input.take()).toBe('D');

  // Releasing Down leaves a wait.
  key('keyup', 'ArrowDown');
  expect(input.take()).toBe('.');

  // Relaunch from receipt: pointer 7 is still depressed when a fresh Down
  // launches, so the transition clears the older sources and the buffered
  // Left before installing the hold. The release before forced tick one
  // removes the hold but cannot undo the launch: forced D, then wait.
  pointer('pointerdown', left, 7);
  phase.name = 'receipt';
  key('keydown', 'ArrowDown');
  expect(actions.pressDown).toHaveBeenCalledTimes(2);
  expect(input.take()).toBe('D');
  pointer('pointerup', left, 7);
  key('keyup', 'ArrowDown');
  expect(input.take()).toBe('.');

  // A repeat alone never advances the receipt.
  key('keydown', 'ArrowDown', true);
  expect(actions.pressDown).toHaveBeenCalledTimes(2);
  expect(input.take()).toBe('.');

  // Keyboard button activation lands one synthetic tap.
  phase.name = 'wet';
  right.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
  expect(input.take()).toBe('R');
  expect(input.take()).toBe('.');

  // A compatibility click is not a duplicate stroke.
  left.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  expect(input.take()).toBe('.');

  // WASD maps on the focused host.
  key('keydown', 'KeyD');
  expect(input.take()).toBe('R');
  key('keyup', 'KeyD');
  expect(input.take()).toBe('.');

  // Only handled keys suppress their default.
  const pauseKey = new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true, cancelable: true });
  host.dispatchEvent(pauseKey);
  expect(pauseKey.defaultPrevented).toBe(false);
  const leftKey = new KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true, cancelable: true });
  host.dispatchEvent(leftKey);
  expect(leftKey.defaultPrevented).toBe(true);
  key('keyup', 'ArrowLeft');

  // Blur and an explicit clear both drop held and buffered strokes.
  key('keydown', 'ArrowLeft');
  host.dispatchEvent(new Event('blur'));
  expect(input.take()).toBe('.');
  key('keydown', 'ArrowRight');
  input.clear();
  expect(input.take()).toBe('.');

  // An unexpected lost capture cancels only while held.
  pointer('pointerdown', right, 10);
  const lost = new Event('lostpointercapture', { bubbles: true });
  lost.pointerId = 10;
  right.dispatchEvent(lost);
  expect(input.take()).toBe('.');
  pointer('pointerup', right, 10);

  // Dispose releases the live capture, removes the listeners and the
  // owned buttons.
  pointer('pointerdown', left, 9);
  expect(left.setPointerCapture).toHaveBeenCalledWith(9);
  input.dispose();
  expect(left.releasePointerCapture).toHaveBeenCalledWith(9);
  key('keydown', 'ArrowDown');
  expect(actions.pressDown).toHaveBeenCalledTimes(2);
  expect(pad.querySelectorAll('button').length).toBe(0);
});

it('UNDERTOW-08 preserves partial beats through overlapping pauses', () => {
  // A fake clock and frame pump stand in for the browser: performance.now
  // reads the stubbed clock, rAF queues each callback by handle and the
  // test delivers frames itself, so a stale callback can be invoked by
  // hand after a restart.
  let clock = 0;
  let handles = 0;
  const queue = new Map();
  const realNow = globalThis.performance.now;
  const realRaf = globalThis.requestAnimationFrame;
  const realCancel = globalThis.cancelAnimationFrame;
  globalThis.performance.now = () => clock;
  globalThis.requestAnimationFrame = (callback) => {
    handles += 1;
    queue.set(handles, callback);
    return handles;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    queue.delete(handle);
  };
  const deliver = () => {
    const due = [...queue.values()];
    queue.clear();
    for (const callback of due) callback(clock);
  };
  const advance = (ms) => {
    clock += ms;
    deliver();
  };

  try {
    const read = vi.fn(() => 'R');
    const clear = vi.fn();
    const publish = vi.fn();
    const session = createSession({ read, clear, publish });

    // Launch at 0 with read returning R: the deck record yields to a wet
    // one, the clock seeds at zero, controls clear once and exactly one
    // frame is pending. A wet session refuses a second launch.
    expect(session.pressDown()).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].phase).toBe('deck');
    expect(publish.mock.calls[0][1].phase).toBe('wet');
    expect(publish.mock.calls[0][2]).toBe('running');
    expect(session.getState().phase).toBe('wet');
    expect(session.getState().tick).toBe(0);
    expect(session.getState().air).toBe(32);
    expect(session.status()).toBe('running');
    expect(session.canSwim()).toBe(true);
    expect(session.pressDown()).toBe(false);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(queue.size).toBe(1);

    // Frame at 2000, then four 100 ms increments: every delta clamps to
    // 100 ms, so the accumulator holds 500 ms and no tick is due yet. The
    // 500 ms remainder is inferred below, where the first frame after the
    // pauses is exactly the one that completes the tick.
    clock = 2000;
    deliver();
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    expect(session.getState().tick).toBe(0);
    expect(session.getState().air).toBe(32);
    expect(queue.size).toBe(1);

    // Toggle manual, pause the host, resume the host: the flags stack, the
    // frozen session stays paused, the pending frame is cancelled and only
    // the status change publishes. A suspended session refuses pressDown.
    session.togglePause();
    expect(session.status()).toBe('paused');
    expect(session.canSwim()).toBe(false);
    expect(queue.size).toBe(0);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][2]).toBe('paused');
    session.pause();
    expect(session.status()).toBe('paused');
    expect(session.pressDown()).toBe(false);
    session.resume();
    expect(session.status()).toBe('paused');
    expect(publish).toHaveBeenCalledTimes(2);

    // Advance 5000 ms while frozen: zero frames run and nothing moves.
    advance(5000);
    expect(session.status()).toBe('paused');
    expect(queue.size).toBe(0);
    expect(session.getState().tick).toBe(0);
    expect(session.getState().air).toBe(32);

    // Unpause and advance 100: the preserved 500 ms completes the first
    // tick at cell 41 with air 31, and the forced launch stroke commits
    // without read ever being called.
    session.togglePause();
    expect(session.status()).toBe('running');
    expect(session.canSwim()).toBe(true);
    expect(publish).toHaveBeenCalledTimes(3);
    expect(publish.mock.calls[2][2]).toBe('running');
    advance(100);
    expect(session.getState().x).toBe(4);
    expect(session.getState().y).toBe(1);
    expect(session.getState().tick).toBe(1);
    expect(session.getState().air).toBe(31);
    expect(read).toHaveBeenCalledTimes(0);
    expect(publish).toHaveBeenCalledTimes(4);
    expect(publish.mock.calls[3][2]).toBe('running');
    expect(publish.mock.calls[3][3]).toBe('D');

    // Six more 100 ms frames: the second tick comes due on the sixth and
    // takes the scripted R to cell 51 with air 30; read ran exactly once.
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    advance(100);
    expect(session.getState().x).toBe(5);
    expect(session.getState().y).toBe(1);
    expect(session.getState().tick).toBe(2);
    expect(session.getState().air).toBe(30);
    expect(read).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(5);
    expect(publish.mock.calls[4][3]).toBe('R');

    // A duplicate resume leaves the one pending frame in place and adds
    // nothing else.
    session.resume();
    expect(queue.size).toBe(1);
    expect(publish).toHaveBeenCalledTimes(5);

    // Restart clears the manual flag and the record back to the deck at a
    // full tank; the stale frame callback from before the restart is inert
    // and schedules nothing.
    const [stale] = queue.values();
    session.restart();
    expect(session.getState().phase).toBe('deck');
    expect(session.getState().air).toBe(32);
    expect(session.status()).toBe('idle');
    expect(queue.size).toBe(0);
    expect(clear).toHaveBeenCalledTimes(4);
    expect(publish).toHaveBeenCalledTimes(6);
    expect(publish.mock.calls[5][0].phase).toBe('wet');
    expect(publish.mock.calls[5][1].phase).toBe('deck');
    expect(publish.mock.calls[5][2]).toBe('idle');
    stale(clock);
    expect(session.getState().phase).toBe('deck');
    expect(session.getState().air).toBe(32);
    expect(queue.size).toBe(0);
  } finally {
    globalThis.performance.now = realNow;
    globalThis.requestAnimationFrame = realRaf;
    globalThis.cancelAnimationFrame = realCancel;
  }
});