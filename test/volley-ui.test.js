import { afterEach, describe, expect, it, vi } from 'vitest';

import { score } from '../src/audio/cues.js';
import { mountSound } from '../src/audio/sound.js';
import { bindInput } from '../src/games/volley/input.js';
import { create, meta } from '../src/games/volley/index.js';
import { createView } from '../src/games/volley/render.js';
import { newMatch } from '../src/games/volley/rules.js';
import { GAME_INFO, GAME_NAMES, GAMES } from '../src/index.js';

// The controller is imported directly and its two seams are wrapped, never
// replaced: the view keeps painting through a draw spy that records the
// production state each frame, and newMatch stays the real rules factory
// until the terminal branch installs its own fabricated match.
vi.mock('../src/games/volley/render.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createView: vi.fn((container) => {
      const view = actual.createView(container);
      return { ...view, draw: vi.fn(view.draw) };
    }),
  };
});

vi.mock('../src/games/volley/rules.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, newMatch: vi.fn(actual.newMatch) };
});

// The shared sound seam is wrapped the same way: the real mount stays the
// base implementation, and the sound gate swaps in a recording handle for
// its own mount only.
vi.mock('../src/audio/sound.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mountSound: vi.fn(actual.mountSound) };
});

const newMatchSpy = vi.mocked(newMatch);
const mountSoundSpy = vi.mocked(mountSound);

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
    const view = createView(element);
    const input = bindInput(element, COURT, {
      controls: view.element,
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
    expect(element.querySelectorAll('button')).toHaveLength(7);
    expect(element.style.touchAction).not.toBe('none');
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
    buttons[4].click();
    view.dispose();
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

  it('cancels local arrow repeats without restarting cleared movement and leaves solo arrows alone', () => {
    const element = mount();
    let mode = 'local';
    const input = bindInput(element, COURT, { mode: () => mode });
    bindings.push(input);
    element.focus();

    for (const [arrow, axis] of [['ArrowDown', 1], ['ArrowUp', -1]]) {
      for (const repeat of [false, true, true]) {
        const down = key('keydown', arrow, repeat);
        element.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
        expect(input.sample()[1].axis).toBe(axis);
      }
      input.clear();
      const late = key('keydown', arrow, true);
      element.dispatchEvent(late);
      expect(late.defaultPrevented).toBe(true);
      expect(input.sample()[1].axis).toBe(0);
      element.dispatchEvent(key('keyup', arrow));
    }

    mode = 'solo';
    for (const arrow of ['ArrowUp', 'ArrowDown']) {
      for (const repeat of [false, true]) {
        const down = key('keydown', arrow, repeat);
        element.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
      }
    }
  });

  it('leaves Ctrl, Meta and Alt chords to the browser but still releases held keys', () => {
    const element = mount();
    const action = vi.fn();
    const input = bindInput(element, COURT, { mode: () => 'local', action });
    bindings.push(input);
    element.focus();

    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
      const chord = (type, key) => new KeyboardEvent(type, {
        key, bubbles: true, cancelable: true, [modifier]: true,
      });
      for (const name of ['p', ' ', 'w', 'ArrowDown', 'e', 'l']) {
        const down = chord('keydown', name);
        element.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
        expect(pair(input.sample())).toEqual([[0, null, []], [0, null, []]]);
      }
      element.dispatchEvent(key('keydown', 'ArrowDown'));
      expect(input.sample()[1].axis).toBe(1);
      document.body.dispatchEvent(chord('keyup', 'ArrowDown'));
      expect(input.sample()[1].axis).toBe(0);
    }
    expect(action).not.toHaveBeenCalled();
    element.dispatchEvent(key('keydown', 'p'));
    expect(action.mock.calls).toEqual([['pause']]);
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
const STYLED = ['shadowColor', 'shadowBlur', 'fillStyle', 'strokeStyle', 'lineWidth', 'globalAlpha', 'font', 'textAlign', 'textBaseline'];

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
    roundRect(...args) { record('roundRect', args); },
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

  it('lights both rounded paddles and the ball and points the hook in the selected direction', () => {
    const stub = stubContext();
    HTMLCanvasElement.prototype.getContext = () => stub.ctx;
    const view = createView(mount());
    try {
      view.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 400 });
      view.resize();
      const state = newMatch({ mode: 'local', level: 'normal', target: 5 });
      state.players[0].charged = true;
      for (const aim of [-1, 1]) {
        state.players[0].aim = aim;
        stub.calls.length = 0;
        view.draw(state);
        expect(callsOf(stub.calls, 'roundRect')).toHaveLength(2);
        const lit = callsOf(stub.calls, 'fill').filter(call => call.shadowBlur > 0);
        expect(lit.map(call => call.fillStyle)).toEqual(['#eef1f8', '#ffb454', '#7fb0ff']);
        const tip = callsOf(stub.calls, 'lineTo').find(call => call.strokeStyle === '#0e1118');
        expect(Math.sign(tip.args[1] - 20)).toBe(aim);
      }
    } finally {
      view.dispose();
    }
  });

  it('marks the opening catch and keeps the cue until a hook is spent', () => {
    const stub = stubContext();
    HTMLCanvasElement.prototype.getContext = () => stub.ctx;
    const view = createView(mount());
    try {
      view.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 400 });
      view.resize();
      const state = newMatch({ mode: 'local', level: 'normal', target: 5 });
      view.draw({ ...state, phase: 'idle' });
      expect(callsOf(stub.calls, 'fillRect').map(call => call.args)).toContainEqual([4, 158, 24, 4]);
      const band = () => callsOf(stub.calls, 'fillText').at(-1).args[0];
      view.draw({ ...state, scores: [1, 0], longest: 3 });
      expect(band()).toBe('Catch the stripe · Tap a hook · Bend after halfway');
      view.draw({ ...state, curves: [0, 1], longest: 3 });
      expect(band()).toBe('Longest 3');
    } finally {
      view.dispose();
    }
  });

  it('keeps the full hook cue readable on phones and switches back to canvas on resize', () => {
    const stub = stubContext();
    HTMLCanvasElement.prototype.getContext = () => stub.ctx;
    const view = createView(mount());
    const state = newMatch({ mode: 'local', level: 'normal', target: 5 });
    const text = 'Catch the stripe · Tap a hook · Bend after halfway';
    const cue = view.element.querySelector('.volley-cue');
    try {
      for (const [width, height] of [[193, 119], [259, 162], [600, 400]]) {
        view.canvas.getBoundingClientRect = () => ({ width, height });
        view.resize();
        stub.calls.length = 0;
        view.draw(state);
        const painted = callsOf(stub.calls, 'fillText').some(call => call.args[0] === text);
        expect(painted).toBe(width === 600);
        expect(cue.hidden).toBe(painted);
        if (!painted) {
          expect(cue.textContent).toBe(text);
          view.draw({ ...state, curves: [1, 0], longest: 4 });
          expect(cue.textContent).toBe('Longest 4');
        }
      }
    } finally {
      view.dispose();
    }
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
    const [left, , width] = callsOf(stub.calls, 'clearRect')[0].args;
    expect([left, width]).toEqual([-150, 900]);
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

describe('volley match controller', () => {
  afterEach(() => {
    newMatchSpy.mockRestore();
    document.body.replaceChildren();
  });

  it('paints an idle opening on mount, resize and reset with one control set', () => {
    const host = mount();
    const phases = [];
    host.addEventListener('game-state', e => phases.push(e.detail.state));
    const game = create({ container: host });
    try {
      const { draw } = createView.mock.results.at(-1).value;
      expect(draw.mock.calls.at(-1)?.[0]).toMatchObject({
        phase: 'idle', ball: { x: 300, y: 160 }, players: [{ y: 160 }, { y: 160 }],
      });
      expect(host.querySelectorAll('button')).toHaveLength(7);
      expect(host.style.touchAction).not.toBe('none');
      game.resize();
      expect(draw).toHaveBeenCalledTimes(2);
      game.restart();
      game.setParams({ target: 11 });
      expect(phases).toEqual(['idle', 'countdown', 'idle']);
      expect(draw.mock.calls.at(-1)[0]).toMatchObject({ phase: 'idle', params: { target: 11 } });
    } finally {
      game.dispose();
    }
  });

  it('reports only phase strings to the cabinet through pause, resume and results', () => {
    const parent = mount();
    const host = document.createElement('div');
    parent.append(host);
    const events = [];
    parent.addEventListener('game-state', event => events.push(event));
    let frame;
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frame = callback;
      return 1;
    });
    const game = create({ container: host, params: { mode: 'local', target: 5 } });
    try {
      game.restart();
      game.pause();
      game.resume();
      // Five unassisted points, each with 60 countdown and 40 flight ticks.
      for (let ms = 0; ms <= 8400; ms += 100) frame(ms);
      const phases = events.map(event => event.detail.state);
      expect(phases).toEqual([
        'idle', 'countdown', 'paused',
        ...Array(5).fill(['countdown', 'running']).flat(),
        'results',
      ]);
      for (const event of events) {
        expect(event.composed).toBe(true);
        expect(event.detail).toEqual({ state: expect.any(String) });
      }
    } finally {
      game.dispose();
      raf.mockRestore();
    }
  });

  it('stops the terminal tick when a parent removes the host during game-result', () => {
    const parent = mount();
    const host = document.createElement('div');
    parent.append(host);
    const seed = newMatch({ mode: 'local', level: 'normal', target: 5 });
    seed.phase = 'running';
    seed.scores = [4, 4];
    Object.assign(seed.ball, { x: 66, y: 199, vx: -6, vy: 0 });
    newMatchSpy.mockReturnValueOnce(seed);
    let callback;
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => {
      callback = fn;
      return 1;
    });
    const game = create({ container: host, params: seed.params });
    const draw = createView.mock.results.at(-1).value.draw;
    const results = [];
    parent.addEventListener('game-result', e => {
      results.push(e.detail.stats.winner);
      host.remove();
      game.dispose();
      draw.mockClear();
    });
    try {
      game.restart();
      callback(0);
      callback(20);
      expect(results).toEqual(['right']);
      expect(draw).not.toHaveBeenCalled();
      expect(raf).toHaveBeenCalledTimes(2);
    } finally {
      game.dispose();
      raf.mockRestore();
    }
  });

  it('caps stalled frames and reports one terminal point', () => {
    // --- one fake rAF queue stands in for the display
    const queued = [];
    let nextId = 1;
    const realRequest = window.requestAnimationFrame;
    const realCancel = window.cancelAnimationFrame;
    window.requestAnimationFrame = (callback) => {
      const id = nextId++;
      queued.push({ id, callback });
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      const index = queued.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        queued.splice(index, 1);
      }
    };

    const container = document.createElement('div');
    const element = document.createElement('div');
    element.tabIndex = 0;
    document.body.append(container, element);

    /** @type {Array<Record<string, unknown>>} */
    const states = [];
    /** @type {Array<Record<string, unknown>>} */
    const results = [];
    element.addEventListener('game-state', (event) => {
      states.push(event.detail);
    });
    element.addEventListener('game-result', (event) => {
      results.push(event.detail);
    });

    const callsBefore = newMatchSpy.mock.calls.length;
    const game = create({ container, params: { mode: 'local', level: 'normal', target: 5 }, element });
    const drawSpy = createView.mock.results.at(-1).value.draw;

    try {
      // --- the schema carries the labelled selects and the live sound flag
      expect(Object.keys(meta.params)).toEqual(['mode', 'level', 'target', 'sound']);
      expect(meta.params.mode).toEqual({ type: 'select', label: 'Mode', options: ['solo', 'local'], default: 'solo' });
      expect(meta.params.level).toEqual({ type: 'select', label: 'Level', options: ['normal', 'easy', 'hard'], default: 'normal' });
      expect(meta.params.target).toEqual({ type: 'select', label: 'Target', options: ['7', '5', '11'], default: '7' });
      expect(meta.params.sound).toEqual({ type: 'boolean', label: 'Sound', default: false });

      // --- idle schedules nothing at all and creates no match: no ticking
      // before the serve. The spy counts from a baseline taken before the
      // mount, since the view gate above served one match through the very
      // same factory.
      expect(queued).toHaveLength(0);
      expect(newMatchSpy.mock.calls.length).toBe(callsBefore);
      expect(states.shift().state).toBe('idle');
      drawSpy.mockClear();

      // --- serve local at target 5 from idle
      container.querySelector('[data-action="serve"]').click();
      expect(queued).toHaveLength(1);
      expect(drawSpy).not.toHaveBeenCalled();

      // --- one callback only establishes the timestamp; a full second of
      // stall caps its debt at six ticks and lands the countdown at 54
      const pump = (at) => {
        const entry = queued.shift();
        expect(entry).toBeDefined();
        entry.callback(at);
      };
      pump(0);
      expect(drawSpy).not.toHaveBeenCalled();
      pump(1000);
      expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(54);
      expect(states).toEqual([{ state: 'countdown' }]);

      // --- Space is ignored while the match is live: three more ticks, no
      // second match and no second transition
      element.dispatchEvent(key('keydown', ' '));
      expect(newMatchSpy.mock.calls.length).toBe(callsBefore + 1);
      pump(1050);
      expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(51);
      expect(states).toHaveLength(1);

      // --- the terminal branch alone fabricates the near-point match
      const realNewMatch = newMatchSpy.getMockImplementation();
      newMatchSpy.mockImplementation(() => ({
        phase: 'running',
        countdown: 0,
        params: { mode: 'local', level: 'normal', target: 5 },
        scores: [4, 4],
        players: [
          { y: 160, charged: false, aim: 0 },
          { y: 160, charged: false, aim: 0 },
        ],
        ball: { x: 66, y: 199, vx: -6, vy: 0, spin: 0, remaining: 0 },
        flightAge: 0,
        cpuTarget: 160,
        rally: 0,
        longest: 9,
        curves: [2, 1],
        winner: null,
        receiver: 0,
      }));
      game.restart();
      pump(3000);
      pump(3020);

      // --- the graze past thirty-eight ends the match at four five
      expect(states.at(-1)).toEqual({ state: 'results' });
      expect(results).toEqual([{
        name: 'volley',
        mode: 'local',
        stats: { left: 4, right: 5, winner: 'right', longest: 9, leftCurves: 2, rightCurves: 1, level: 'normal', target: 5 },
        best: null,
      }]);

      // --- the same win reaches the live region, naming the winner and the
      // score, and it lands after the point line so the result is what a
      // reader hears last
      expect(container.querySelector('.volley-status').getAttribute('aria-live')).toBe('polite');
      expect(container.querySelector('.volley-status').textContent).toBe('right wins 4 to 5');

      // --- redrawing the terminal frame twice still reports one result
      const drawn = drawSpy.mock.calls.length;
      game.resize();
      game.resize();
      expect(drawSpy.mock.calls.length - drawn).toBe(2);
      expect(drawSpy.mock.calls.at(-1)[0].phase).toBe('results');
      expect(results).toHaveLength(1);

      newMatchSpy.mockImplementation(realNewMatch);

      // --- a rematch serves the real rules again and can report again. The
      // fresh chain re-establishes its timestamp on the first callback, so
      // one tick at twenty milliseconds lands the countdown at fifty-nine.
      element.dispatchEvent(key('keydown', ' '));
      expect(queued).toHaveLength(1);
      expect(newMatchSpy.mock.calls.at(-1)[0]).toEqual({ mode: 'local', level: 'normal', target: 5 });
      expect(container.querySelector('.volley-status').textContent).not.toContain('wins');
      pump(5000);
      pump(5020);
      expect(drawSpy.mock.calls.at(-1)[0].countdown).toBe(59);
      expect(states.map((entry) => entry.state)).toEqual(['countdown', 'running', 'results', 'countdown']);
      expect(results).toHaveLength(1);
    } finally {
      game.dispose();
      window.requestAnimationFrame = realRequest;
      window.cancelAnimationFrame = realCancel;
    }
  });

  it('plays ordered volley cues and preserves play across mute', () => {
    // --- one fake rAF queue stands in for the display
    const queued = [];
    let nextId = 1;
    const realRequest = window.requestAnimationFrame;
    const realCancel = window.cancelAnimationFrame;
    window.requestAnimationFrame = (callback) => {
      const id = nextId++;
      queued.push({ id, callback });
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      const index = queued.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        queued.splice(index, 1);
      }
    };

    // --- the pump mirrors the production accumulator with the same double
    // arithmetic, so each call is proven to run exactly the ticks it was
    // asked for: the debt is steered to the middle of a tick window and the
    // six-tick cap absorbs the overshoot of a full batch.
    let clock = 0;
    let last = null;
    let debt = 0;
    const pumpTo = (expected) => {
      clock += Math.max(0, expected * 1000 + 500 - debt) / 60;
      const entry = queued.shift();
      expect(entry).toBeDefined();
      entry.callback(clock);
      debt = Math.min(6000, debt + Math.max(0, clock - (last ?? clock)) * 60);
      last = clock;
      let ticks = 0;
      while (debt >= 1000) {
        debt -= 1000;
        ticks += 1;
      }
      expect(ticks).toBe(expected);
    };
    const pumpTicks = (total) => {
      let remaining = total;
      while (remaining > 0) {
        const batch = Math.min(6, remaining);
        pumpTo(batch);
        remaining -= batch;
      }
    };

    const container = document.createElement('div');
    const element = document.createElement('div');
    element.tabIndex = 0;
    document.body.append(container, element);

    /** @type {Array<Record<string, unknown>>} */
    const states = [];
    element.addEventListener('game-state', (event) => {
      states.push(event.detail);
    });

    // --- the recording stand-in for the shared sound module
    const log = [];
    const handle = {
      unlock: () => log.push('unlock'),
      play: (name) => log.push(['play', name]),
      drive: () => {},
      stop: () => log.push('stop'),
      setEnabled: (on) => log.push(['setEnabled', on]),
      dispose: () => log.push('dispose'),
    };
    const mountsBefore = mountSoundSpy.mock.calls.length;
    mountSoundSpy.mockImplementationOnce(() => handle);

    const game = create({ container, params: {}, element });
    const drawSpy = createView.mock.results.at(-1).value.draw;
    const soundButton = container.querySelector('[data-action="sound"]');
    const serveButton = container.querySelector('[data-action="serve"]');

    try {
      // --- exactly one mount per mount call, started disabled
      expect(mountSoundSpy.mock.calls.length).toBe(mountsBefore + 1);
      expect(mountSoundSpy.mock.calls.at(-1)).toEqual([element, 'volley', false]);
      expect(container.querySelector('canvas').closest('[data-sound]').dataset.sound).toBe('false');

      // --- the enabling click enables and unlocks inside the one gesture
      soundButton.click();
      expect(log).toEqual([['setEnabled', true], 'unlock']);
      expect(soundButton.closest('[data-sound]').dataset.sound).toBe('true');

      // --- the opening script: left holds up for eight ticks, taps the down
      // hook on 101 and holds up again from 181 to 196
      serveButton.click();
      expect(queued).toHaveLength(1);
      element.dispatchEvent(key('keydown', 'w'));
      pumpTo(0);
      pumpTicks(8);
      element.dispatchEvent(key('keyup', 'w'));
      pumpTicks(92);
      element.dispatchEvent(key('keydown', 'd'));
      pumpTicks(1);
      element.dispatchEvent(key('keyup', 'd'));
      pumpTicks(79);
      element.dispatchEvent(key('keydown', 'w'));
      pumpTicks(16);
      element.dispatchEvent(key('keyup', 'w'));
      pumpTicks(64);

      // --- the ordered cues of the opening through tick 260. Only the play
      // cues are compared: the enable the gesture above recorded is an array
      // entry too, and it must not take part in the cue order.
      expect(log.filter((entry) => entry[0] === 'play')).toEqual([
        ['play', 'left'],
        ['play', 'bank'],
        ['play', 'right'],
        ['play', 'left'],
        ['play', 'spend'],
      ]);
      expect(states.map((entry) => entry.state)).toEqual(['idle', 'countdown', 'running']);

      // --- the real bank cue projects to the gate's note table
      expect(score('volley', 'bank').map((note) => [note.hz, note.delay, note.ms]))
        .toEqual([[660, 0, 99], [880, 62, 99]]);

      // --- mute through the button, then echo the merged parameters back:
      // one disable, no repeated work, and the rally still at three
      const afterOpening = log.length;
      soundButton.click();
      expect(log.slice(afterOpening)).toEqual([['setEnabled', false]]);
      expect(log.filter((entry) => entry[0] === 'setEnabled' && entry[1] === false)).toHaveLength(1);
      game.setParams({ mode: 'solo', level: 'normal', target: 7, sound: false });
      expect(log).toHaveLength(afterOpening + 1);
      expect(log.filter((entry) => entry[0] === 'setEnabled')).toHaveLength(2);
      expect(soundButton.closest('[data-sound]').dataset.sound).toBe('false');
      expect(states.map((entry) => entry.state)).toEqual(['idle', 'countdown', 'running']);
      expect([drawSpy.mock.calls.at(-1)[0].phase, drawSpy.mock.calls.at(-1)[0].rally])
        .toEqual(['running', 3]);

      // --- pausing and restarting both stop the voices
      game.pause();
      game.resume();
      game.restart();
      expect(log.filter((entry) => entry === 'stop')).toHaveLength(2);
      expect(log.at(-1)).toBe('stop');

      // --- a non-sound parameter change stops the voices on the way back
      // to idle: the reset branch of setParams silences the court too
      const beforeReset = log.length;
      game.setParams({ target: 5 });
      expect(log.slice(beforeReset)).toEqual([['setEnabled', false], 'stop']);
      expect(states.at(-1).state).toBe('idle');
      game.dispose();

      // --- a separate unassisted opening loses the point and nothing else
      last = null;
      debt = 0;
      mountSoundSpy.mockImplementationOnce(() => handle);
      const quietContainer = document.createElement('div');
      const quietElement = document.createElement('div');
      quietElement.tabIndex = 0;
      document.body.append(quietContainer, quietElement);
      const quietGame = create({ container: quietContainer, params: {}, element: quietElement });
      const quietDraw = createView.mock.results.at(-1).value.draw;
      log.length = 0;
      quietContainer.querySelector('[data-action="serve"]').click();
      pumpTo(0);
      pumpTicks(100);
      expect(log).toEqual([['play', 'point']]);
      expect(quietDraw.mock.calls.at(-1)[0].scores).toEqual([0, 1]);
      const quietStatus = quietContainer.querySelector('.volley-status');
      expect(quietStatus.getAttribute('aria-live')).toBe('polite');
      expect(quietStatus.textContent).toBe('Point — 0 to 1');
      quietGame.dispose();

      // --- a blocked AudioContext leaves every control functional
      last = null;
      debt = 0;
      const realAudioContext = window.AudioContext;
      window.AudioContext = class BlockedAudioContext {
        constructor() {
          throw new Error('blocked');
        }
      };
      try {
        const blockedContainer = document.createElement('div');
        const blockedElement = document.createElement('div');
        blockedElement.tabIndex = 0;
        document.body.append(blockedContainer, blockedElement);
        const blockedGame = create({ container: blockedContainer, params: {}, element: blockedElement });
        const blockedDraw = createView.mock.results.at(-1).value.draw;
        const blockedSoundButton = blockedContainer.querySelector('[data-action="sound"]');
        blockedSoundButton.click();
        expect(blockedSoundButton.closest('[data-sound]').dataset.sound).toBe('true');
        blockedContainer.querySelector('[data-action="serve"]').click();
        pumpTo(0);
        pumpTicks(5);
        expect(blockedDraw.mock.calls.at(-1)[0].countdown).toBe(55);
        blockedContainer.querySelector('[data-action="pause"]').click();
        expect(blockedDraw.mock.calls.at(-1)[0].countdown).toBe(55);
        blockedContainer.querySelector('[data-action="pause"]').click();
        blockedSoundButton.click();
        expect(blockedSoundButton.closest('[data-sound]').dataset.sound).toBe('false');
        blockedGame.dispose();
      } finally {
        if (realAudioContext === undefined) {
          delete window.AudioContext;
        } else {
          window.AudioContext = realAudioContext;
        }
      }
    } finally {
      mountSoundSpy.mockRestore();
      game.dispose();
      window.requestAnimationFrame = realRequest;
      window.cancelAnimationFrame = realCancel;
    }
  });
});

describe('volley host entry', () => {
  it('reflects menu and sound choices without restarting on the attribute echo', async () => {
    const host = document.createElement('arcade-game');
    host.setAttribute('name', 'volley');
    const ready = new Promise(resolve => host.addEventListener('game-ready', resolve));
    document.body.append(host);
    await ready;
    const states = [];
    host.addEventListener('game-state', e => states.push(e.detail.state));
    for (const [key, value] of Object.entries({ mode: 'local', level: 'hard', target: '11' })) {
      const select = host.querySelector('[data-param=' + key + ']');
      select.value = value;
      select.dispatchEvent(new Event('change'));
      expect(host.getAttribute(key)).toBe(value);
    }
    host.querySelector('[data-action=serve]').click();
    host.querySelector('[data-action=sound]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.getAttribute('sound')).toBe('true');
    expect(states).toEqual(['countdown']);
    expect(newMatchSpy).toHaveBeenLastCalledWith({ mode: 'local', level: 'hard', target: 11 });
    host.remove();
  });

  it('loads volley once and respects typed host attributes', async () => {
    // One macrotask turn flushes the host's MutationObserver records, so a
    // retyped attribute has reached the game before the next assertion.
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    const element = document.createElement('arcade-game');
    element.setAttribute('name', 'volley');
    element.setAttribute('mode', 'local');
    element.setAttribute('target', '5');
    element.setAttribute('sound', 'false');

    /** @type {Array<CustomEvent>} */
    const ready = [];
    /** @type {Array<Record<string, unknown>>} */
    const states = [];
    // The ready listener is attached before the append, so the first game-ready
    // can never slip past it.
    const readySeen = new Promise((resolve) => {
      element.addEventListener('game-ready', (event) => {
        ready.push(event);
        resolve(event);
      });
    });
    element.addEventListener('game-state', (event) => {
      states.push(event.detail);
    });

    document.body.append(element);
    await readySeen;
    await flush();

    // --- the registry carries volley exactly once and the host loaded it once
    expect(ready).toHaveLength(1);
    expect(ready[0].detail.name).toBe('volley');
    expect(GAME_NAMES.filter((name) => name === 'volley')).toEqual(['volley']);

    // --- the published sentence is the picker record's own, and the lazy
    // loader exports exactly the two contract keys
    expect(ready[0].detail.meta.blurb).toBe(GAME_INFO.volley.blurb);
    const loader = await GAMES.volley();
    expect(Object.keys(loader).sort()).toEqual(['create', 'meta']);

    const root = element.querySelector('.volley-view');

    // --- serving opens the countdown; retyping the target to 11 clears the
    // match back to idle, and the menu reflects the numeric target while the
    // sound flag stays disabled
    element.querySelector('[data-action="serve"]').click();
    element.setAttribute('target', '11');
    await flush();

    expect(states.shift().state).toBe('idle');
    expect(states).toHaveLength(2);
    expect(states[0].state).toBe('countdown');
    expect(states[1]).toEqual({ state: 'idle' });
    const { draw } = createView.mock.results.at(-1).value;
    expect(draw.mock.calls.at(-1)[0]).toMatchObject({ phase: 'idle', params: { target: 11 } });
    expect(root.dataset.target).toBe('11');
    expect(root.dataset.sound).toBe('false');

    // --- an out-of-range target falls back to the schema default of 7
    element.setAttribute('target', '8');
    await flush();
    expect(root.dataset.target).toBe('7');
    expect(states).toHaveLength(2);

    // --- removal mid-countdown disposes the mount: no owned canvas remains
    element.querySelector('[data-action="serve"]').click();
    expect(states).toHaveLength(3);
    expect(states[2].state).toBe('countdown');
    element.remove();
    expect(element.querySelectorAll('canvas')).toHaveLength(0);
  });
});