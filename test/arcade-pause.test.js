import { expect, it, vi } from 'vitest';
import { GAMES } from '../src/arcade-game.js';

it('requires manual, document and viewport pauses to all clear in either order', async () => {
  let intersect;
  const game = { pause: vi.fn(), resume: vi.fn(), dispose: vi.fn() };
  const original = GAMES.apogee;
  const host = document.createElement('arcade-game');
  const hide = (hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const previous = Object.getOwnPropertyDescriptor(document, 'hidden');
  try {
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { intersect = (isIntersecting) => cb([{ isIntersecting }]); }
      observe() {}
      disconnect() {}
    });
    GAMES.apogee = async () => ({ create: () => game });
    hide(false);
    host.setAttribute('name', 'apogee');
    const ready = new Promise(resolve => host.addEventListener('game-ready', resolve, { once: true }));
    document.body.append(host);
    await ready;
    game.resume.mockClear();
    host.pause();
    hide(true);
    hide(false);
    expect(game.pause).toHaveBeenCalled();
    expect(game.resume).not.toHaveBeenCalled();
    host.resume();
    expect(game.resume).toHaveBeenCalledTimes(1);

    host.pause();
    intersect(false);
    hide(true);
    host.resume();
    hide(false);
    expect(game.resume).toHaveBeenCalledTimes(1);
    intersect(true);
    expect(game.resume).toHaveBeenCalledTimes(2);
  } finally {
    host.remove();
    GAMES.apogee = original;
    if (previous) Object.defineProperty(document, 'hidden', previous);
    else delete document.hidden;
    vi.unstubAllGlobals();
  }
});
