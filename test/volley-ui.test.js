import { afterEach, describe, expect, it } from 'vitest';

import { bindInput } from '../src/games/volley/input.js';
import { createView } from '../src/games/volley/render.js';
import { newMatch } from '../src/games/volley/rules.js';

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

// A canvas stand-in that keeps every drawing call, stamped with the style that
// was in force when it happened, so a frame can be read back as data.
const STYLED = ['fillStyle', 'strokeStyle', 'lineWidth', 'globalAlpha', 'font', 'textAlign', 'textBaseline'];

function stubContext() {
  const calls = [];
  const style = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '10px monospace',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    dash: [],
  };
  const record = (method, args) => calls.push({ method, args, ...style });
  /** @type {Record<string, unknown>} */
  const ctx = {};
  for (const name of STYLED) {
    Object.defineProperty(ctx, name, {
      set(value) { style[name] = value; },
      get() { return style[name]; },
    });
  }
  Object.assign(ctx, {
    setLineDash(dash) { style.dash = dash; record('setLineDash', [dash]); },
    setTransform(...args) { record('setTransform', args); },
    clearRect(...args) { record('clearRect', args); },
    save() { record('save', []); },
    restore() { record('restore', []); },
    beginPath() { record('beginPath', []); },
    closePath() { record('closePath', []); },
    moveTo(...args) { record('moveTo', args); },
    lineTo(...args) { record('lineTo', args); },
    rect(...args) { record('rect', args); },
    arc(...args) { record('arc', args); },
    fill() { record('fill', []); },
    stroke() { record('stroke', []); },
    fillRect(...args) { record('fillRect', args); },
    fillText(...args) { record('fillText', args); },
  });
  return { ctx, calls };
}

const callsOf = (calls, method) => calls.filter((call) => call.method === method);

// The captions a label carries itself, never the option text under it.
function caption(label) {
  return [...label.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent.trim())
    .join('');
}

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) {
      freezeDeep(entry);
    }
    Object.freeze(value);
  }
  return value;
}

describe('volley view', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  // The gate redefines devicePixelRatio and matchMedia on window. Both
  // descriptors are saved here and restored after each test, so neither a
  // stray DPR of 3 nor a removed matchMedia can leak into later tests and
  // make results order-dependent. A property that lived on the prototype
  // rather than the window itself has no own descriptor, and restoring means
  // deleting the own shadow.
  const originalDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');

  const restore = (name, descriptor) => {
    if (descriptor) {
      Object.defineProperty(window, name, descriptor);
    } else {
      delete window[name];
    }
  };

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    restore('devicePixelRatio', originalDpr);
    restore('matchMedia', originalMatchMedia);
  });

  it('inverts letterboxing without applying device scale twice', () => {
    // --- a 900x400 CSS box at left 10 top 20 on a DPR 3 host
    const rect = { left: 10, top: 20, width: 900, height: 400 };
    let stub = stubContext();
    HTMLCanvasElement.prototype.getContext = () => stub.ctx;
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });

    const container = document.createElement('div');
    document.body.append(container);
    const view = createView(container);
    const canvas = container.querySelector('canvas');
    canvas.getBoundingClientRect = () => rect;

    // --- the owned DOM: three labelled selects, seven action controls, canvas
    const selects = [...view.element.querySelectorAll('select')];
    expect(selects.map((select) => select.dataset.param)).toEqual(['mode', 'level', 'target']);
    expect(selects.map((select) => caption(select.closest('label')))).toEqual(['Mode', 'Level', 'Target']);
    expect([...view.element.querySelectorAll('[data-action]')].map((node) => node.dataset.action)).toEqual([
      'serve', 'pause', 'sound', 'left-up', 'left-down', 'right-up', 'right-down',
    ]);
    expect(view.element.querySelector('[role="status"]').getAttribute('aria-live')).toBe('polite');
    expect(canvas.style.touchAction).toBe('none');

    // --- the backing store takes the device ratio capped at two, once
    view.resize();
    expect([canvas.width, canvas.height]).toEqual([1800, 800]);

    // --- the court is centred inside the box by CSS margins alone
    const fit = view.resize();
    expect([fit.marginX, fit.marginY]).toEqual([150, 0]);
    expect(fit.scale).toBe(1);

    // --- client points invert the same margins, scale and court offset
    expect(view.toCourt(pointer('pointerdown', 1, 220, 180))).toEqual({ x: 60, y: 120 });
    expect(view.toCourt(pointer('pointerdown', 1, 100, 180))).toBeNull();

    // --- a captured drag past either edge clamps to the playable court
    expect(view.toCourt(pointer('pointermove', 1, 1000, 900))).toEqual({ x: 600, y: 320 });
    expect(view.toCourt(pointer('pointermove', 1, 0, 0))).toEqual({ x: 0, y: 0 });

    // --- the same frozen match paints the same frame twice over
    const match = freezeDeep(newMatch({ mode: 'local', level: 'normal', target: 7 }));
    const before = structuredClone(match);
    view.draw(match);
    const first = callsOf(stub.calls, 'setTransform');
    expect(first).toHaveLength(1);
    expect(first[0].args).toEqual([2, 0, 0, 2, 300, 0]);
    const drawn = stub.calls.length;
    view.draw(match);
    expect(stub.calls.length - drawn).toBe(drawn);
    expect(match).toEqual(before);

    // --- four saved ticks leave four fading dots behind one ball
    const saved = [[276, 158], [282, 159], [288, 159], [294, 160]].map(([x, y]) => ({ x, y }));
    const trailed = stub.calls.length;
    view.draw(match, { trail: saved });
    const trailArcs = callsOf(stub.calls.slice(trailed), 'arc');
    expect(trailArcs.filter((call) => call.args[2] === 6)).toHaveLength(1);
    expect(trailArcs.filter((call) => call.args[2] < 6)).toHaveLength(4);

    // --- the catch glow is gone a hundred and forty milliseconds later
    const glowing = stub.calls.length;
    view.draw(match, { glow: 70 });
    expect(callsOf(stub.calls.slice(glowing), 'arc').filter((call) => call.args[2] > 6)).toHaveLength(1);
    const faded = stub.calls.length;
    view.draw(match, { glow: 200 });
    expect(callsOf(stub.calls.slice(faded), 'arc').filter((call) => call.args[2] > 6)).toHaveLength(0);

    // --- a zero-sized box paints nothing at all
    rect.width = 0;
    rect.height = 0;
    view.resize();
    const blank = stub.calls.length;
    view.draw(match);
    expect(stub.calls).toHaveLength(blank);

    rect.width = 900;
    rect.height = 400;

    // --- reduced motion drops the dots and the glow, and holds a chevron
    view.dispose();
    view.dispose();
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('style')).toBeNull();

    stub = stubContext();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query) => (query === '(prefers-reduced-motion: reduce)'
        ? { matches: true, addEventListener() {}, removeEventListener() {} }
        : { matches: false, addEventListener() {}, removeEventListener() {} }),
    });
    const still = createView(container);
    // The fresh view measures its own canvas, so it carries the box this gate names.
    still.canvas.getBoundingClientRect = () => rect;
    still.resize();
    still.draw(match, { trail: saved, glow: 70 });
    const arcs = callsOf(stub.calls, 'arc');
    expect(arcs.filter((call) => call.args[2] === 6)).toHaveLength(1);
    expect(arcs.filter((call) => call.args[2] < 6)).toHaveLength(0);
    expect(arcs.filter((call) => call.args[2] > 6)).toHaveLength(0);

    // The chevron is a named shape, so it cannot be mistaken for the seam
    // pulse: the receiver here is left, and the only amber stroke in the
    // frame is the three unit wide V on the left half, opening at (166,188),
    // tipping at (150,200) — court y 160 under the 40 unit top band — and
    // closing at (166,212). The pulse would instead run the seam at x=300.
    const amber = [];
    let path = [];
    for (const call of stub.calls) {
      if (call.method === 'beginPath') {
        path = [];
      } else if (call.method === 'moveTo' || call.method === 'lineTo') {
        path.push([call.method, ...call.args]);
      } else if (call.method === 'stroke' && call.strokeStyle === '#ffb454') {
        amber.push({ path, lineWidth: call.lineWidth });
      }
    }
    expect(amber).toEqual([
      {
        path: [['moveTo', 166, 188], ['lineTo', 150, 200], ['lineTo', 166, 212]],
        lineWidth: 3,
      },
    ]);
    expect(match).toEqual(before);
    still.dispose();

    document.body.replaceChildren();
  });
});