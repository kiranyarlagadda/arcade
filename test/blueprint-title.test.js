import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create, meta } from '../src/games/blueprint/index.js';

// The title screen redraws the whole sheet every frame it turns, so on an
// untouched page it has to come to rest, and has to start again when asked.
describe('blueprint title orbit', () => {
  let frames;
  let el;
  let game;

  let now = 0;

  /** Run the page forward. Returns how many frames were drawn. */
  function run(seconds, fps = 60) {
    let drawn = 0;
    for (let i = 0; i < seconds * fps; i++) {
      now += 1000 / fps;
      const due = [...frames.values()];
      frames.clear();
      for (const cb of due) {
        cb(now);
        drawn++;
      }
    }
    return drawn;
  }

  beforeEach(() => {
    frames = new Map();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (cb) => (frames.set(++id, cb), id));
    vi.stubGlobal('cancelAnimationFrame', (handle) => frames.delete(handle));
    el = document.createElement('div');
    document.body.appendChild(el);
    const params = Object.fromEntries(Object.entries(meta.params).map(([key, spec]) => [key, spec.default]));
    game = create({ container: el, element: el, params });
  });

  afterEach(() => {
    game.dispose();
    el.remove();
    vi.unstubAllGlobals();
  });

  it('turns for a while, then stops asking for frames', () => {
    expect(run(15)).toBe(900);
    run(10);
    expect(frames.size).toBe(0);
    expect(run(60)).toBe(0);
  });

  it('rests just as soon on a machine that only manages five frames a second', () => {
    run(26, 5);
    expect(frames.size).toBe(0);
  });

  it.each(['pointerenter', 'focus'])('starts again on %s, with a single loop', (type) => {
    run(30);
    el.dispatchEvent(new Event(type));
    el.dispatchEvent(new Event(type));
    expect(frames.size).toBe(1);
    run(30);
    expect(frames.size).toBe(0);
  });

  it('starts again on resume but not on a pointer while paused', () => {
    run(30);
    game.pause();
    el.dispatchEvent(new Event('pointerenter'));
    expect(frames.size).toBe(0);
    game.resume();
    expect(frames.size).toBe(1);
  });
});
