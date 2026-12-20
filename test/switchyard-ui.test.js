import { it, expect, vi } from 'vitest';

import { mountSound } from '../src/audio/sound.js';
import { initial, command, step } from '../src/games/switchyard/rules.js';
import { createPanel } from '../src/games/switchyard/view.js';
import { create } from '../src/games/switchyard/index.js';
import { GAMES, GAME_NAMES } from '../src/arcade-game.js';
import { GAME_INFO } from '../src/index.js';

// happy-dom ships no matchMedia, and the panel re-reads it on every render.
// Each test flips this flag explicitly instead of inheriting a default.
let reducedMotion = false;
window.matchMedia = (query) => ({
  matches: reducedMotion && query.includes('prefers-reduced-motion'),
  media: query,
});

function setSize(container, width, height) {
  Object.defineProperty(container, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: height, configurable: true });
}

function buttonsOf(root) {
  return [...root.querySelectorAll('button')];
}

it('projects missed stops and reflows one persistent panel', () => {
  reducedMotion = false;

  // The host carries its own sizing before the panel ever touches it.
  const container = document.createElement('div');
  container.style.minHeight = '123px';
  setSize(container, 900, 600);
  document.body.append(container);

  const panel = createPanel(container);
  const root = panel.root;
  expect(container.children).toHaveLength(1);
  expect(container.firstElementChild).toBe(root);

  // At 900x600, idle dusk: 0/27 on the clock strip, score 0, and the
  // next three unlaunched tickets are IDs 1, 2, 3 due at 5, 11, 12.
  panel.render(initial('dusk'), 'idle', 0, true);
  expect(root.querySelector('[data-stat="tick"]').textContent).toBe('0/27');
  expect(root.querySelector('[data-stat="score"]').textContent).toBe('0');
  const cards = [...root.querySelectorAll('[data-ticket]')];
  expect(cards.map((card) => Number(card.dataset.ticket))).toEqual([1, 2, 3]);
  expect(
    [...root.querySelectorAll('[data-ticket] [data-field="due"]')].map((field) => Number(field.textContent)),
  ).toEqual([5, 11, 12]);

  // Dispatch, then two steps: ticket 1 rides Gate -> A while point A
  // stays on LOOP, and block A lights up as the highlighted block.
  let yard = command(initial('dusk'), 'dispatch');
  yard = step(yard);
  yard = step(yard);
  expect(yard.tick).toBe(2);
  expect(yard.blocks).toEqual([null, 1, null, null]);
  panel.render(yard, 'running', 1500, true);

  const socketA = root.querySelector('[data-block="1"]');
  expect(socketA.getAttribute('data-id')).toBe('1');
  expect(socketA.querySelector('[data-point="A"]').textContent).toBe('LOOP');
  expect(socketA.getAttribute('data-active')).toBe('true');

  // One step without flipping: the train rolls on to B, and the hint
  // traces the return lap B -> C -> Gate -> A with its projection.
  yard = step(yard);
  expect(yard.tick).toBe(3);
  expect(yard.blocks).toEqual([null, null, 1, null]);
  panel.render(yard, 'running', 1400, true);
  expect(root.querySelector('[data-block="2"]').getAttribute('data-id')).toBe('1');
  expect(root.querySelector('[data-hint]').textContent).toBe('B→C→Gate→A→exit · earliest tick 7 · 2 late');

  // The same lap against a yard where ticket 2 holds the gate can only
  // be a lower bound, so the projection is labeled with ≥, never a tick.
  panel.render(
    { ...initial('dusk'), tick: 3, launched: 2, blocks: [2, null, 1, null] },
    'running',
    1400,
    true,
  );
  expect(root.querySelector('[data-hint]').textContent).toBe('B→C→Gate→A→exit · ≥ tick 7');

  // Loop the train home, open A exactly on arrival, and step once more:
  // ticket 1 settles late at tick 7 (r = -2, pays 40) and the yard is
  // empty again.
  yard = step(yard);
  yard = step(yard);
  yard = step(yard);
  expect(yard.tick).toBe(6);
  expect(yard.blocks).toEqual([null, 1, null, null]);
  yard = command(yard, 'A');
  expect(yard.outMask).toBe(1);
  yard = step(yard);
  expect(yard.tick).toBe(7);
  expect(yard.blocks).toEqual([null, null, null, null]);
  expect([yard.score, yard.delivered, yard.late, yard.streak]).toEqual([40, 1, 1, 0]);
  panel.render(yard, 'running', 1300, true);

  // The first exit succeeded with A open: the script hint takes over
  // until the point is corrected back to LOOP.
  expect(root.querySelector('[data-hint]').textContent).toBe('Leave A on LOOP for C');
  yard = command(yard, 'A');
  expect(yard.outMask).toBe(0);
  panel.render(yard, 'running', 1200, true);
  expect(root.querySelector('[data-hint]').textContent).not.toContain('Leave A on LOOP for C');

  // Reflow one persistent panel: 560 stays roomy, 559 and 320 go
  // compact, the ticket strip turns horizontal, the state never changes,
  // and no button is ever rebuilt.
  const buttons = buttonsOf(root);
  expect(buttons).toHaveLength(5);
  panel.resize();
  expect(root.dataset.compact).toBe('false');
  setSize(container, 560, 600);
  panel.resize();
  expect(root.dataset.compact).toBe('false');

  setSize(container, 559, 600);
  panel.resize();
  expect(root.dataset.compact).toBe('true');
  expect(root.querySelector('[data-tickets]').dataset.layout).toBe('row');

  setSize(container, 320, 600);
  panel.resize();
  expect(root.dataset.compact).toBe('true');
  expect(container.children).toHaveLength(1);
  expect(container.firstElementChild).toBe(root);
  const reflowed = buttonsOf(root);
  expect(reflowed).toHaveLength(buttons.length);
  for (let i = 0; i < buttons.length; i += 1) {
    expect(reflowed[i]).toBe(buttons[i]);
  }
  expect(root.querySelector('[data-stat="tick"]').textContent).toBe('7/27');
  expect(root.querySelector('[data-stat="score"]').textContent).toBe('40');

  // Under reduced motion the sweeping clock is replaced by tenths of a
  // second remaining, engines snap instead of sliding, and no sweep is
  // drawn at all.
  reducedMotion = true;
  const atB = { ...initial('dusk'), tick: 3, launched: 1, blocks: [null, null, 1, null] };
  panel.render(atB, 'running', 1250, true);
  expect(root.querySelector('[data-clock="readout"]').textContent).toBe('1.3s remaining');
  expect(root.querySelector('[data-clock="sweep"]')).toBe(null);
  const engine = root.querySelector('[data-engine="1"]');
  expect(engine.getAttribute('style')).toContain('transition: none');

  // Otherwise changed positions animate for 180ms on the same engine
  // element: the marker persists and only its placement is rewritten.
  reducedMotion = false;
  const slid = step(atB);
  const engineBefore = root.querySelector('[data-engine="1"]');
  const styleBefore = engineBefore.getAttribute('style');
  panel.render(slid, 'running', 1100, true);
  const engineAfter = root.querySelector('[data-engine="1"]');
  expect(engineAfter).toBe(engineBefore);
  expect(engineAfter.getAttribute('style')).not.toBe(styleBefore);
  expect(engineAfter.getAttribute('style')).toContain('180ms');

  // Disposal hands the host back its own sizing and leaves nothing behind.
  panel.dispose();
  expect(container.style.minHeight).toBe('123px');
  expect(container.children).toHaveLength(0);
  panel.dispose();
});

it('marks sockets, points, lamps and engines from the yard', () => {
  reducedMotion = false;
  const container = document.createElement('div');
  setSize(container, 900, 600);
  document.body.append(container);
  const panel = createPanel(container);

  // Synthetic end board at tick 9: Gate 3, B 2, C 1, points A and C open.
  const yard = {
    ...initial('dusk'),
    tick: 9,
    blocks: [3, null, 2, 1],
    launched: 4,
    delivered: 3,
    wrong: 1,
    jam: 2,
    streak: 2,
    score: 200,
    outMask: 5,
  };
  panel.render(yard, 'running', 900, false);

  const root = panel.root;
  expect(root.querySelector('[data-block="0"]').getAttribute('data-id')).toBe('3');
  expect(root.querySelector('[data-block="1"]').hasAttribute('data-id')).toBe(false);
  expect(root.querySelector('[data-block="2"]').getAttribute('data-id')).toBe('2');
  expect(root.querySelector('[data-block="3"]').getAttribute('data-id')).toBe('1');
  // Gate can move. B must wait even though C will exit on this step.
  expect([...root.querySelectorAll('[data-blocked]')].map(x => x.dataset.blocked))
    .toEqual(['false', 'false', 'true', 'false']);
  expect(root.querySelector('[data-block="1"]').getAttribute('data-blocked')).toBe('false');

  expect(root.querySelector('[data-point="A"]').textContent).toBe('OUT');
  expect(root.querySelector('[data-point="B"]').textContent).toBe('LOOP');
  expect(root.querySelector('[data-point="C"]').textContent).toBe('OUT');

  const errorLamps = [...root.querySelectorAll('[data-lamp="error"]')];
  expect(errorLamps).toHaveLength(2);
  expect(errorLamps.map((lamp) => lamp.dataset.lit)).toEqual(['true', 'false']);
  const jamLamps = [...root.querySelectorAll('[data-lamp="jam"]')];
  expect(jamLamps).toHaveLength(3);
  expect(jamLamps.map((lamp) => lamp.dataset.lit)).toEqual(['true', 'true', 'false']);
  expect(root.querySelector('[data-lamp="sound"]').dataset.lit).toBe('false');

  // Engines carry their ticket ID and destination shape: 3 wants B
  // (triangle), 2 wants C (square), 1 wants A (circle).
  const engines = [...root.querySelectorAll('[data-engine]')];
  expect(engines.map((engine) => Number(engine.getAttribute('data-engine')))).toEqual([3, 2, 1]);
  expect(engines.map((engine) => engine.getAttribute('data-shape'))).toEqual(['triangle', 'square', 'circle']);

  panel.dispose();
});

it('labels a blocked projection as a lower bound', () => {
  reducedMotion = false;
  const container = document.createElement('div');
  setSize(container, 900, 600);
  document.body.append(container);
  const panel = createPanel(container);

  // Ticket 1 waits at B while ticket 2 holds the gate, so the projection
  // B -> C -> Gate -> A can only be a lower bound, never an exact tick.
  const yard = { ...initial('dusk'), tick: 3, launched: 2, blocks: [2, null, 1, null] };
  panel.render(yard, 'running', 1000, true);
  expect(panel.root.querySelector('[data-hint]').textContent).toBe('B→C→Gate→A→exit · ≥ tick 7');

  panel.dispose();
});

it('preserves focus on a control across redraws', () => {
  reducedMotion = false;
  const container = document.createElement('div');
  setSize(container, 900, 600);
  document.body.append(container);
  const panel = createPanel(container);

  panel.render(initial('dusk'), 'idle', 0, true);
  const dispatch = panel.root.querySelector('[data-action="dispatch"]');
  dispatch.focus();
  expect(document.activeElement).toBe(dispatch);

  // Redraw with new state and a reflow in between: focus never moves.
  panel.render({ ...initial('dusk'), tick: 5, launched: 2 }, 'running', 800, true);
  panel.resize();
  expect(document.activeElement).toBe(dispatch);
  expect(panel.root.contains(dispatch)).toBe(true);

  panel.dispose();
});

it('mirrors every action with labelled tap buttons', () => {
  reducedMotion = false;
  const container = document.createElement('div');
  setSize(container, 900, 600);
  document.body.append(container);
  const panel = createPanel(container);
  panel.render(initial('dusk'), 'idle', 0, true);

  const actions = [...panel.root.querySelectorAll('button')].map((button) => button.dataset.action);
  expect(actions).toEqual(['dispatch', 'pause', 'A', 'B', 'C']);
  for (const button of panel.root.querySelectorAll('button')) {
    expect(button.textContent.trim().length).toBeGreaterThan(0);
  }
  expect(panel.root.querySelector('[data-action="A"]').dataset.block).toBe('1');
  expect(panel.root.querySelector('[data-action="B"]').dataset.block).toBe('2');
  expect(panel.root.querySelector('[data-action="C"]').dataset.block).toBe('3');

  panel.dispose();
});

it('scopes its stylesheet to the cartridge palette', () => {
  reducedMotion = false;
  const container = document.createElement('div');
  setSize(container, 900, 600);
  document.body.append(container);
  const panel = createPanel(container);

  const css = panel.root.querySelector('style').textContent;
  for (const hex of ['#101827', '#718399', '#FFF2CF', '#FFBB52', '#71E3CA', '#FF776E']) {
    expect(css).toContain(hex);
  }
  expect(css).toContain('.sw-root');
  expect(css).toContain('44px');

  panel.dispose();
});

// The direct-mount gate for SWITCHYARD-08: one shift read entirely through
// the events the mount emits, the clock the panel paints and the frame
// queue the test drives by hand. No run internals are touched.
it('preserves fractional time without replaying hidden time', () => {
  reducedMotion = true;

  // happy-dom ships no storage, so the gate installs its own stand-in and
  // states the record key it starts from: empty.
  const records = new Map();
  const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: (key) => records.delete(key),
    },
  });
  window.localStorage.removeItem('arcade:switchyard:best:dusk');
  expect(window.localStorage.getItem('arcade:switchyard:best:dusk')).toBe(null);

  // Every observer instance is recorded so the gate can count them.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  let lastCallback = null;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    lastCallback = callback;
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };
  const intervals = vi.spyOn(globalThis, 'setInterval');

  function restore() {
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
    if (realStorage === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', realStorage);
    }
    intervals.mockRestore();
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  // The host is connected and focusable before the mount is built, and the
  // container and the element are the same node.
  const host = document.createElement('div');
  host.tabIndex = 0;
  document.body.append(host);
  const events = [];
  for (const type of ['game-state', 'game-result']) {
    host.addEventListener(type, (event) => events.push({ type, detail: event.detail }));
  }
  const states = () => events.filter((event) => event.type === 'game-state').map((event) => event.detail.state);
  const readout = () => host.querySelector('[data-clock="readout"]').textContent;
  const tickStat = () => host.querySelector('[data-stat="tick"]').textContent;

  try {
    const game = create({ container: host, params: { mode: 'dusk', sound: false }, element: host });
    const startButton = [...host.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Start',
    );
    const pauseTap = host.querySelector('[data-action="pause"]');
    expect(startButton).toBeDefined();
    expect(pauseTap).not.toBeNull();

    // Create leaves the yard idle with no frame armed, and the mount owns
    // exactly one observer over the host.
    expect(states()).toEqual(['idle']);
    expect(queue.size).toBe(0);
    expect(observers).toHaveLength(1);
    expect(observers[0].targets).toEqual([host]);

    // Start runs the shift and arms exactly one frame.
    startButton.click();
    expect(states()).toEqual(['idle', 'running']);
    expect(queue.size).toBe(1);

    // 0, 1000, 1250, 1500: the 1000ms gap is clamped to 250ms, so 750ms of
    // the 2000ms tick is banked and 1250ms remain.
    deliver(0);
    deliver(1000);
    deliver(1250);
    deliver(1500);
    expect(states()).toEqual(['idle', 'running']);
    expect(tickStat()).toBe('0/27');
    expect(readout()).toBe('1.3s remaining');

    // A host suspension cancels the armed frame and clears the stamp; a
    // second suspension is inert.
    game.pause();
    game.pause();
    expect(states()).toEqual(['idle', 'running', 'paused']);
    expect(queue.size).toBe(0);

    // The callback that suspension cancelled is stale and never runs.
    lastCallback(1600);
    expect(tickStat()).toBe('0/27');
    expect(readout()).toBe('1.3s remaining');
    expect(queue.size).toBe(0);

    // Resuming twice runs again with exactly one frame armed.
    game.resume();
    game.resume();
    expect(states()).toEqual(['idle', 'running', 'paused', 'running']);
    expect(queue.size).toBe(1);

    // The first frame after the suspension is a baseline, so the 7500ms the
    // shift spent hidden is never replayed and the banked 750ms survives.
    deliver(9000);
    expect(tickStat()).toBe('0/27');
    expect(readout()).toBe('1.3s remaining');
    deliver(9250);
    deliver(9500);
    deliver(9750);
    deliver(10000);
    expect(tickStat()).toBe('0/27');

    // One more quarter tick closes the bank and steps exactly once.
    deliver(10250);
    expect(tickStat()).toBe('1/27');
    expect(readout()).toBe('2.0s remaining');

    // Pausing then restarting lands on a fresh idle board, and resuming an
    // idle board leaves it idle.
    game.pause();
    game.restart();
    expect(states()).toEqual(['idle', 'running', 'paused', 'running', 'paused', 'idle']);
    expect(queue.size).toBe(0);
    const settled = states().length;
    game.resume();
    expect(states()).toHaveLength(settled);
    expect(tickStat()).toBe('0/27');

    // A shift left alone runs to its last playable tick, then halts at
    // results and announces that phase once.
    startButton.click();
    expect(states().at(-1)).toBe('running');
    let clock = 20000;
    expect(deliver(clock)).toBe(true);
    clock += 250;
    for (let n = 0; n < 216; n += 1) {
      expect(deliver(clock)).toBe(true);
      clock += 250;
    }
    expect(tickStat()).toBe('27/27');
    expect(states().at(-1)).toBe('results');
    expect(states().filter((state) => state === 'results')).toHaveLength(1);
    expect(queue.size).toBe(0);
    expect(startButton.textContent).toBe('Retry');
    expect(host.querySelector('[aria-live="polite"]').textContent).toBe(
      'Dawn arrived with tickets still running. Score 0. Delivered 0. Late 0. Wrong 0. Unfinished 8.',
    );
    const results = events.filter((event) => event.type === 'game-result');
    expect(results).toHaveLength(1);
    expect(results[0].detail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'timeout', tick: 27, score: 0, delivered: 0, late: 0, wrong: 0, unfinished: 8 },
      best: null,
    });

    // A shift that never cleared records nothing, and the halted mount
    // ignores a callback armed before it stopped.
    expect(window.localStorage.getItem('arcade:switchyard:best:dusk')).toBe(null);
    const halted = states().length;
    lastCallback(30000);
    expect(states()).toHaveLength(halted);
    expect(queue.size).toBe(0);

    // The manual pause is its own flag: it stacks with a host suspension
    // and neither one lifts the other.
    startButton.click();
    expect(states().at(-1)).toBe('running');
    pauseTap.click();
    expect(states().at(-1)).toBe('paused');
    expect(queue.size).toBe(0);
    expect(pauseTap.textContent).toBe('Resume');
    let counted = states().length;
    game.pause();
    expect(states()).toHaveLength(counted);
    expect(pauseTap.textContent).toBe('Resume');
    pauseTap.click();
    expect(states()).toHaveLength(counted);
    expect(pauseTap.textContent).toBe('Pause');
    game.resume();
    expect(states().at(-1)).toBe('running');
    expect(queue.size).toBe(1);

    // A reset clears the manual pause only: the host suspension survives it.
    pauseTap.click();
    expect(states().at(-1)).toBe('paused');
    game.pause();
    game.restart();
    expect(states().at(-1)).toBe('idle');
    expect(pauseTap.textContent).toBe('Pause');
    startButton.click();
    expect(states().at(-1)).toBe('paused');
    game.resume();
    expect(states().at(-1)).toBe('running');

    // Disposal is idempotent: the observer disconnects, the panel and every
    // listener go, and the host is handed back empty.
    game.dispose();
    game.dispose();
    expect(observers[0].disconnected).toBe(true);
    expect(host.childNodes).toHaveLength(0);
    expect(queue.size).toBe(0);
    counted = states().length;
    startButton.click();
    pauseTap.click();
    expect(states()).toHaveLength(counted);
    expect(intervals).not.toHaveBeenCalled();
  } finally {
    host.remove();
    restore();
    reducedMotion = false;
  }
});

// The SWITCHYARD-09 gate: taps and keys drive the same yard, the manual
// pause survives a host suspension, and no key ever escapes its own host.
it('matches taps to keyboard and keeps manual pause across host resume', () => {
  reducedMotion = true;

  // happy-dom ships no storage, so the gate installs its own stand-in and
  // states the record key it starts from: empty.
  const records = new Map();
  const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: (key) => records.delete(key),
    },
  });
  window.localStorage.removeItem('arcade:switchyard:best:dusk');
  expect(window.localStorage.getItem('arcade:switchyard:best:dusk')).toBe(null);

  // Every observer instance is recorded so the gate can count them.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  let lastCallback = null;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    lastCallback = callback;
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };
  const intervals = vi.spyOn(globalThis, 'setInterval');

  function restore() {
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
    if (realStorage === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', realStorage);
    }
    intervals.mockRestore();
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  /** Send one keydown at `target` and hand back the event for inspection. */
  function keydown(target, key, init) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  function makeHost() {
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    return host;
  }

  function track(host) {
    const seen = [];
    for (const type of ['game-state', 'game-result']) {
      host.addEventListener(type, (event) => seen.push({ type, detail: event.detail }));
    }
    return seen;
  }

  const statesOf = (seen) => seen.filter((event) => event.type === 'game-state').map((event) => event.detail.state);
  const pointOf = (host, name) => host.querySelector(`[data-point="${name}"]`).textContent;
  const statOf = (host, name) => host.querySelector(`[data-stat="${name}"]`).textContent;
  const engineIds = (host) =>
    [...host.querySelectorAll('[data-engine]')].map((engine) => Number(engine.getAttribute('data-engine')));
  const ticketIds = (host) =>
    [...host.querySelectorAll('[data-ticket]')].map((card) => Number(card.dataset.ticket));
  const socketIds = (host) =>
    [...host.querySelectorAll('[data-blocked]')].map((socket) => socket.getAttribute('data-id'));

  // Three hosts, all connected and focusable before any mount is built.
  const host1 = makeHost();
  const host2 = makeHost();
  const host3 = makeHost();
  const seen1 = track(host1);
  const seen2 = track(host2);
  const seen3 = track(host3);
  const mounts = [];

  try {
    // ── Keyboard flow on a fresh, focused dusk mount ────────────────────
    host1.focus();
    expect(document.activeElement).toBe(host1);
    const game1 = create({ container: host1, params: { mode: 'dusk', sound: false }, element: host1 });
    mounts.push(game1);
    expect(statesOf(seen1)).toEqual(['idle']);
    expect(queue.size).toBe(0);

    // Enter starts the idle shift; Space dispatches the head ticket.
    keydown(host1, 'Enter');
    expect(statesOf(seen1)).toEqual(['idle', 'running']);
    expect(queue.size).toBe(1);
    keydown(host1, ' ');
    expect(statesOf(seen1)).toEqual(['idle', 'running']);

    // The manual pause is its own flag: P pauses during the run, a host
    // suspension stacks on top, and resuming the host never lifts the
    // manual pause. Space in the paused yard is ignored outright — no
    // frame arms and the pending request survives untouched.
    keydown(host1, 'p');
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'paused']);
    expect(queue.size).toBe(0);
    game1.pause();
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'paused']);
    game1.resume();
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'paused']);
    keydown(host1, ' ');
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'paused']);
    expect(queue.size).toBe(0);
    keydown(host1, 'p');
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'paused', 'running']);
    expect(queue.size).toBe(1);

    // A baseline frame, then sixteen quarter-second frames: two whole
    // ticks pass, the pending ticket launched at tick 1 — proof the
    // paused Space never touched it — and rides on to A by tick 2.
    expect(deliver(0)).toBe(true);
    let clock = 0;
    for (let n = 0; n < 16; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(statOf(host1, 'tick')).toBe('2/27');
    expect(socketIds(host1)).toEqual([null, '1', null, null]);
    expect(engineIds(host1)).toEqual([1]);

    // 1 flips point A open; a held repeat of 1 is ignored, so A stays OUT.
    keydown(host1, '1');
    expect(pointOf(host1, 'A')).toBe('OUT');
    keydown(host1, '1', { repeat: true });
    expect(pointOf(host1, 'A')).toBe('OUT');

    // A modified key and an already-handled event are ignored too.
    keydown(host1, '1', { ctrlKey: true });
    expect(pointOf(host1, 'A')).toBe('OUT');
    const handled = new KeyboardEvent('keydown', { key: '2', bubbles: true, cancelable: true });
    handled.preventDefault();
    host1.dispatchEvent(handled);
    expect(pointOf(host1, 'B')).toBe('LOOP');

    // Eight more frames close the tick: ticket 1 leaves through A on
    // time and banks 110.
    for (let n = 0; n < 8; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(statOf(host1, 'tick')).toBe('3/27');
    expect(statOf(host1, 'score')).toBe('110');
    expect(statOf(host1, 'streak')).toBe('1');
    expect(engineIds(host1)).toEqual([]);

    // ── Tap flow on a second fresh mount must match board and HUD ──────
    // The first mount is suspended only to hand the frame queue over.
    game1.pause();
    const game2 = create({ container: host2, params: { mode: 'dusk', sound: false }, element: host2 });
    mounts.push(game2);
    expect(statesOf(seen2)).toEqual(['idle']);
    const startButton2 = [...host2.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Start',
    );
    expect(startButton2).toBeDefined();
    startButton2.click();
    expect(statesOf(seen2)).toEqual(['idle', 'running']);
    host2.querySelector('[data-action="dispatch"]').click();
    expect(statesOf(seen2)).toEqual(['idle', 'running']);
    expect(deliver(0)).toBe(true);
    clock = 0;
    for (let n = 0; n < 16; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(statOf(host2, 'tick')).toBe('2/27');
    expect(socketIds(host2)).toEqual([null, '1', null, null]);

    // A pointerdown alone must never flip a point: only the click acts.
    host2.querySelector('[data-action="A"]').dispatchEvent(
      new Event('pointerdown', { bubbles: true }),
    );
    expect(pointOf(host2, 'A')).toBe('LOOP');

    host2.querySelector('[data-action="A"]').click();
    expect(pointOf(host2, 'A')).toBe('OUT');
    for (let n = 0; n < 8; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(statOf(host2, 'tick')).toBe('3/27');
    expect(statOf(host2, 'score')).toBe('110');
    expect(statOf(host2, 'streak')).toBe('1');
    expect(engineIds(host2)).toEqual([]);

    // Equivalent board and HUD across the two mounts, stat for stat.
    for (const name of ['tick', 'score', 'streak']) {
      expect(statOf(host2, name)).toBe(statOf(host1, name));
    }
    expect(socketIds(host2)).toEqual(socketIds(host1));
    expect(pointOf(host2, 'A')).toBe(pointOf(host1, 'A'));
    expect(pointOf(host2, 'B')).toBe(pointOf(host1, 'B'));
    expect(pointOf(host2, 'C')).toBe(pointOf(host1, 'C'));
    expect(engineIds(host2)).toEqual(engineIds(host1));
    expect(ticketIds(host2)).toEqual(ticketIds(host1));

    // ── Keys stay inside their own host ─────────────────────────────────
    // Focus sits on host2 and 1 flips its point while the shift runs;
    // the suspended first mount neither sees the key nor moves.
    host2.focus();
    expect(document.activeElement).toBe(host2);
    keydown(host2, '1');
    expect(pointOf(host2, 'A')).toBe('LOOP');
    expect(pointOf(host1, 'A')).toBe('OUT');
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'paused', 'running', 'paused']);
    // A keydown outside every host is a stranger: nothing anywhere acts.
    const stranger = keydown(document.body, 'Enter');
    expect(stranger.defaultPrevented).toBe(false);
    expect(statesOf(seen2)).toEqual(['idle', 'running']);
    expect(statOf(host2, 'tick')).toBe('3/27');
    expect(statOf(host1, 'tick')).toBe('3/27');

    // ── Native Space on a focused button keeps its own activation ──────
    // A third fresh mount starts clean so the gate can watch the gate
    // block stay empty: the Space below must never arm a dispatch.
    game2.pause();
    const game3 = create({ container: host3, params: { mode: 'dusk', sound: false }, element: host3 });
    mounts.push(game3);
    host3.focus();
    keydown(host3, 'Enter');
    expect(statesOf(seen3)).toEqual(['idle', 'running']);
    const flipA = host3.querySelector('[data-action="A"]');
    flipA.focus();
    expect(document.activeElement).toBe(flipA);
    const spaceEvent = keydown(flipA, ' ');
    // The button keeps its native Space: the key is not consumed, and the
    // browser click it fires is the only thing that acts.
    expect(spaceEvent.defaultPrevented).toBe(false);
    expect(pointOf(host3, 'A')).toBe('LOOP');
    flipA.click();
    expect(pointOf(host3, 'A')).toBe('OUT');
    // One whole tick passes with no dispatch ever armed: the gate stays
    // empty, so the stray Space armed nothing.
    expect(deliver(0)).toBe(true);
    clock = 0;
    for (let n = 0; n < 8; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(statOf(host3, 'tick')).toBe('1/27');
    expect(socketIds(host3)).toEqual([null, null, null, null]);
    expect(engineIds(host3)).toEqual([]);

    // ── Mode changes: dawn clears, the same mode preserves ─────────────
    // A changed shift clears to a fresh idle board at the new limit,
    // while re-sending the mode already in play keeps the yard.
    game1.setParams({ mode: 'dawn' });
    expect(statesOf(seen1).at(-1)).toBe('idle');
    expect(statOf(host1, 'tick')).toBe('0/41');
    expect(statOf(host1, 'score')).toBe('0');
    const settled2 = statesOf(seen2).length;
    game2.setParams({ mode: 'dusk' });
    expect(statesOf(seen2)).toHaveLength(settled2);
    expect(statOf(host2, 'tick')).toBe('3/27');
    expect(statOf(host2, 'score')).toBe('110');

    // Disposal takes every listener and observer with it.
    for (const game of mounts) {
      game.dispose();
    }
    expect(observers.every((observer) => observer.disconnected)).toBe(true);
    expect(intervals).not.toHaveBeenCalled();
  } finally {
    for (const host of [host1, host2, host3]) {
      host.remove();
    }
    restore();
    reducedMotion = false;
  }
});

// The SWITCHYARD-10 gate spies on the shared sound module's mountSound.
// The spy keeps calling the real helper for every mount it is not handed
// a recorder for, so the real helper owns adding and removing its
// capture-phase unlock listeners; the gate only swaps one mount's handle
// for a disposable recorder and restores the spy afterwards.
vi.mock('../src/audio/sound.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mountSound: vi.fn(actual.mountSound) };
});
const mountSoundSpy = vi.mocked(mountSound);

it('plays each committed siding once and mutes without resetting', () => {
  reducedMotion = true;
  // The gates above mounted through the same spy, so its history starts
  // from this mount alone.
  mountSoundSpy.mockClear();

  // Every observer instance is recorded so the gate can prove a resize
  // never rebuilds the panel.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
    }
  };

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  function restore() {
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  /** Send one keydown at `target`. */
  function keydown(target, key) {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }

  const host = document.createElement('div');
  host.tabIndex = 0;
  setSize(host, 900, 600);
  document.body.append(host);
  const seen = [];
  host.addEventListener('game-state', (event) => seen.push(event.detail.state));

  // The disposable recorder: one handle for the one mount this gate builds.
  const handle = {
    setEnabled: vi.fn(),
    unlock: vi.fn(),
    play: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  mountSoundSpy.mockImplementationOnce(() => handle);

  const plays = () => handle.play.mock.calls.map(([event]) => event);
  const callCounts = () =>
    [handle.setEnabled, handle.unlock, handle.play, handle.stop, handle.dispose].map(
      (spy) => spy.mock.calls.length,
    );
  const stat = (name) => host.querySelector(`[data-stat="${name}"]`).textContent;
  const point = (name) => host.querySelector(`[data-point="${name}"]`).textContent;
  // The four sockets keep their place in the document, so this reads the
  // board positionally: [Gate, A, B, C] with null for an empty block.
  const board = () =>
    [...host.querySelectorAll('[data-blocked]')].map((socket) => {
      const id = socket.getAttribute('data-id');
      return id === null ? null : Number(id);
    });
  const soundButton = () => host.querySelector('[data-action="sound"]');
  const soundLamp = () => host.querySelector('[data-lamp="sound"]').dataset.lit;
  const tap = (action) => host.querySelector(`[data-action="${action}"]`).click();
  const dispatch = () => tap('dispatch');
  const flip = (name) => tap(name);

  // One tick is 2000ms of dusk: eight quarter-second frames close it.
  let clock = 0;
  function tick() {
    for (let n = 0; n < 8; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
  }

  try {
    host.focus();
    expect(document.activeElement).toBe(host);

    // ---- The mount asks for one handle: the host element, this game and
    // the sound param it was created with.
    const game = create({ container: host, params: { mode: 'dusk', sound: false }, element: host });
    expect(mountSoundSpy).toHaveBeenCalledTimes(1);
    expect(mountSoundSpy).toHaveBeenNthCalledWith(1, host, 'switchyard', false);
    expect(observers).toHaveLength(1);
    expect(observers[0].targets).toEqual([host]);
    expect(seen).toEqual(['idle']);
    expect(queue.size).toBe(0);

    // ---- Mounted muted: the tap and its lamp both read off.
    expect(soundButton().getAttribute('aria-pressed')).toBe('false');
    expect(soundLamp()).toBe('false');
    expect(handle.setEnabled).not.toHaveBeenCalled();
    expect(handle.unlock).not.toHaveBeenCalled();
    expect(plays()).toEqual([]);

    // ---- M enables in place: the enabled state lands on the handle and
    // the unlock runs in the same gesture, because the adapter's capture
    // listener already bailed while the switch was still off.
    keydown(host, 'm');
    expect(handle.setEnabled).toHaveBeenNthCalledWith(1, true);
    expect(handle.unlock).toHaveBeenCalledTimes(1);
    expect(soundButton().getAttribute('aria-pressed')).toBe('true');
    expect(soundLamp()).toBe('true');
    expect(plays()).toEqual([]);

    // ---- Start, then one baseline frame.
    tap('start');
    expect(seen.at(-1)).toBe('running');
    expect(deliver(0)).toBe(true);

    // Clicks must obey the same pause gates as keys, including audio.
    for (const manual of [true, false]) {
      if (manual) tap('pause');
      else game.pause();
      tap('A');
      tap('dispatch');
      expect(plays()).toEqual([]);
      expect(point('A')).toBe('LOOP');
      expect(host.querySelector('[data-action="dispatch"]').getAttribute('aria-pressed')).toBe('false');
      if (manual) tap('pause');
      else game.resume();
      expect(deliver(0)).toBe(true);
    }

    // ---- Tick 0: the request arms and nothing sounds yet.
    dispatch();
    expect(plays()).toEqual([]);

    // ---- Tick 1 admits ticket 1 into the gate: the admission alone is
    // the click, read off the launched count and never off points.
    tick();
    expect(stat('tick')).toBe('1/27');
    expect(board()).toEqual([1, null, null, null]);
    expect(plays()).toEqual(['click']);

    // ---- Tick 2 walks it to A with no exit and no admission.
    tick();
    expect(stat('tick')).toBe('2/27');
    expect(board()).toEqual([null, 1, null, null]);
    expect(point('A')).toBe('LOOP');
    expect(plays()).toEqual(['click']);

    // ---- An accepted point flip clicks on its own.
    flip('A');
    expect(point('A')).toBe('OUT');
    expect(plays()).toEqual(['click', 'click']);

    // ---- Tick 3 settles ticket 1 through A on time: the siding bell,
    // 110 points, and no admission click behind it.
    tick();
    expect(stat('tick')).toBe('3/27');
    expect(stat('score')).toBe('110');
    expect(stat('streak')).toBe('1');
    expect(board()).toEqual([null, null, null, null]);
    expect(plays()).toEqual(['click', 'click', 'A']);

    // ---- The point goes back to LOOP, and a request for a ticket that
    // has not released is blocked: it lights nothing and clicks nothing.
    flip('A');
    expect(point('A')).toBe('LOOP');
    expect(plays()).toEqual(['click', 'click', 'A', 'click']);
    dispatch();
    expect(plays()).toEqual(['click', 'click', 'A', 'click']);

    // ---- Tick 4 runs on empty: the blocked request admitted nothing.
    tick();
    expect(stat('tick')).toBe('4/27');
    expect(board()).toEqual([null, null, null, null]);
    expect(plays()).toHaveLength(4);

    // ---- Ticket 2 releases at 5, so the request arms here and the
    // admission clicks at the next tick.
    dispatch();
    expect(plays()).toHaveLength(4);
    tick();
    expect(stat('tick')).toBe('5/27');
    expect(board()).toEqual([2, null, null, null]);
    expect(plays()).toEqual(['click', 'click', 'A', 'click', 'click']);

    // ---- Tick 6 walks ticket 2 to A and arms ticket 3, which releases
    // at 7 and claims the emptied gate on the next tick.
    tick();
    expect(stat('tick')).toBe('6/27');
    expect(board()).toEqual([null, 2, null, null]);
    dispatch();
    expect(plays()).toHaveLength(5);
    tick();
    expect(stat('tick')).toBe('7/27');
    expect(board()).toEqual([3, null, 2, null]);
    expect(plays()).toHaveLength(6);

    // ---- Tick 8 stacks ticket 3 at A behind ticket 2 at C. C opens and
    // ticket 4, released at 9, requests the empty gate.
    tick();
    expect(stat('tick')).toBe('8/27');
    expect(board()).toEqual([null, 3, null, 2]);
    flip('C');
    expect(point('C')).toBe('OUT');
    expect(plays()).toHaveLength(7);
    dispatch();
    expect(plays()).toHaveLength(7);

    // ---- Tick 9: ticket 2 leaves through C on time for 120, ticket 3
    // rolls on to B, and ticket 4 claims the gate.
    tick();
    expect(stat('tick')).toBe('9/27');
    expect(stat('score')).toBe('230');
    expect(stat('streak')).toBe('2');
    expect(board()).toEqual([4, null, 3, null]);
    expect(plays().slice(-2)).toEqual(['C', 'click']);

    // ---- B opens for ticket 3 and C goes back to LOOP now that ticket 2
    // is gone, so the yard is clear of open points again.
    flip('B');
    flip('C');
    expect(point('B')).toBe('OUT');
    expect(point('C')).toBe('LOOP');
    expect(plays()).toHaveLength(11);

    // ---- Tick 10: ticket 3 leaves through B on time for 130 and ticket 4
    // takes A. The gate stays empty because ticket 5 only released at 11,
    // so the bell stands alone. B closes again before ticket 4 reaches it.
    tick();
    expect(stat('tick')).toBe('10/27');
    expect(stat('score')).toBe('360');
    expect(stat('streak')).toBe('3');
    expect(board()).toEqual([null, 4, null, null]);
    expect(plays().at(-1)).toBe('B');
    flip('B');
    expect(point('B')).toBe('LOOP');
    dispatch();
    expect(plays()).toHaveLength(13);

    // ---- Tick 11 moves ticket 4 to B and admits ticket 5, released at 11.
    tick();
    expect(stat('tick')).toBe('11/27');
    expect(board()).toEqual([5, null, 4, null]);
    expect(plays()).toHaveLength(14);

    // ---- Tick 12 lands the pair the gate reads: ticket 5 at A, ticket 4
    // at C, the gate empty and B clear behind them.
    tick();
    expect(stat('tick')).toBe('12/27');
    expect(stat('score')).toBe('360');
    expect(board()).toEqual([null, 5, null, 4]);
    expect(point('A')).toBe('LOOP');
    expect(point('C')).toBe('LOOP');

    // ---- The point buttons reach mask 5 and the request names ticket 6,
    // which releases at 13.
    flip('A');
    flip('C');
    expect(point('A')).toBe('OUT');
    expect(point('C')).toBe('OUT');
    expect(point('B')).toBe('LOOP');
    dispatch();
    expect(plays()).toHaveLength(16);

    // ---- The window the gate reads opens here: every call before this
    // tick belongs to the replay above, not to the committed exits.
    handle.play.mockClear();
    tick();
    expect(stat('tick')).toBe('13/27');
    expect(stat('score')).toBe('650');
    expect(stat('streak')).toBe('5');
    expect(board()).toEqual([6, null, null, null]);
    // A then C in station order, then the admission, and no jam cue.
    expect(plays()).toEqual(['A', 'C', 'click']);

    // ---- A resize repaints and reflows nothing that sounds.
    const beforeResize = callCounts();
    game.resize();
    game.resize();
    expect(callCounts()).toEqual(beforeResize);
    expect(observers).toHaveLength(1);

    // ---- A host sound change reaches the handle without a reset and
    // without inventing a gesture: the unlock stays the one M earned.
    game.setParams({ sound: true });
    expect(handle.setEnabled).toHaveBeenNthCalledWith(2, true);
    expect(handle.unlock).toHaveBeenCalledTimes(1);
    expect(soundButton().getAttribute('aria-pressed')).toBe('true');
    expect(stat('tick')).toBe('13/27');
    expect(stat('score')).toBe('650');
    expect(seen.at(-1)).toBe('running');

    // ---- Muting through the host muts the same shift: same tick, same
    // score, still running.
    game.setParams({ sound: false });
    expect(handle.setEnabled).toHaveBeenNthCalledWith(3, false);
    expect(handle.unlock).toHaveBeenCalledTimes(1);
    expect(soundButton().getAttribute('aria-pressed')).toBe('false');
    expect(soundLamp()).toBe('false');
    expect(stat('tick')).toBe('13/27');
    expect(stat('score')).toBe('650');
    expect(seen.at(-1)).toBe('running');
    expect(plays()).toEqual(['A', 'C', 'click']);

    // ---- Pausing and resetting each stop the voices that are sounding.
    const stopsBefore = handle.stop.mock.calls.length;
    game.pause();
    expect(seen.at(-1)).toBe('paused');
    expect(handle.stop.mock.calls.length).toBe(stopsBefore + 1);

    game.resume();
    expect(seen.at(-1)).toBe('running');
    const stopsAfterResume = handle.stop.mock.calls.length;
    game.restart();
    expect(seen.at(-1)).toBe('idle');
    expect(stat('tick')).toBe('0/27');
    expect(handle.stop.mock.calls.length).toBe(stopsAfterResume + 1);

    // ---- Disposal is idempotent and takes the handle with it.
    game.dispose();
    game.dispose();
    expect(handle.dispose).toHaveBeenCalledTimes(1);
    expect(observers[0].disconnected).toBe(true);
    expect(host.childNodes).toHaveLength(0);
    expect(queue.size).toBe(0);
  } finally {
    host.remove();
    mountSoundSpy.mockRestore();
    restore();
    reducedMotion = false;
  }
});

// The SWITCHYARD-11 gate. The first mount is built against storage that
// throws on every access, so the record can neither be read nor written
// and the run still has to publish exactly one result. The second mount
// runs on a recording stand-in seeded with a record, and proves the
// record is only ever raised, never lowered, and never written under
// another shift's key. The third mount walks ticket 1 out of the wrong
// station and proves the polite live region announces the routing error
// the moment it happens, not only at the finish.
it('publishes one immutable result snapshot per run despite storage denial', () => {
  reducedMotion = true;

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  let lastCallback = null;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    lastCallback = callback;
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  // Every observer instance is recorded so the gate can count them.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };

  function restore() {
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
    globalThis.ResizeObserver = realResizeObserver;
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  function makeHost() {
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.append(host);
    return host;
  }

  function track(host) {
    const seen = [];
    for (const type of ['game-state', 'game-result']) {
      host.addEventListener(type, (event) =>
        seen.push({ type, detail: event.detail, bubbles: event.bubbles, composed: event.composed }),
      );
    }
    return seen;
  }

  const statesOf = (seen) => seen.filter((event) => event.type === 'game-state').map((event) => event.detail.state);
  const resultsOf = (seen) => seen.filter((event) => event.type === 'game-result');

  // The stand-in storage the second mount runs on: it answers reads, and
  // records every write key so cross-mode writes are visible.
  const records = new Map();
  const writtenKeys = [];
  const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const standIn = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => {
      writtenKeys.push(key);
      records.set(key, String(value));
    },
    removeItem: (key) => records.delete(key),
  };

  // Storage that throws on every access, for the denied mount.
  const denied = {
    getItem: () => {
      throw new Error('storage denied');
    },
    setItem: () => {
      throw new Error('storage denied');
    },
    removeItem: () => {
      throw new Error('storage denied');
    },
  };

  const hosts = [makeHost(), makeHost(), makeHost()];
  const [host1, host2, host3] = hosts;
  const seen1 = track(host1);
  const seen2 = track(host2);
  const seen3 = track(host3);

  try {
    // ---- Mount one: every storage access throws. ----------------------
    Object.defineProperty(window, 'localStorage', { configurable: true, value: denied });

    const game1 = create({ container: host1, params: { mode: 'dusk', sound: false }, element: host1 });
    expect(statesOf(seen1)).toEqual(['idle']);
    expect(queue.size).toBe(0);

    const startButton1 = [...host1.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Start',
    );
    expect(startButton1).toBeDefined();
    startButton1.click();
    expect(statesOf(seen1)).toEqual(['idle', 'running']);
    expect(queue.size).toBe(1);

    // One baseline frame, then 216 quarter-second frames: the shift runs
    // untouched to its last playable tick and times out.
    expect(deliver(0)).toBe(true);
    let clock = 0;
    for (let n = 0; n < 216; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'results']);
    expect(queue.size).toBe(0);
    expect(startButton1.textContent).toBe('Retry');

    const deniedResults = resultsOf(seen1);
    expect(deniedResults).toHaveLength(1);
    const deniedDetail = deniedResults[0].detail;
    expect(deniedDetail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'timeout', tick: 27, score: 0, delivered: 0, late: 0, wrong: 0, unfinished: 8 },
      best: null,
    });
    // Both notification flags travel with the result.
    expect(deniedResults[0].bubbles).toBe(true);
    expect(deniedResults[0].composed).toBe(true);
    // Listeners cannot mutate the published snapshot or its stats.
    expect(Object.isFrozen(deniedDetail)).toBe(true);
    expect(Object.isFrozen(deniedDetail.stats)).toBe(true);

    // A suspension, a resize and the frame the halt retired are all
    // inert over a finished run.
    const stale = lastCallback;
    game1.pause();
    game1.resume();
    game1.resize();
    stale(60000);
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'results']);
    expect(resultsOf(seen1)).toHaveLength(1);
    expect(queue.size).toBe(0);

    // The results band is on screen for the finished run, and it reads
    // the eight tickets nobody delivered.
    expect(host1.querySelector('[data-results]').hidden).toBe(false);
    expect(host1.querySelector('[data-result="unfinished"]').textContent).toBe('8');

    // Only a retry starts a fresh run from the results band, and the
    // snapshot the first run published is untouched by it.
    startButton1.click();
    expect(statesOf(seen1)).toEqual(['idle', 'running', 'results', 'running']);
    expect(queue.size).toBe(1);
    expect(deniedDetail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'timeout', tick: 27, score: 0, delivered: 0, late: 0, wrong: 0, unfinished: 8 },
      best: null,
    });
    expect(deniedResults).toHaveLength(1);
    expect(host1.querySelector('[data-action="start"]').textContent).toBe('Start');
    expect(host1.querySelector('[data-results]').hidden).toBe(true);
    game1.dispose();

    // ---- Mount two: a working record store seeded with a record. ------
    Object.defineProperty(window, 'localStorage', { configurable: true, value: standIn });
    records.set('arcade:switchyard:best:dusk', '900');
    expect(window.localStorage.getItem('arcade:switchyard:best:dusk')).toBe('900');

    let game2 = create({ container: host2, params: { mode: 'dusk', sound: false }, element: host2 });
    expect(statesOf(seen2)).toEqual(['idle']);

    let startButton2 = [...host2.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Start',
    );
    startButton2.click();
    expect(statesOf(seen2)).toEqual(['idle', 'running']);

    // The same untouched shift: it times out and reports the stored
    // record without writing anything.
    expect(deliver(0)).toBe(true);
    clock = 0;
    for (let n = 0; n < 216; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    const first2 = resultsOf(seen2);
    expect(first2).toHaveLength(1);
    expect(first2[0].detail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'timeout', tick: 27, score: 0, delivered: 0, late: 0, wrong: 0, unfinished: 8 },
      best: 900,
    });
    expect(writtenKeys).toEqual([]);
    expect(records.get('arcade:switchyard:best:dusk')).toBe('900');

    // The results band reads the record the run reported.
    expect(host2.querySelector('[data-result="best"]').textContent).toBe('900');

    // One perfect dusk shift: eight on-time deliveries close the shift at
    // tick 19 for 1130. [tick, actions] are issued during that tick's
    // planning interval. B closes behind ticket 6 at 16 so ticket 7 can
    // lap through to C, and A opens on ticket 8's arrival at 18, so the
    // last pair settles together on tick 19.
    const script = [
      [0, ['dispatch']],
      [2, ['A']],
      [3, ['A']],
      [4, ['dispatch']],
      [6, ['dispatch']],
      [8, ['C', 'dispatch']],
      [9, ['B']],
      [10, ['B', 'dispatch']],
      [12, ['A', 'dispatch']],
      [13, ['A']],
      [14, ['B', 'dispatch']],
      [16, ['B', 'dispatch']],
      [18, ['A']],
    ];
    function runPerfect() {
      startButton2.click();
      expect(statesOf(seen2).at(-1)).toBe('running');
      expect(deliver(0)).toBe(true);
      clock = 0;
      // Quarter-second frames banked so far: one tick is eight of them.
      let banked = 0;
      for (const [tick, actions] of script) {
        for (let n = banked; n < tick * 8; n += 1) {
          clock += 250;
          expect(deliver(clock)).toBe(true);
        }
        banked = tick * 8;
        for (const action of actions) {
          host2.querySelector(`[data-action="${action}"]`).click();
        }
      }
      for (let n = banked; n < 19 * 8; n += 1) {
        clock += 250;
        expect(deliver(clock)).toBe(true);
      }
    }

    // ---- The retry clears the shift and raises the record. -----------
    runPerfect();
    expect(statesOf(seen2).at(-1)).toBe('results');
    expect(host2.querySelector('[data-stat="tick"]').textContent).toBe('19/27');
    expect(host2.querySelector('[data-stat="score"]').textContent).toBe('1130');
    const second2 = resultsOf(seen2);
    expect(second2).toHaveLength(2);
    expect(second2[1].detail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'clear', tick: 19, score: 1130, delivered: 8, late: 0, wrong: 0, unfinished: 0 },
      best: 1130,
    });
    expect(writtenKeys).toEqual(['arcade:switchyard:best:dusk']);
    expect(records.get('arcade:switchyard:best:dusk')).toBe('1130');

    // The first snapshot still reads exactly as it was published: the
    // retry published its own and never touched the earlier one.
    expect(first2[0].detail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'timeout', tick: 27, score: 0, delivered: 0, late: 0, wrong: 0, unfinished: 8 },
      best: 900,
    });
    expect(second2[1].detail).not.toBe(first2[0].detail);

    // ---- A higher record is never lowered. ---------------------------
    records.set('arcade:switchyard:best:dusk', '2000');
    runPerfect();
    const third2 = resultsOf(seen2);
    expect(third2).toHaveLength(3);
    expect(third2[2].detail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'clear', tick: 19, score: 1130, delivered: 8, late: 0, wrong: 0, unfinished: 0 },
      best: 2000,
    });
    expect(writtenKeys).toHaveLength(1);
    expect(records.get('arcade:switchyard:best:dusk')).toBe('2000');

    // ---- A record that is not a whole score counts as no record. -----
    // A fresh mount has no remembered 2000 to mask the invalid value.
    game2.dispose();
    records.set('arcade:switchyard:best:dusk', '12.5');
    game2 = create({ container: host2, params: { mode: 'dusk', sound: false }, element: host2 });
    startButton2 = host2.querySelector('[data-action="start"]');
    runPerfect();
    const fourth2 = resultsOf(seen2);
    expect(fourth2).toHaveLength(4);
    expect(fourth2[3].detail).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'clear', tick: 19, score: 1130, delivered: 8, late: 0, wrong: 0, unfinished: 0 },
      best: 1130,
    });
    expect(records.get('arcade:switchyard:best:dusk')).toBe('1130');

    // Every write this gate saw belongs to the shift that earned it.
    expect(writtenKeys).toEqual([
      'arcade:switchyard:best:dusk',
      'arcade:switchyard:best:dusk',
    ]);
    expect([...records.keys()]).toEqual(['arcade:switchyard:best:dusk']);
    game2.dispose();
    game2.dispose();
    expect(observers.every((observer) => observer.disconnected)).toBe(true);
    expect(queue.size).toBe(0);

    // ---- Mount three: a routing error is announced on the polite live
    // region the moment it happens, not only when a run finishes.
    // Ticket 1 wants A, so leaving it through B is wrong.
    Object.defineProperty(window, 'localStorage', { configurable: true, value: standIn });
    const game3 = create({ container: host3, params: { mode: 'dusk', sound: false }, element: host3 });
    expect(statesOf(seen3)).toEqual(['idle']);
    const startButton3 = [...host3.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Start',
    );
    startButton3.click();
    expect(statesOf(seen3)).toEqual(['idle', 'running']);
    expect(deliver(0)).toBe(true);
    clock = 0;
    host3.querySelector('[data-action="dispatch"]').click();
    // Twenty-four frames: three ticks pass and ticket 1 stands at B.
    for (let n = 0; n < 24; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(host3.querySelector('[data-block="2"]').getAttribute('data-id')).toBe('1');
    expect(host3.querySelector('[aria-live="polite"]').textContent).toBe('');
    // B opens, and eight more frames settle ticket 1 through B: wrong.
    host3.querySelector('[data-action="B"]').click();
    for (let n = 0; n < 8; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(host3.querySelector('[aria-live="polite"]').textContent).toBe(
      'Ticket 1 left at the wrong station.',
    );
    expect(statesOf(seen3)).toEqual(['idle', 'running']);
    expect(resultsOf(seen3)).toHaveLength(0);
    game3.dispose();
    expect(queue.size).toBe(0);
  } finally {
    for (const host of hosts) {
      host.remove();
    }
    if (realStorage === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', realStorage);
    }
    restore();
    reducedMotion = false;
  }
});

// The SWITCHYARD-12 gate. The real <arcade-game> host loads the cartridge
// through its lazy roster entry, the mount reads an invalid shift and a
// stringified sound straight off the attributes, and removal from the page
// releases every listener, observer, frame and root the mount owned.
it('loads switchyard lazily and releases every resource on removal', async () => {
  reducedMotion = false;

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  let lastCallback = null;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    lastCallback = callback;
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  // Both observers in play are stubbed and every instance is recorded so
  // the gate can count them: the host's intersection observer and the
  // mount's resize observer.
  const resizeObservers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      resizeObservers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };
  const intersectionObservers = [];
  const realIntersectionObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      intersectionObservers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };

  // happy-dom ships no storage, so the gate installs its own stand-in and
  // states the record keys it starts from: empty.
  const records = new Map();
  const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: (key) => records.delete(key),
    },
  });
  window.localStorage.removeItem('arcade:switchyard:best:dusk');
  window.localStorage.removeItem('arcade:switchyard:best:midnight');
  expect(window.localStorage.getItem('arcade:switchyard:best:dusk')).toBe(null);
  expect(window.localStorage.getItem('arcade:switchyard:best:midnight')).toBe(null);

  // Every add and remove on the document and the host element is counted,
  // so the teardown can be held against the baseline taken before the
  // element ever connects.
  let live = 0;
  const watched = [];
  function watch(target) {
    const realAdd = target.addEventListener;
    const realRemove = target.removeEventListener;
    watched.push({ target, realAdd, realRemove });
    target.addEventListener = (...args) => {
      live += 1;
      return realAdd.apply(target, args);
    };
    target.removeEventListener = (...args) => {
      live -= 1;
      return realRemove.apply(target, args);
    };
  }

  function restore() {
    for (const { target, realAdd, realRemove } of watched) {
      target.addEventListener = realAdd;
      target.removeEventListener = realRemove;
    }
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.IntersectionObserver = realIntersectionObserver;
    if (realStorage === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', realStorage);
    }
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  // Flush a turn after the host announces readiness.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const statesOf = (seen) =>
    seen.filter((event) => event.type === 'game-state').map((event) => event.detail.state);
  const statOf = (node, name) => node.querySelector(`[data-stat="${name}"]`).textContent;

  // The real host element, configured before it ever touches the page: an
  // invalid shift and a stringified sound are both attribute values the
  // host coerces through the schema before the mount is built.
  const el = document.createElement('arcade-game');
  setSize(el, 900, 600);
  el.setAttribute('name', 'switchyard');
  el.setAttribute('mode', 'invalid');
  el.setAttribute('sound', 'false');
  expect(el.game).toBe(null);

  // The subscriptions and the listener baseline both land before the
  // element connects.
  const seen = [];
  for (const type of ['game-ready', 'game-state', 'game-result']) {
    el.addEventListener(type, (event) => seen.push({ type, detail: event.detail }));
  }
  const ready = new Promise((resolve) => {
    el.addEventListener('game-ready', () => resolve());
  });
  watch(document);
  watch(el);
  const baseline = live;
  let fresh = null;

  try {
    document.body.append(el);
    await ready;
    await settle();

    // Exactly one ready announcement carrying the cartridge identity, and
    // the mount reads the fallback shift and the muted sound off its
    // attributes: 0/27 on the clock strip, Sound off.
    const readyEvents = seen.filter((event) => event.type === 'game-ready');
    expect(readyEvents).toHaveLength(1);
    expect(readyEvents[0].detail.name).toBe('switchyard');
    expect(statesOf(seen)).toEqual(['idle']);
    expect(statOf(el, 'tick')).toBe('0/27');
    expect(el.querySelector('[data-lamp="sound"]').dataset.lit).toBe('false');
    expect(el.querySelector('[data-action="sound"]').getAttribute('aria-pressed')).toBe('false');
    expect(queue.size).toBe(0);
    expect(el.game).not.toBeNull();

    // The counted listeners grew by exactly the four edges the host and
    // the mount own outside the root: the host's visibilitychange on the
    // document, the mount's keydown on the host element, and the sound
    // adapter's two capture listeners on the host element. The root's own
    // delegated click joined with the root it lives on.
    const root = el.querySelector('.switchyard-mount');
    expect(root).not.toBeNull();
    expect(live - baseline).toBe(4);

    // Both observers watch the host element itself.
    expect(resizeObservers).toHaveLength(1);
    expect(resizeObservers[0].targets).toEqual([el]);
    expect(intersectionObservers).toHaveLength(1);
    expect(intersectionObservers[0].targets).toEqual([el]);

    // Setting the shift attribute delivers through the host's mutation
    // observer: the mount resets to a fresh idle board at midnight's
    // 32-tick limit, and idle over idle emits no state of its own.
    el.setAttribute('mode', 'midnight');
    // Mutation delivery can take more than one turn under full-suite load.
    await vi.waitFor(() => expect(statOf(el, 'tick')).toBe('0/32'));
    expect(statesOf(seen)).toEqual(['idle']);

    // Start, dispatch the head ticket, then one baseline frame plus five
    // quarter-second frames plus a 200ms frame: midnight's 1450ms tick
    // closes exactly once and the pending ticket claims the gate.
    el.querySelector('[data-action="start"]').click();
    expect(statesOf(seen)).toEqual(['idle', 'running']);
    expect(queue.size).toBe(1);
    el.querySelector('[data-action="dispatch"]').click();
    expect(statesOf(seen)).toEqual(['idle', 'running']);
    expect(deliver(0)).toBe(true);
    for (const stamp of [250, 500, 750, 1000, 1250]) {
      expect(deliver(stamp)).toBe(true);
    }
    expect(statOf(el, 'tick')).toBe('0/32');
    expect(deliver(1450)).toBe(true);
    expect(statOf(el, 'tick')).toBe('1/32');
    expect(el.querySelector('[data-block="0"]').getAttribute('data-id')).toBe('1');
    expect(
      [...el.querySelectorAll('[data-engine]')].map((engine) => Number(engine.getAttribute('data-engine'))),
    ).toEqual([1]);

    // The live instance and its armed frame are saved for the teardown.
    const instance = el.game;
    const staleFrame = lastCallback;
    expect(queue.size).toBe(1);

    // Removal from the page tears the mount down, the saved instance is
    // disposed twice more, and the stale frame lands on a dead mount:
    // nothing owned survives and nothing announces itself afterwards.
    el.remove();
    expect(el.game).toBe(null);
    expect(el.isConnected).toBe(false);
    instance.dispose();
    instance.dispose();
    staleFrame(999999);
    expect(el.childNodes).toHaveLength(0);
    expect(document.body.contains(el)).toBe(false);
    expect(live - baseline).toBe(0);
    expect(resizeObservers.every((observer) => observer.disconnected)).toBe(true);
    expect(intersectionObservers.every((observer) => observer.disconnected)).toBe(true);
    expect(queue.size).toBe(0);
    expect(statesOf(seen)).toEqual(['idle', 'running']);
    expect(seen.filter((event) => event.type === 'game-result')).toHaveLength(0);
    expect(records.size).toBe(0);

    // A remount comes up fresh and idle at the default shift.
    fresh = document.createElement('arcade-game');
    setSize(fresh, 900, 600);
    fresh.setAttribute('name', 'switchyard');
    const freshSeen = [];
    for (const type of ['game-ready', 'game-state', 'game-result']) {
      fresh.addEventListener(type, (event) => freshSeen.push({ type, detail: event.detail }));
    }
    const freshReady = new Promise((resolve) => {
      fresh.addEventListener('game-ready', () => resolve());
    });
    document.body.append(fresh);
    await freshReady;
    await settle();
    expect(statesOf(freshSeen)).toEqual(['idle']);
    expect(statOf(fresh, 'tick')).toBe('0/27');
    expect(fresh.querySelector('[data-lamp="sound"]').dataset.lit).toBe('false');
    expect(queue.size).toBe(0);
    expect(fresh.game).not.toBeNull();
    fresh.remove();

    // One roster entry behind a lazy thunk, a shim that re-exports exactly
    // the contract, and picker metadata that mirrors it title for title.
    expect(GAME_NAMES.filter((name) => name === 'switchyard')).toHaveLength(1);
    expect(typeof GAMES.switchyard).toBe('function');
    const loaded = await GAMES.switchyard();
    expect(Object.keys(loaded).sort()).toEqual(['create', 'meta']);
    expect(loaded.meta.name).toBe('switchyard');
    expect(loaded.meta.title).toBe('Switchyard');
    expect(loaded.meta.blurb).toBe(
      'Flip the points, dispatch tiny night trains and keep one block clear until dawn.',
    );
    expect(loaded.meta.tags).toContain('strategy');
    expect(Object.keys(loaded.meta.params)).toEqual(['mode', 'sound']);
    expect(GAME_INFO.switchyard.title).toBe(loaded.meta.title);
    expect(GAME_INFO.switchyard.blurb).toBe(loaded.meta.blurb);
    expect(GAME_INFO.switchyard.tag).toBe('strategy');
  } finally {
    el.remove();
    if (fresh !== null) {
      fresh.remove();
    }
    restore();
    reducedMotion = false;
  }
});
it('shows a blocked request until admission or cancellation', () => {
  const panel = createPanel(document.createElement('div'));
  const button = panel.root.querySelector('[data-action="dispatch"]');
  let yard = command(initial('dusk'), 'dispatch');
  for (let i = 0; i < 4; i++) yard = step(yard);
  yard = step(command(yard, 'dispatch'));
  for (const state of [yard, command(yard, 'dispatch'), step(yard)]) {
    panel.render(state, 'running', 2000, false);
    expect(button.getAttribute('aria-pressed')).toBe(String(state.pending));
  }
  panel.dispose();
});

it('punches delivered tickets and only advises LOOP for approaching traffic', () => {
  const panel = createPanel(document.createElement('div'));
  const hint = panel.root.querySelector('[data-hint]');
  const render = (s, phase = 'running') => panel.render(s, phase, 2000, false);
  const end = { ...initial('dusk'), tick: 18, blocks: [null, 8, null, 7],
    outMask: 5, delivered: 6, launched: 8 };
  render(end);
  expect(hint.textContent).toContain('C→exit');
  expect(panel.root.querySelectorAll('.sw-engine-window')).toHaveLength(4);
  render(step(end), 'results');
  expect(hint.textContent).toBe('');
  expect(panel.root.querySelector('[data-punched]').textContent).toContain('8');
  render({ ...end, outMask: 1, blocks: [null, 7, null, null] });
  expect(hint.textContent).toBe('Leave A on LOOP for C');
  panel.dispose();
});

// Drive the mounted UI through its controls and one queued frame at a time.
function withShift(storage, check) {
  const host = document.createElement('div');
  document.body.append(host);
  const results = [];
  host.addEventListener('game-result', event => results.push(event.detail));
  const frames = new Map();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', callback => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', key => frames.delete(key));
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  let game;
  try {
    game = create({ container: host, element: host });
    const click = action => host.querySelector('[data-action="' + action + '"]').click();
    function run({ wrong = false, late = false, idle = false } = {}) {
      const count = results.length;
      click('start');
      // Send ticket 1 to B instead of A, or hold ticket 8 until tick 20.
      const flips = { ...(wrong ? { 3: 'B', 4: 'B' } : { 2: 'A', 3: 'A' }),
        6: 'C', 8: 'B', 10: 'B', 12: 'A', 13: 'A', 14: 'B', 16: 'B', 18: 'A' };
      for (let n = 0; n <= 216 && results.length === count; n++) {
        const [key, callback] = frames.entries().next().value;
        frames.delete(key);
        callback(n * 250);
        if (idle || n % 8 !== 0 || results.length !== count) continue;
        const tick = n / 8;
        if ([0, 4, 6, 8, 10, 12, 14, late ? 20 : 16].includes(tick)) click('dispatch');
        if (flips[tick]) click(flips[tick]);
      }
      expect(results).toHaveLength(count + 1);
      return results[count];
    }
    check({ host, game, run });
  } finally {
    game?.dispose();
    host.remove();
    if (original) Object.defineProperty(window, 'localStorage', original);
    else delete window.localStorage;
    vi.unstubAllGlobals();
  }
}

it('keeps a failed record write across retries and shift changes without leaking it', () => {
  const key = 'arcade:switchyard:best:dusk';
  const records = new Map([[key, '900']]);
  const setItem = vi.fn((k, v) => records.set(k, v)).mockImplementationOnce(() => {
    throw new Error('write denied');
  });
  withShift({ getItem: k => records.get(k) ?? null, setItem }, ({ game, run, host }) => {
    expect(run().best).toBe(1130);
    expect(setItem).toHaveBeenCalledWith(key, '1130');
    expect(records.get(key)).toBe('900');
    expect(run({ idle: true }).best).toBe(1130);
    expect(host.querySelector('[data-result="best"]').textContent).toBe('1130');
    game.setParams({ mode: 'midnight' });
    expect(run({ idle: true }).best).toBeNull();
    game.setParams({ mode: 'dusk' });
    expect(run({ wrong: true })).toMatchObject({ best: 1130, stats: { score: 970 } });
    expect(setItem.mock.calls).toEqual([[key, '1130'], [key, '1130']]);
    expect(records.get(key)).toBe('1130');
  });
});

it.each([
  [0, 0, 'Every ticket reached its station before dawn.'],
  [1, 0, 'Shift cleared with 1 misroute.'],
  [0, 1, 'Shift cleared with 1 late delivery.'],
  [1, 1, 'Shift cleared with 1 misroute and 1 late delivery.'],
])('shows and announces a clear with %i wrong and %i late', (wrong, late, headline) => {
  withShift({ getItem: () => null, setItem: vi.fn() }, ({ host, run }) => {
    const { stats } = run({ wrong, late });
    expect(stats).toMatchObject({ outcome: 'clear', wrong, late });
    expect(host.querySelector('[data-result="outcome"]').textContent).toBe(headline);
    expect(host.querySelector('[aria-live="polite"]').textContent.startsWith(headline)).toBe(true);
  });
});

// SW-013: the yard paints every destination as a shape and every point as
// a glyph inside an aria-hidden board, so the accessible tree has to hear
// both from the ticket cards and from the flip buttons.
it('names each ticket destination and point position for assistive technology', () => {
  reducedMotion = false;
  const container = document.createElement('div');
  setSize(container, 900, 600);
  document.body.append(container);
  const panel = createPanel(container);
  const root = panel.root;

  // Idle dusk puts tickets 1, 2 and 3 on the strip: they want A, C and B.
  panel.render(initial('dusk'), 'idle', 0, true);
  const destinationName = (id) => {
    const glyph = root.querySelector(`[data-ticket="${id}"] .sw-shape`);
    expect(glyph).not.toBeNull();
    expect(glyph.getAttribute('aria-hidden')).toBe(null);
    return glyph.getAttribute('aria-label');
  };
  expect(destinationName(1)).toBe('Destination A');
  expect(destinationName(2)).toBe('Destination C');
  expect(destinationName(3)).toBe('Destination B');

  // Every point starts on LOOP and each flip button says so.
  const flipName = (action) =>
    root.querySelector(`[data-action="${action}"]`).getAttribute('aria-label');
  expect(flipName('A')).toBe('Flip A, point LOOP');
  expect(flipName('B')).toBe('Flip B, point LOOP');
  expect(flipName('C')).toBe('Flip C, point LOOP');

  // Start, dispatch, then flip A and B: both names follow the yard.
  let yard = command(initial('dusk'), 'dispatch');
  yard = step(yard);
  yard = command(yard, 'A');
  yard = command(yard, 'B');
  panel.render(yard, 'running', 1500, true);
  expect(flipName('A')).toBe('Flip A, point OUT');
  expect(flipName('B')).toBe('Flip B, point OUT');
  expect(flipName('C')).toBe('Flip C, point LOOP');

  // Closing B puts its name back on LOOP, and the painted button label
  // never changes: only the name carries the position.
  panel.render(command(yard, 'B'), 'running', 1400, true);
  expect(flipName('B')).toBe('Flip B, point LOOP');
  for (const action of ['A', 'B', 'C']) {
    expect(root.querySelector(`[data-action="${action}"]`).textContent).toBe(`Flip ${action}`);
  }

  panel.dispose();
});

// SW-018: at 320 by 568 the compact column has to fit the viewport in one
// screen. The header stays visible and the full 44px flip row stays whole
// without a single pixel of page scroll, while every tap target keeps its
// 44px minimum.
it('fits the whole compact start layout inside 320 by 568', () => {
  reducedMotion = false;
  const host = document.createElement('div');
  host.style.minHeight = '321px';
  setSize(host, 320, 568);
  const mount = document.createElement('div');
  document.body.append(host, mount);
  const panel = createPanel(mount, host);

  // 320 wide is under the 560px compact threshold: the tickets run as a
  // horizontal strip and the root flags the narrow layout.
  expect(panel.root.dataset.compact).toBe('true');
  expect(panel.root.querySelector('[data-tickets]').dataset.layout).toBe('row');

  // The host owns the page height. The compact mount is 548px tall and
  // the host adds its 2px of slack: 550px leaves 18px of the 568px
  // viewport spare, so the header at the top and the bottom of the 44px
  // flip row both sit inside the first screen and nothing scrolls.
  expect(host.style.minHeight).toBe('550px');
  expect(mount.style.height).toBe('548px');
  expect(parseInt(host.style.minHeight, 10)).toBeLessThanOrEqual(568);
  expect(parseInt(mount.style.height, 10)).toBeLessThanOrEqual(568);

  // The tightening spares no tap target: all five controls stay, the
  // three flip buttons included, and the 44px button minimum stands.
  const controls = [...panel.root.querySelectorAll('.sw-controls button')];
  expect(controls.map((button) => button.dataset.action))
    .toEqual(['dispatch', 'pause', 'A', 'B', 'C']);
  const css = panel.root.querySelector('style').textContent;
  expect(css).toContain('min-height: 44px');

  // Disposal hands the host back its own sizing.
  panel.dispose();
  expect(host.style.minHeight).toBe('321px');
});

// SW-037: a shift left alone times out at the last playable tick and the
// centre clock has to stop with it. The reduced-motion readout must never
// keep offering an interval the finished run no longer has: results paint
// a terminal zero that survives a repaint after resize, Retry banks a
// full interval again, and pausing freezes the fraction on screen.
it('ends the centre clock at the timeout instead of offering another interval', () => {
  reducedMotion = true;

  // happy-dom ships no storage, so the gate installs its own stand-in and
  // states the record key it starts from: empty. A timeout records nothing.
  const records = new Map();
  const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: (key) => records.delete(key),
    },
  });
  window.localStorage.removeItem('arcade:switchyard:best:dusk');
  expect(window.localStorage.getItem('arcade:switchyard:best:dusk')).toBe(null);

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  // Every observer instance is recorded so the gate can count them.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };

  function restore() {
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
    globalThis.ResizeObserver = realResizeObserver;
    if (realStorage === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', realStorage);
    }
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  // The 320 by 568 phone viewport from the report: the panel mounts in
  // its compact row layout under it.
  const host = document.createElement('div');
  host.tabIndex = 0;
  setSize(host, 320, 568);
  document.body.append(host);
  const seen = [];
  host.addEventListener('game-state', (event) => seen.push(event.detail.state));
  const results = [];
  host.addEventListener('game-result', (event) => results.push(event.detail));
  const readout = () => host.querySelector('[data-clock="readout"]').textContent;
  const sweep = () => host.querySelector('[data-clock="sweep"]');
  const tickStat = () => host.querySelector('[data-stat="tick"]').textContent;

  try {
    const game = create({ container: host, params: { mode: 'dusk', sound: false }, element: host });
    expect(host.querySelector('[data-tickets]').dataset.layout).toBe('row');
    const startButton = host.querySelector('[data-action="start"]');
    const pauseTap = host.querySelector('[data-action="pause"]');
    expect(startButton.textContent).toBe('Start');

    // Start, tap Dispatch once for ticket 1, then leave every point
    // alone for the whole shift.
    startButton.click();
    expect(seen.at(-1)).toBe('running');
    host.querySelector('[data-action="dispatch"]').click();

    // One baseline frame, then 216 quarter-second frames: 54 seconds of
    // untouched dusk bank its full 27 ticks.
    expect(deliver(0)).toBe(true);
    let clock = 0;
    for (let n = 0; n < 216; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(tickStat()).toBe('27/27');
    expect(seen.at(-1)).toBe('results');
    expect(queue.size).toBe(0);
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      name: 'switchyard',
      mode: 'dusk',
      stats: { outcome: 'timeout', tick: 27, score: 0, delivered: 0, late: 0, wrong: 0, unfinished: 8 },
      best: null,
    });
    expect(host.querySelector('[data-result="outcome"]').textContent).toBe(
      'Dawn arrived with tickets still running.',
    );
    expect(host.querySelector('[data-result="unfinished"]').textContent).toBe('8');
    expect(records.size).toBe(0);

    // The centre clock stopped with the run: a terminal zero, no suffix
    // and no sweep, never the stale interval the report saw.
    expect(readout()).toBe('0.0s');
    expect(readout()).not.toContain('remaining');
    expect(sweep()).toBe(null);

    // A repaint after a resize keeps the terminal clock: the stale
    // remaining never comes back.
    game.resize();
    game.resize();
    expect(readout()).toBe('0.0s');
    expect(sweep()).toBe(null);
    expect(tickStat()).toBe('27/27');

    // Retry banks the full interval again and the clock counts it.
    expect(startButton.textContent).toBe('Retry');
    startButton.click();
    expect(seen.at(-1)).toBe('running');
    expect(queue.size).toBe(1);
    expect(tickStat()).toBe('0/27');
    expect(readout()).toBe('2.0s remaining');

    // Three quarter-second frames bank 750ms of the new tick: the
    // readout holds the fraction, and pausing freezes it unchanged.
    clock = 0;
    expect(deliver(0)).toBe(true);
    for (let n = 1; n <= 3; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(tickStat()).toBe('0/27');
    expect(readout()).toBe('1.3s remaining');
    pauseTap.click();
    expect(seen.at(-1)).toBe('paused');
    expect(queue.size).toBe(0);
    expect(readout()).toBe('1.3s remaining');
    expect(sweep()).toBe(null);

    game.dispose();
    expect(observers.every((observer) => observer.disconnected)).toBe(true);
  } finally {
    host.remove();
    restore();
    reducedMotion = false;
  }
});

// SW-038: a routing command only means something while the shift runs, so
// Dispatch and the three points sit disabled outside running, and the
// pause tap sits outside running and paused. The gate walks one mount
// through idle, running, pause, resume and results at the 320 by 568
// compact layout the evidence was taken at, tapping Flip A and Dispatch
// before Start, after Start, and again during the pause.
it('keeps routing taps out of the phases that cannot act on them', () => {
  reducedMotion = true;

  // happy-dom ships no storage, so the gate installs its own stand-in.
  const records = new Map();
  const realStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: (key) => records.delete(key),
    },
  });

  // Every observer instance is recorded so the gate can prove disposal.
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor() {
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.targets.push(target);
    }

    unobserve() {}

    disconnect() {
      this.disconnected = true;
      this.targets = [];
    }
  };

  // Frames are queued by id and delivered one timestamp at a time.
  const queue = new Map();
  let nextFrameId = 0;
  const realRequestFrame = globalThis.requestAnimationFrame;
  const realCancelFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    nextFrameId += 1;
    queue.set(nextFrameId, callback);
    return nextFrameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  function restore() {
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.requestAnimationFrame = realRequestFrame;
    globalThis.cancelAnimationFrame = realCancelFrame;
    if (realStorage === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', realStorage);
    }
  }

  /** Deliver the one outstanding frame; false when none is armed. */
  function deliver(timestamp) {
    const armed = [...queue.entries()];
    if (armed.length !== 1) {
      return false;
    }
    const [id, callback] = armed[0];
    queue.delete(id);
    callback(timestamp);
    return true;
  }

  // The 320 by 568 phone viewport the evidence names.
  const host = document.createElement('div');
  host.tabIndex = 0;
  setSize(host, 320, 568);
  document.body.append(host);

  try {
    const game = create({ container: host, params: { mode: 'dusk', sound: false }, element: host });
    const tap = (action) => host.querySelector(`[data-action="${action}"]`).click();
    const isDisabled = (action) => host.querySelector(`[data-action="${action}"]`).disabled;
    const point = (name) => host.querySelector(`[data-point="${name}"]`).textContent;
    const armed = () => host.querySelector('[data-action="dispatch"]').getAttribute('aria-pressed');
    const tickStat = () => host.querySelector('[data-stat="tick"]').textContent;
    // Tab order is DOM order: the controls a keyboard or a switch
    // control actually lands on, with the hidden and disabled ones out.
    const tabOrder = () =>
      [...host.querySelectorAll('button')]
        .filter((button) => !button.disabled && !button.hidden)
        .map((button) => button.dataset.action);

    // ---- Idle: Start and Sound are the only reachable controls, so the
    // two routing taps the evidence names are disabled and inert.
    expect(tabOrder()).toEqual(['start', 'sound']);
    for (const action of ['dispatch', 'pause', 'A', 'B', 'C']) {
      expect(isDisabled(action)).toBe(true);
    }
    expect(isDisabled('start')).toBe(false);
    expect(isDisabled('sound')).toBe(false);
    tap('A');
    tap('dispatch');
    expect(point('A')).toBe('LOOP');
    expect(armed()).toBe('false');
    expect(tickStat()).toBe('0/27');

    // ---- Running: Dispatch and the three points join the tab order and
    // the same two taps register.
    tap('start');
    expect(tabOrder()).toEqual(['sound', 'dispatch', 'pause', 'A', 'B', 'C']);
    tap('A');
    expect(point('A')).toBe('OUT');
    tap('dispatch');
    expect(armed()).toBe('true');

    // ---- Paused: the pause tap turns into Resume and stays reachable,
    // the yard taps go out, and neither the reversal nor the
    // cancellation registers.
    // A keyboard user parked on Dispatch pauses with P: the tap switches
    // off under them, and focus lands back on the host, not the page.
    const dispatchTap = host.querySelector('[data-action="dispatch"]');
    dispatchTap.focus();
    expect(document.activeElement).toBe(dispatchTap);
    dispatchTap.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
    expect(document.activeElement).toBe(host);
    expect(host.querySelector('[data-action="pause"]').textContent).toBe('Resume');
    expect(tabOrder()).toEqual(['sound', 'pause']);
    for (const action of ['dispatch', 'A', 'B', 'C']) {
      expect(isDisabled(action)).toBe(true);
    }
    tap('A');
    tap('dispatch');
    expect(point('A')).toBe('OUT');
    expect(armed()).toBe('true');
    expect(tickStat()).toBe('0/27');

    // ---- Resume: the yard taps come back around the state the pause
    // left behind, and no refused tap was queued anywhere.
    tap('pause');
    expect(tabOrder()).toEqual(['sound', 'dispatch', 'pause', 'A', 'B', 'C']);
    expect(queue.size).toBe(1);
    expect(point('A')).toBe('OUT');
    expect(armed()).toBe('true');

    // ---- Results: the untouched shift runs out to its timeout, then
    // only Retry and Sound stay reachable.
    expect(deliver(0)).toBe(true);
    let clock = 0;
    for (let n = 0; n < 216; n += 1) {
      clock += 250;
      expect(deliver(clock)).toBe(true);
    }
    expect(tickStat()).toBe('27/27');
    expect(tabOrder()).toEqual(['start', 'sound']);
    for (const action of ['dispatch', 'pause', 'A', 'B', 'C']) {
      expect(isDisabled(action)).toBe(true);
    }
    expect(host.querySelector('[data-action="start"]').textContent).toBe('Retry');
    expect(isDisabled('sound')).toBe(false);
    tap('A');
    tap('dispatch');
    expect(tickStat()).toBe('27/27');

    // ---- Retry arms a fresh shift with the yard taps reachable again.
    tap('start');
    expect(tabOrder()).toEqual(['sound', 'dispatch', 'pause', 'A', 'B', 'C']);
    expect(queue.size).toBe(1);
    expect(tickStat()).toBe('0/27');

    game.dispose();
    expect(observers.every((observer) => observer.disconnected)).toBe(true);
    expect(queue.size).toBe(0);
  } finally {
    host.remove();
    restore();
    reducedMotion = false;
  }
});
