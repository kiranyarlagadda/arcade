import { it, expect } from 'vitest';

import { initial, command, step } from '../src/games/switchyard/rules.js';
import { createPanel } from '../src/games/switchyard/view.js';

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
  expect(root.querySelector('[data-block="0"]').getAttribute('data-blocked')).toBe('true');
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