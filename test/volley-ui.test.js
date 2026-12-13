import { afterEach, describe, expect, it } from 'vitest';

import { bindInput } from '../src/games/volley/input.js';

const COURT = { width: 600, height: 400 };

function mount() {
  const element = document.createElement('div');
  element.tabIndex = 0;
  document.body.append(element);
  return element;
}

function key(type, key, repeat = false) {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'repeat', { value: repeat });
  return event;
}

function pointer(type, id, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'clientY', { value: y });
  return event;
}

function pair(sample) {
  return sample.map((input) => [input.axis, input.target, input.taps]);
}

/** @type {Array<ReturnType<typeof bindInput>>} */
const bindings = [];

afterEach(() => {
  while (bindings.length) {
    bindings.pop().dispose();
  }
  document.body.replaceChildren();
});

describe('volley input adapter', () => {
  it('locks crossing fingers and drains opposed input once', () => {
    const element = mount();
    const captured = new Set();
    element.setPointerCapture = (id) => {
      captured.add(id);
    };
    element.releasePointerCapture = (id) => {
      captured.delete(id);
    };
    element.focus();

    let mode = 'local';
    /** @type {string[]} */
    const actions = [];
    const input = bindInput(element, COURT, {
      mode: () => mode,
      toCourt: (event) => ({ x: event.clientX, y: event.clientY }),
      action: (name) => {
        actions.push(name);
      },
    });
    bindings.push(input);

    element.dispatchEvent(key('keydown', 'w'));
    element.dispatchEvent(key('keydown', 's'));
    element.dispatchEvent(key('keydown', 'e'));
    element.dispatchEvent(key('keydown', 'e', true));
    element.dispatchEvent(key('keydown', 'd'));

    element.dispatchEvent(pointer('pointerdown', 7, 299, 80));
    element.dispatchEvent(pointer('pointerdown', 8, 300, 220));
    element.dispatchEvent(pointer('pointermove', 7, 500, 90));

    expect(pair(input.sample())).toEqual([
      [0, 90, [-1, 1]],
      [0, 220, []],
    ]);

    element.dispatchEvent(pointer('pointercancel', 7, 500, 90));
    element.dispatchEvent(key('keyup', 's'));

    expect(pair(input.sample())).toEqual([
      [-1, null, []],
      [0, 220, []],
    ]);

    element.dispatchEvent(pointer('lostpointercapture', 8, 300, 220));

    expect(pair(input.sample())).toEqual([
      [-1, null, []],
      [0, null, []],
    ]);

    mode = 'solo';
    element.dispatchEvent(pointer('pointerdown', 9, 480, 200));

    expect(pair(input.sample())).toEqual([
      [-1, 200, []],
      [0, null, []],
    ]);

    element.dispatchEvent(key('keydown', 'o'));

    expect(pair(input.sample())).toEqual([
      [-1, 200, []],
      [0, null, []],
    ]);

    element.dispatchEvent(key('keydown', ' '));
    expect(actions).toEqual(['serve']);

    const serve = document.createElement('button');
    serve.type = 'button';
    serve.textContent = 'Serve';
    element.append(serve);
    serve.focus();
    serve.dispatchEvent(key('keydown', ' '));
    expect(actions).toEqual(['serve']);
  });

  it('maps labelled button clicks through the same actions', () => {
    const element = mount();
    element.setPointerCapture = () => {};
    element.releasePointerCapture = () => {};

    let mode = 'local';
    /** @type {string[]} */
    const actions = [];
    const input = bindInput(element, COURT, {
      mode: () => mode,
      toCourt: (event) => ({ x: event.clientX, y: event.clientY }),
      action: (name) => {
        actions.push(name);
      },
    });
    bindings.push(input);

    const labels = ['Left hook up', 'Left hook down', 'Right hook up', 'Right hook down', 'Serve', 'Pause'];
    const buttons = labels.map((label) => element.querySelector(`button[aria-label="${label}"]`));
    for (const button of buttons) {
      expect(button).not.toBeNull();
    }
    expect(element.style.touchAction).toBe('none');
    for (const button of buttons) {
      expect(button.style.touchAction).not.toBe('none');
    }

    buttons[1].click();
    buttons[3].click();
    expect(pair(input.sample())).toEqual([
      [0, null, [1]],
      [0, null, [1]],
    ]);

    buttons[4].click();
    buttons[5].click();
    expect(actions).toEqual(['serve', 'pause']);

    buttons[0].click();
    mode = 'solo';
    buttons[2].click();
    expect(pair(input.sample())).toEqual([
      [0, null, [-1]],
      [0, null, []],
    ]);

    buttons[0].click();
    element.dispatchEvent(key('keydown', 'w'));
    element.dispatchEvent(pointer('pointerdown', 21, 100, 60));
    input.clear();
    expect(pair(input.sample())).toEqual([
      [0, null, []],
      [0, null, []],
    ]);

    input.dispose();
    input.dispose();
    expect(element.querySelector('button')).toBeNull();
    expect(element.style.touchAction).toBe('');
    element.dispatchEvent(key('keydown', 'w'));
    element.dispatchEvent(key('keydown', ' '));
    expect(pair(input.sample())).toEqual([
      [0, null, []],
      [0, null, []],
    ]);
    expect(actions).toEqual(['serve', 'pause']);
  });

  it('clears released keys even when focus moved away', () => {
    const element = mount();
    element.setPointerCapture = () => {};
    element.releasePointerCapture = () => {};

    const input = bindInput(element, COURT, {
      mode: () => 'local',
      toCourt: (event) => ({ x: event.clientX, y: event.clientY }),
      action: () => {},
    });
    bindings.push(input);

    element.dispatchEvent(key('keydown', 'ArrowUp'));
    element.dispatchEvent(key('keydown', 'ArrowDown'));
    element.focus();
    element.dispatchEvent(key('keydown', 's'));
    document.body.dispatchEvent(key('keyup', 'ArrowUp'));
    expect(pair(input.sample())).toEqual([
      [1, null, []],
      [1, null, []],
    ]);

    document.body.dispatchEvent(key('keyup', 's'));
    expect(pair(input.sample())).toEqual([
      [0, null, []],
      [1, null, []],
    ]);
  });
});