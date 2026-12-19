import { afterEach, beforeEach, expect, it } from 'vitest';

import { create } from '../src/games/volley/index.js';
import { bindInput } from '../src/games/volley/input.js';
import { createView } from '../src/games/volley/render.js';

let host;

beforeEach(() => {
  host = document.createElement('div');
  host.tabIndex = 0;
  document.body.append(host);
});

afterEach(() => host.remove());

it('shows both right hooks only in local mode and keeps the left hooks available', () => {
  const game = create({ container: host });
  const visibleHooks = () => [...host.querySelectorAll('button[data-action*="-"]:not([hidden])')]
    .map(button => button.dataset.action);
  try {
    expect(visibleHooks()).toEqual(['left-up', 'left-down']);
    game.setParams({ mode: 'local' });
    expect(visibleHooks()).toEqual(['left-up', 'left-down', 'right-up', 'right-down']);
    game.setParams({ mode: 'solo' });
    expect(visibleHooks()).toEqual(['left-up', 'left-down']);
  } finally {
    game.dispose();
  }
});

it('accepts W, S and P immediately after clicking a focused Serve button', () => {
  const view = createView(host);
  const actions = [];
  const input = bindInput(host, { width: 600, height: 320 }, {
    controls: view.element,
    mode: () => 'solo',
    toCourt: view.toCourt,
    action: name => actions.push(name),
  });
  const key = (type, value) => document.activeElement.dispatchEvent(
    new KeyboardEvent(type, { key: value, bubbles: true, cancelable: true }),
  );
  try {
    const serve = host.querySelector('[data-action=serve]');
    serve.focus();
    expect(key('keydown', ' ')).toBe(true);
    serve.click();
    key('keydown', 'w');
    expect(input.sample()[0].axis).toBe(-1);
    key('keyup', 'w');
    key('keydown', 's');
    expect(input.sample()[0].axis).toBe(1);
    key('keyup', 's');
    key('keydown', 'p');
    expect(actions).toEqual(['serve', 'pause']);
  } finally {
    input.dispose();
    view.dispose();
  }
});
