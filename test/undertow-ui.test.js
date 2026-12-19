import { expect, it, vi } from 'vitest';
import { bindInput } from '../src/games/undertow/input.js';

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