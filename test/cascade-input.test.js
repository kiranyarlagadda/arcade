import { afterEach, describe, expect, it } from 'vitest';

import { HELD_PADS, bindInput } from '../src/games/cascade/input.js';

// The pads live inside the host, the way the compact grid lays them out, so a
// key landing on one is still a key scoped to the host.
const NAMES = ['left', 'turn', 'right', 'down', 'slam', 'pause'];

function rig() {
  const element = document.createElement('div');
  element.tabIndex = 0;
  document.body.appendChild(element);
  const buttons = {};
  for (const name of NAMES) {
    const button = document.createElement('button');
    element.appendChild(button);
    buttons[name] = button;
  }
  return { element, buttons };
}

function key(type, target, code, extra = {}) {
  target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, ...extra }));
}

function pointer(type, target, pointerId) {
  const event = new MouseEvent(type, { bubbles: true });
  event.pointerId = pointerId;
  event.pointerType = 'touch';
  return event;
}

// A click carries the detail the browser reports: zero when the keyboard
// activated the button, one or more when a pointer did.
function click(target, detail) {
  const event = new MouseEvent('click', { bubbles: true });
  event.detail = detail;
  target.dispatchEvent(event);
}

let live = false;
let bound = null;

afterEach(() => {
  if (bound !== null) bound.dispose();
  bound = null;
  live = false;
  document.body.innerHTML = '';
});

function bind(element, buttons) {
  bound = bindInput(element, buttons, { running: () => live });
  return bound;
}

describe('cascade input', () => {
  it('drops held and queued commands at piece boundaries', () => {
    live = true;
    const { element, buttons } = rig();
    const { drain, clear } = bind(element, buttons);

    // Drain 1: right was pressed before it and is still held, so the fresh
    // press is the one command it carries.
    key('keydown', element, 'ArrowRight');
    expect(drain()).toEqual(['right']);

    // Drains 2..15 sit inside the delay, and the first repeat lands on 16.
    for (let n = 2; n <= 15; n += 1) expect(drain()).toEqual([]);
    expect(drain()).toEqual(['right']);

    // Drains 17..20 stay quiet and the next repeat lands on 21.
    for (let n = 17; n <= 20; n += 1) expect(drain()).toEqual([]);
    expect(drain()).toEqual(['right']);

    // Left takes the repeat over on drain 22, one fresh press each.
    key('keydown', element, 'ArrowLeft');
    expect(drain()).toEqual(['left']);

    // Two taps queued ahead of drain 23 ride out in the order they arrived.
    key('keydown', element, 'Space');
    key('keydown', element, 'ArrowUp');
    expect(drain()).toEqual(['slam', 'turn']);

    // A lock wipes the queue, the ages and every source. Down is attempted
    // while the well is broken and goes unheard, and when the fall resumes
    // drains 24..44 come up empty despite all three arrows still physically
    // held, because no press arrives while the well is broken.
    clear();
    live = false;
    key('keydown', element, 'ArrowDown');
    live = true;
    for (let n = 24; n <= 44; n += 1) expect(drain()).toEqual([]);

    // The pointer path: pointer 7 on the down pad holds the drop key, and the
    // cancel lets go of it with nothing queued behind it.
    const down = buttons.down;
    down.dispatchEvent(pointer('pointerdown', down, 7));
    expect(drain()).toEqual(['down']);
    down.dispatchEvent(pointer('pointercancel', down, 7));
    expect(drain()).toEqual([]);

    // With focus on the host, a quick tap is exactly one shift: the keyup
    // keeps the queued press but adds nothing of its own.
    element.focus();
    key('keydown', element, 'ArrowLeft');
    key('keyup', element, 'ArrowLeft');
    expect(drain()).toEqual(['left']);
    expect(drain()).toEqual([]);
  });

  it('delivers a due repeat behind the queued taps and the held drop key', () => {
    live = true;
    const { element } = rig();
    const { drain } = bind(element, {});

    // Right is pressed before the first drain and stays held, and fifteen
    // drains carry the fresh press and then the delay.
    key('keydown', element, 'ArrowRight');
    expect(drain()).toEqual(['right']);
    for (let n = 2; n <= 15; n += 1) expect(drain()).toEqual([]);

    // The sixteenth drain is where the repeat comes due, and a down hold and
    // an up tap land on the same tick: the queue rides first, the sampled
    // drop key second, and the due repeat last.
    key('keydown', element, 'ArrowDown');
    key('keydown', element, 'ArrowUp');
    expect(drain()).toEqual(['turn', 'down', 'right']);
  });

  it('hears a keyboard tap on a pad whose pointer went away without a click', () => {
    live = true;
    const { element, buttons } = rig();
    const { drain } = bind(element, buttons);

    // A cancel ends the pointer press without a click ever following, so the
    // pad must not keep its duplicate mark: a later keyboard activation of
    // the same pad is a real tap and is heard once.
    buttons.left.dispatchEvent(pointer('pointerdown', buttons.left, 8));
    expect(drain()).toEqual(['left']);
    buttons.left.dispatchEvent(pointer('pointercancel', buttons.left, 8));
    expect(drain()).toEqual([]);
    click(buttons.left, 0);
    expect(drain()).toEqual(['left']);
    expect(drain()).toEqual([]);

    // The same for a lost capture, which ends the press without a click too.
    buttons.right.dispatchEvent(pointer('pointerdown', buttons.right, 9));
    expect(drain()).toEqual(['right']);
    buttons.right.dispatchEvent(pointer('lostpointercapture', buttons.right, 9));
    expect(drain()).toEqual([]);
    click(buttons.right, 0);
    expect(drain()).toEqual(['right']);
    expect(drain()).toEqual([]);

    // A pointer tap after the cancel still holds and its click is still
    // swallowed, so one tap is never counted twice.
    buttons.left.dispatchEvent(pointer('pointerdown', buttons.left, 10));
    expect(drain()).toEqual(['left']);
    click(buttons.left, 1);
    expect(drain()).toEqual([]);
    buttons.left.dispatchEvent(pointer('pointerup', buttons.left, 10));
    expect(drain()).toEqual([]);
  });

  it('marks the pads that hold rather than tap', () => {
    expect(Array.from(HELD_PADS)).toEqual(['left', 'right', 'down']);
  });

  it('shifts once for a quick key tap and never again on the release', () => {
    live = true;
    const { element } = rig();
    const { drain } = bind(element, {});

    // The host holds the focus, so the tap is scoped to it and heard.
    element.focus();
    key('keydown', element, 'ArrowLeft');
    key('keyup', element, 'ArrowLeft');
    expect(drain()).toEqual(['left']);
    expect(drain()).toEqual([]);
  });

  it('restores the older held direction with a fresh delay and no press', () => {
    live = true;
    const { element } = rig();
    const { drain } = bind(element, {});

    key('keydown', element, 'ArrowRight');
    expect(drain()).toEqual(['right']);
    key('keydown', element, 'ArrowLeft');
    expect(drain()).toEqual(['left']);
    // Right is still held underneath, and letting go of left hands the repeat
    // back to right on a fresh fifteen tick delay with no press of its own.
    key('keyup', element, 'ArrowLeft');
    for (let n = 0; n < 15; n += 1) expect(drain()).toEqual([]);
    expect(drain()).toEqual(['right']);
  });

  it('keeps an already queued tap when the key is let go', () => {
    live = true;
    const { element } = rig();
    const { drain } = bind(element, {});

    key('keydown', element, 'ArrowLeft');
    key('keyup', element, 'ArrowLeft');
    key('keydown', element, 'ArrowRight');
    expect(drain()).toEqual(['left', 'right']);
  });

  it('taps a held pad from the keyboard and swallows the pointer click', () => {
    live = true;
    const { element, buttons } = rig();
    const { drain } = bind(element, buttons);

    // A keyboard activation of the left pad is a tap: one shift, no hold.
    click(buttons.left, 0);
    expect(drain()).toEqual(['left']);

    // A pointer press on the same pad is one fresh press and a hold, so the
    // click that follows it is swallowed rather than counted twice.
    buttons.left.dispatchEvent(pointer('pointerdown', buttons.left, 3));
    expect(drain()).toEqual(['left']);
    click(buttons.left, 1);
    expect(drain()).toEqual([]);
    buttons.left.dispatchEvent(pointer('pointerup', buttons.left, 3));
    expect(drain()).toEqual([]);
  });

  it('takes the turn and slam pads from the click alone', () => {
    live = true;
    const { element, buttons } = rig();
    const { drain } = bind(element, buttons);

    buttons.turn.dispatchEvent(pointer('pointerdown', buttons.turn, 4));
    buttons.turn.dispatchEvent(pointer('pointerup', buttons.turn, 4));
    click(buttons.turn, 1);
    expect(drain()).toEqual(['turn']);
    expect(drain()).toEqual([]);

    buttons.slam.dispatchEvent(pointer('pointerdown', buttons.slam, 5));
    buttons.slam.dispatchEvent(pointer('pointerup', buttons.slam, 5));
    click(buttons.slam, 1);
    expect(drain()).toEqual(['slam']);
  });

  it('hears the start and pause keys through every phase', () => {
    live = false;
    const { element } = rig();
    const { drain } = bind(element, {});

    key('keydown', element, 'KeyP');
    key('keydown', element, 'Enter');
    expect(drain()).toEqual(['pause', 'start']);

    // A gameplay press is unheard while the well is not falling.
    key('keydown', element, 'ArrowLeft');
    key('keyup', element, 'ArrowLeft');
    expect(drain()).toEqual([]);
  });

  it('leaves modified and repeated keydowns unheard', () => {
    live = true;
    const { element } = rig();
    const { drain } = bind(element, {});

    key('keydown', element, 'ArrowLeft', { ctrlKey: true });
    key('keydown', element, 'ArrowLeft', { repeat: true });
    key('keyup', element, 'ArrowLeft');
    expect(drain()).toEqual([]);
  });

  it('leaves a focused button to activate itself', () => {
    live = true;
    const { element, buttons } = rig();
    const { drain } = bind(element, buttons);

    // Space and Enter on a focused button belong to the button: the native
    // activation fires the click, and the host hears neither command.
    key('keydown', buttons.slam, 'Space');
    key('keydown', buttons.slam, 'Enter');
    expect(drain()).toEqual([]);

    // The arrows belong to the host even with a button focused.
    key('keydown', buttons.slam, 'ArrowLeft');
    expect(drain()).toEqual(['left']);
  });

  it('lets go of every hold when focus leaves the whole host', () => {
    live = true;
    const { element } = rig();
    const { drain } = bind(element, {});

    key('keydown', element, 'ArrowRight');
    expect(drain()).toEqual(['right']);

    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const event = new FocusEvent('focusout', { bubbles: true });
    event.relatedTarget = outside;
    element.dispatchEvent(event);

    // The held right is gone with the focus, and nothing synthetic arrives on
    // the way out.
    expect(drain()).toEqual([]);
    for (let n = 0; n < 15; n += 1) expect(drain()).toEqual([]);
  });

  it('drops listeners and captures on dispose', () => {
    live = true;
    const { element, buttons } = rig();
    const { drain } = bind(element, buttons);

    key('keydown', element, 'ArrowRight');
    expect(drain()).toEqual(['right']);
    buttons.down.dispatchEvent(pointer('pointerdown', buttons.down, 9));
    expect(drain()).toEqual(['down']);

    bound.dispose();
    bound = null;

    // Nothing is heard afterwards, and nothing was left behind to hear it.
    key('keydown', element, 'ArrowRight');
    buttons.down.dispatchEvent(pointer('pointerup', buttons.down, 9));
    click(buttons.slam, 1);
    expect(drain()).toEqual([]);
  });
});