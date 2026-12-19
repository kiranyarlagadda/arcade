import { describe, expect, it, vi } from 'vitest';

// SW-020: the demo panel is built once from `game-ready`, but a game owns its
// params and can change them from inside itself. The element reflects each of
// those changes back onto itself, so the panel has to follow.

const SCHEMA = {
  difficulty: { type: 'select', label: 'Difficulty', default: 'club', options: ['club', 'pro', 'tour'] },
  rally: { type: 'number', label: 'Rally', default: 5, min: 1, max: 12, step: 1 },
  assist: { type: 'boolean', label: 'Assist', default: true },
  name: { type: 'string', label: 'Player', default: 'Rookie' },
};

/** MutationObserver records are delivered in a microtask. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Rebuild the demo page, then run demo/main.js against it. */
async function loadDemo() {
  document.body.innerHTML = [
    '<details id="soundboard"></details>',
    '<nav id="tabs"></nav>',
    '<arcade-game id="game" name="volley"></arcade-game>',
    '<div id="controls"></div>',
    '<div id="result"></div>',
    '<pre id="snippet"></pre>',
  ].join('');

  vi.resetModules();
  await import('../demo/main.js');

  const game = document.getElementById('game');
  game.setAttribute('difficulty', 'pro');
  game.setAttribute('rally', '7');
  game.setAttribute('assist', 'false');
  game.setAttribute('nick', 'Ace');
  game.paramSchema = SCHEMA;
  game.dispatchEvent(new CustomEvent('game-ready', { bubbles: true, composed: true }));
  return game;
}

describe('demo control panel', () => {
  it('builds one control per param, reading the attributes already on the element', async () => {
    await loadDemo();
    const controls = document.getElementById('controls');

    expect(controls.querySelector('select').value).toBe('pro');

    const range = controls.querySelector('input[type="range"]');
    expect(range.value).toBe('7');
    expect(range.closest('.control').querySelector('.value').textContent).toBe('7');

    expect(controls.querySelector('input[type="checkbox"]').checked).toBe(false);
    expect(controls.querySelector('input[type="text"]').value).toBe('Ace');
  });

  it('follows a param attribute the game changes on itself', async () => {
    const game = await loadDemo();
    const controls = document.getElementById('controls');
    const select = controls.querySelector('select');
    const range = controls.querySelector('input[type="range"]');
    const checkbox = controls.querySelector('input[type="checkbox"]');
    const text = controls.querySelector('input[type="text"]');

    // The game's own menu moves the difficulty and the element reflects it.
    game.setAttribute('difficulty', 'tour');
    await settle();
    expect(select.value).toBe('tour');

    game.setAttribute('rally', '11');
    await settle();
    expect(range.value).toBe('11');
    expect(range.closest('.control').querySelector('.value').textContent).toBe('11');

    game.setAttribute('assist', 'true');
    await settle();
    expect(checkbox.checked).toBe(true);

    game.setAttribute('nick', 'Bee');
    await settle();
    expect(text.value).toBe('Bee');

    // Dropping an attribute falls the control back to the schema default.
    game.removeAttribute('difficulty');
    await settle();
    expect(select.value).toBe('club');
  });

  it('ignores an attribute the panel has no row for and keeps every row in step', async () => {
    const game = await loadDemo();
    const controls = document.getElementById('controls');

    game.setAttribute('theme', 'dark');
    game.setAttribute('difficulty', 'club');
    await settle();

    expect(controls.querySelector('select').value).toBe('club');
    expect(controls.querySelectorAll('.control')).toHaveLength(4);
  });
});