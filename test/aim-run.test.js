import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create, meta } from '../src/games/aim/index.js';
import { loadBest } from '../src/games/aim/options.js';

const defaults = Object.fromEntries(Object.entries(meta.params).map(([key, spec]) => [key, spec.default]));

describe('Aim run settings and replay', () => {
  let host, game, canvas, results, frames, now;

  beforeEach(() => {
    const store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    });
    results = [];
    frames = new Map();
    now = 0;
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', callback => {
      frames.set(++id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', key => frames.delete(key));
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    host = document.createElement('div');
    Object.defineProperties(host, { clientWidth: { value: 600 }, clientHeight: { value: 400 } });
    host.addEventListener('game-result', event => results.push(event.detail));
    document.body.append(host);
  });

  afterEach(() => {
    game?.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function frame(ms) {
    now += ms;
    const callbacks = [...frames.values()];
    frames.clear();
    expect(callbacks).toHaveLength(1);
    callbacks[0](now);
  }

  function tap(pointerType = 'mouse') {
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerType, clientX: 300, clientY: 200 }));
  }

  function mount(input = 'cursor') {
    game = create({ container: host, element: host, params: { ...defaults, input } });
    canvas = host.querySelector('canvas');
    canvas.requestPointerLock = vi.fn();
    tap();
    frame(0);
  }

  it.each(['countdown', 'running', 'paused'])('keeps the original score and defers %s edits until replay', phase => {
    mount();
    if (phase !== 'countdown') frame(3000);
    if (phase === 'paused') game.pause();
    game.setParams({ ...defaults, mode: 'freeshot', duration: 60 });
    if (phase === 'paused') {
      game.resume();
      frame(0);
    }
    if (phase === 'countdown') frame(3000);
    // The first target is centred for both modes with the fixed RNG.
    tap();
    frame(30000);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      mode: 'classic', stats: { hits: 1, targetsPerSecond: 1 / 30 }, best: 1,
    });
    expect(loadBest()).toEqual({ 'classic:30': 1 });

    tap();
    frame(0);
    frame(3000);
    tap();
    frame(30000);
    expect(results).toHaveLength(1);
    frame(30000);
    expect(results).toHaveLength(2);
    expect(results[1]).toMatchObject({
      mode: 'freeshot', stats: { hits: 1, targetsPerSecond: 1 / 60 }, best: 1,
    });
    expect(loadBest()).toEqual({ 'classic:30': 1, 'freeshot:60': 1 });
  });

  it('allows cursor hits if both raw and standard capture are denied on replay', async () => {
    mount();
    frame(3000);
    frame(30000);
    game.setParams({ ...defaults, input: 'raw' });
    canvas.requestPointerLock.mockRejectedValue(new Error('Denied'));
    game.restart();
    await Promise.resolve();
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(2);
    expect(canvas.requestPointerLock).toHaveBeenLastCalledWith();
    frame(0);
    frame(3000);
    tap();
    frame(30000);
    expect(results[1].stats.hits).toBe(1);
  });

  it.each(['click', 'Space', 'restart', 'touch'])('rechecks raw input on %s replay', method => {
    mount('raw');
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1);
    frame(3000);
    frame(30000);
    expect(results).toHaveLength(1);
    if (method === 'restart') game.restart();
    else if (method === 'Space') host.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    else tap(method === 'touch' ? 'touch' : 'mouse');
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(method === 'touch' ? 1 : 2);
    frame(0);
    frame(3000);
    frame(30000);
    expect(results).toHaveLength(2);
  });
});
