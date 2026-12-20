// Dusk Drift input: the two hands, one sample. These tests drive the real
// bindInput from src/games/drift/input.js with synthetic events the way the
// host will: pointer ids and keyboard codes assigned by hand, and pointer
// capture stubbed per driving pad because happy-dom provides none.
//
// The physics claims ride on the real rules: a sample fed into step() from
// east at 50 cm per tick must swing the nose exactly as the ticket promises.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { COURSES } from '../src/games/drift/course.js';
import { bindInput } from '../src/games/drift/input.js';
import { newRun, step } from '../src/games/drift/rules.js';

// The driving pads hold and capture; the rest are tap buttons.
const DRIVING = ['left', 'right', 'slide'];
const NAMES = [...DRIVING, 'recover', 'start', 'restart', 'pause'];

function rig() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const pads = {};
  for (const name of NAMES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-action', name);
    button.textContent = name.charAt(0).toUpperCase() + name.slice(1);
    root.appendChild(button);
    pads[name] = button;
  }
  // happy-dom provides no pointer capture: stub it on the driving pads so
  // the implementation's best-effort grab and release stay observable.
  for (const name of DRIVING) {
    pads[name].setPointerCapture = vi.fn();
    pads[name].releasePointerCapture = vi.fn();
  }
  return { root, pads };
}

function key(type, target, code, extra = {}) {
  // Real keydowns are cancelable, and only a cancelable event can report
  // defaultPrevented, so without the flag the handled/unhandled contract
  // is not observable at all.
  const event = new KeyboardEvent(type, { code, cancelable: true, bubbles: true, ...extra });
  target.dispatchEvent(event);
  return event;
}

function pointer(type, target, pointerId) {
  const event = new MouseEvent(type, { bubbles: true });
  event.pointerId = pointerId;
  event.pointerType = 'touch';
  target.dispatchEvent(event);
  return event;
}

function click(target) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

// A sample with nothing held and nothing queued.
const IDLE = { left: false, right: false, slide: false, recover: false };

let bound = null;

afterEach(() => {
  if (bound !== null) bound.dispose();
  bound = null;
  document.body.innerHTML = '';
});

function bind(root, onAction) {
  bound = bindInput(root, onAction);
  return bound;
}

describe('drift input', () => {
  it('clears driving holds when focus leaves the host but keeps them between its controls', () => {
    const { root, pads } = rig();
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    const input = bind(root, () => {});
    key('keydown', root, 'Space');
    key('keydown', root, 'ArrowRight');
    root.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: pads.pause }));
    expect(input.sample()).toEqual({ ...IDLE, right: true, slide: true });

    key('keydown', pads.pause, 'KeyC');
    pads.pause.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    key('keyup', outside, 'Space');
    key('keyup', outside, 'ArrowRight');
    expect(input.sample()).toEqual(IDLE);
  });

  it('releases the handbrake without dropping the steering thumb', () => {
    const { root, pads } = rig();
    // Each driving pad wears a prior touch-action, so disposal has an
    // original style to restore instead of an empty one to guess at.
    for (const name of DRIVING) pads[name].style.touchAction = 'manipulation';
    const actions = [];
    const input = bind(root, (moment) => actions.push(moment));

    // The root is the focusable game surface from launch.
    expect(document.activeElement).toBe(root);

    // Pointer 11 captures on the right pad, then pointer 27 on the slide pad.
    pointer('pointerdown', pads.right, 11);
    pointer('pointerdown', pads.slide, 27);
    expect(pads.right.setPointerCapture).toHaveBeenCalledWith(11);
    expect(pads.slide.setPointerCapture).toHaveBeenCalledWith(27);

    const first = input.sample();
    expect([first.left, first.right, first.slide, first.recover])
      .toEqual([false, true, true, false]);

    // From east at 50 cm per tick the same sample swings the nose four
    // degrees right and bleeds exactly one centimetre of speed.
    let run = { ...newRun(), v: 50 };
    run = step(run, first, COURSES.wide);
    expect(run.h).toBe(4);
    expect(run.v).toBe(49);

    // Cancelling the handbrake releases pointer 27 alone, and the duplicate
    // lost capture that follows changes nothing further.
    pointer('pointercancel', pads.slide, 27);
    expect(pads.slide.releasePointerCapture).toHaveBeenCalledWith(27);
    pointer('lostpointercapture', pads.slide, 27);
    expect(pads.slide.releasePointerCapture).toHaveBeenCalledTimes(1);

    const second = input.sample();
    expect([second.left, second.right, second.slide, second.recover])
      .toEqual([false, true, false, false]);
    run = step(run, second, COURSES.wide);
    expect(run.h).toBe(6);
    expect(run.v).toBe(50);

    key('keydown', root, 'Space');
    pointer('pointerdown', pads.slide, 31);
    pointer('pointerup', pads.slide, 31);
    expect(input.sample().slide).toBe(true);
    key('keydown', root, 'KeyC');
    key('keydown', root, 'KeyC', { repeat: true });
    expect(input.sample().recover).toBe(true);
    expect(input.sample().recover).toBe(false);
    window.dispatchEvent(new Event('blur'));
    expect(input.sample()).toEqual(IDLE);

    // Blur releases the steering thumb once, even across disposal.
    input.dispose();
    expect(pads.right.releasePointerCapture).toHaveBeenCalledWith(11);
    // Disposal returns every driving pad to the touch-action it wore before
    // binding, so the released root keeps none of ours.
    expect(pads.left.style.touchAction).toBe('manipulation');
    expect(pads.right.style.touchAction).toBe('manipulation');
    expect(pads.slide.style.touchAction).toBe('manipulation');
    pointer('pointerdown', pads.right, 41);
    pointer('pointerup', pads.right, 11);
    key('keydown', root, 'ArrowLeft');
    key('keydown', root, 'KeyC');
    click(pads.recover);
    click(pads.start);
    expect(input.sample()).toEqual(IDLE);
    expect(actions).toEqual([]);
  });

  it('holds the slide while Space and a thumb share the handbrake', () => {
    const { root, pads } = rig();
    const input = bind(root, () => {});

    key('keydown', root, 'Space');
    pointer('pointerdown', pads.slide, 31);
    expect(input.sample()).toEqual({ ...IDLE, slide: true });

    // The thumb lets go; the held Space keeps the slide alive.
    pointer('pointerup', pads.slide, 31);
    expect(input.sample().slide).toBe(true);

    // The same OR joins ArrowRight and D with a matching thumb hold, and
    // only the last key release drops the control.
    key('keydown', root, 'ArrowRight');
    key('keydown', root, 'KeyD');
    pointer('pointerdown', pads.right, 9);
    expect(input.sample().right).toBe(true);
    pointer('pointercancel', pads.right, 9);
    expect(input.sample().right).toBe(true);
    key('keyup', root, 'ArrowRight');
    expect(input.sample().right).toBe(true);
    key('keyup', root, 'KeyD');
    expect(input.sample().right).toBe(false);
  });

  it('queues one recovery from C or the recover pad until the next sample', () => {
    const { root, pads } = rig();
    const input = bind(root, () => {});

    key('keydown', root, 'KeyC');
    key('keydown', root, 'KeyC'); // already queued: the second press adds nothing
    expect(input.sample()).toEqual({ ...IDLE, recover: true });
    expect(input.sample()).toEqual(IDLE);

    // An OS repeat never re-queues.
    key('keydown', root, 'KeyC', { repeat: true });
    expect(input.sample().recover).toBe(false);

    // The recover pad's click queues the same single recovery.
    click(pads.recover);
    expect(input.sample().recover).toBe(true);
    expect(input.sample().recover).toBe(false);

    // The keyup adds nothing of its own.
    key('keyup', root, 'KeyC');
    expect(input.sample().recover).toBe(false);
  });

  it('sends the moments at once, prevents only handled keys and keeps buttons native', () => {
    const { root, pads } = rig();
    const actions = [];
    const input = bind(root, (moment) => actions.push(moment));

    const enter = key('keydown', root, 'Enter');
    key('keydown', root, 'KeyR');
    key('keydown', root, 'KeyP');
    expect(enter.defaultPrevented).toBe(true);
    expect(actions).toEqual(['start', 'restart', 'pause']);

    // OS repeats are ignored.
    key('keydown', root, 'Enter', { repeat: true });
    expect(actions).toEqual(['start', 'restart', 'pause']);

    // Enter on a focused button is that button's own activation: the key is
    // left alone and unprevented, and the native click carries the command.
    const onButton = key('keydown', pads.start, 'Enter');
    expect(onButton.defaultPrevented).toBe(false);
    expect(actions).toEqual(['start', 'restart', 'pause']);
    click(pads.start);
    expect(actions).toEqual(['start', 'restart', 'pause', 'start']);

    // Space on a focused driving pad likewise stays native, and the pad
    // holds its own control for as long as that key stays down on it.
    const spaceOnPad = key('keydown', pads.slide, 'Space');
    expect(spaceOnPad.defaultPrevented).toBe(false);
    expect(input.sample().slide).toBe(true);

    // The keyup on that pad is what lets the slide go, and the click the
    // browser raises after it counts for nothing on top of the hold.
    key('keyup', pads.slide, 'Space');
    expect(input.sample().slide).toBe(false);
    click(pads.slide);
    expect(input.sample().slide).toBe(false);

    // A captured pointer is its own action and stays independent: the click
    // a pointer tap raises afterwards carries a detail of one, so it never
    // doubles the thumb's hold into a second tick.
    pointer('pointerdown', pads.right, 7);
    expect(input.sample().right).toBe(true);
    pointer('pointerup', pads.right, 7);
    expect(input.sample().right).toBe(false);
    pads.right.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(input.sample().right).toBe(false);

    // A handled hold is prevented; an unmapped key passes through untouched.
    const steer = key('keydown', root, 'ArrowRight');
    expect(steer.defaultPrevented).toBe(true);
    const other = key('keydown', root, 'KeyJ');
    expect(other.defaultPrevented).toBe(false);
  });

  it('holds a focused driving pad while its own Space or Enter stays down', () => {
    const { root, pads } = rig();
    const input = bind(root, () => {});

    // The reported route: Tab to Steer right and hold Space. The key is the
    // pad's own activation, so it is never prevented, and the coupe turns on
    // every sample for as long as the key stays down rather than for one
    // invisible tick of a 60 Hz game.
    pads.right.focus();
    const space = key('keydown', pads.right, 'Space');
    expect(space.defaultPrevented).toBe(false);
    expect(input.sample().right).toBe(true);
    expect(input.sample().right).toBe(true);
    expect(input.sample().right).toBe(true);

    // The keyup on that pad is the only thing that lets the steering go, and
    // the click the browser raises after it adds nothing of its own.
    key('keyup', pads.right, 'Space');
    expect(input.sample().right).toBe(false);
    click(pads.right);
    expect(input.sample().right).toBe(false);

    // Enter holds the same pad the same way, unprevented.
    const enter = key('keydown', pads.right, 'Enter');
    expect(enter.defaultPrevented).toBe(false);
    expect(input.sample().right).toBe(true);
    key('keyup', pads.right, 'Enter');
    expect(input.sample().right).toBe(false);

    // An OS repeat never re-arms a control the keyup already released.
    key('keydown', pads.right, 'Space', { repeat: true });
    expect(input.sample().right).toBe(false);

    // A thumb on the same pad is untouched by any of the above.
    pointer('pointerdown', pads.right, 7);
    expect(input.sample().right).toBe(true);
    pointer('pointerup', pads.right, 7);
    expect(input.sample().right).toBe(false);

    // Every pad holds for its own key, and a hold does not outlive a blur.
    key('keydown', pads.left, 'Space');
    key('keydown', pads.slide, 'Enter');
    expect(input.sample()).toEqual({ left: true, right: false, slide: true, recover: false });
    window.dispatchEvent(new Event('blur'));
    expect(input.sample()).toEqual(IDLE);
  });

  it('clears every hold on blur and on the host clear, and disposes safely', () => {
    const { root, pads } = rig();
    const input = bind(root, () => {});

    pointer('pointerdown', pads.right, 11);
    key('keydown', root, 'KeyA');
    key('keydown', root, 'KeyC');

    // Blur while 11 remains held: four false values, capture released.
    window.dispatchEvent(new Event('blur'));
    expect(input.sample()).toEqual(IDLE);
    expect(pads.right.releasePointerCapture).toHaveBeenCalledWith(11);

    // The pads stay live afterwards; clear() repeats the sweep for the
    // host's pause and reset.
    pointer('pointerdown', pads.right, 12);
    key('keydown', root, 'Space');
    expect(input.sample()).toEqual({ left: false, right: true, slide: true, recover: false });
    input.clear();
    expect(input.sample()).toEqual(IDLE);
    expect(pads.right.releasePointerCapture).toHaveBeenCalledWith(12);

    // A stale pointerup for a cleared pointer changes nothing, and
    // disposing twice is safe.
    pointer('pointerup', pads.right, 12);
    expect(input.sample()).toEqual(IDLE);
    input.dispose();
    input.dispose();
    expect(input.sample()).toEqual(IDLE);
  });

  it('focuses the root at launch and on pad presses, touching only the driving pads', () => {
    const { root, pads } = rig();
    const input = bind(root, () => {});

    expect(document.activeElement).toBe(root);
    expect(pads.left.style.touchAction).toBe('none');
    expect(pads.right.style.touchAction).toBe('none');
    expect(pads.slide.style.touchAction).toBe('none');
    expect(pads.recover.style.touchAction).toBe('');
    expect(pads.start.style.touchAction).toBe('');
    expect(pads.restart.style.touchAction).toBe('');
    expect(pads.pause.style.touchAction).toBe('');

    // A driving pad press takes the focus back for the keyboard.
    pads.start.focus();
    expect(document.activeElement).toBe(pads.start);
    pointer('pointerdown', pads.left, 3);
    expect(document.activeElement).toBe(root);
    input.dispose();
  });
});