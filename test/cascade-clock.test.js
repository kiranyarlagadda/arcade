import { afterEach, describe, expect, it } from 'vitest';
import { createClock } from '../src/games/cascade/clock.js';
import { initial, step } from '../src/games/cascade/rules.js';

// The clock is driven by a hand-built frame queue: requestAnimationFrame is
// replaced by a list of callbacks the test fires one timestamp at a time, so
// no real timer ever runs and every frame boundary is exact.
function fakeFrames() {
  const queue = [];
  let nextId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId;
    nextId += 1;
    queue.push({ id, cb });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    const index = queue.findIndex((frame) => frame.id === id);
    if (index >= 0) queue.splice(index, 1);
  };
  return {
    // Fire every pending callback with the given timestamp, in schedule order.
    run(now) {
      const due = queue.splice(0, queue.length);
      for (const frame of due) frame.cb(now);
    },
    // The callback of the frame currently pending, if any.
    captured() {
      return queue.length > 0 ? queue[queue.length - 1].cb : null;
    },
    pending() {
      return queue.length;
    },
  };
}

const originalRAF = globalThis.requestAnimationFrame;
const originalCAF = globalThis.cancelAnimationFrame;

afterEach(() => {
  globalThis.requestAnimationFrame = originalRAF;
  globalThis.cancelAnimationFrame = originalCAF;
});

describe('cascade clock', () => {
  it('pauses a crack without charging hidden time', () => {
    const frames = fakeFrames();

    // Post-slam state: the opening B slams to (3,15), completing row 15 with
    // the seeded floor, so the run sits in crack at twelve with the slam
    // points already paid.
    let state = initial({ seed: 1 });
    state = step(state, ['slam']);
    expect(state.phase).toBe('crack');
    expect(state.remaining).toBe(12);
    expect(state.score).toBe(30);

    let ticks = 0;
    let fraction = -1;
    let stopOnTick = false;
    const clock = createClock(
      () => {
        ticks += 1;
        state = step(state, []);
        if (stopOnTick) {
          stopOnTick = false;
          clock.stop();
        }
      },
      (value) => {
        fraction = value;
      },
    );

    // First start: the callback at 0 only establishes the baseline.
    clock.start();
    expect(frames.pending()).toBe(1);
    frames.run(0);
    expect(ticks).toBe(0);
    expect(state.remaining).toBe(12);

    // 25 ms carries two ticks and a remainder of five.
    frames.run(25);
    expect(ticks).toBe(2);
    expect(state.remaining).toBe(10);
    expect(fraction).toBe(0.5);

    // Stop, then start again: the pause must not leak the residue or the
    // wall-clock gap into the run.
    clock.stop();
    expect(frames.pending()).toBe(0);
    clock.start();
    expect(frames.pending()).toBe(1);
    frames.run(5000);
    expect(ticks).toBe(2);
    expect(state.remaining).toBe(10);
    frames.run(5005);
    expect(ticks).toBe(2);
    expect(state.remaining).toBe(10);
    expect(fraction).toBe(0.5);

    // A 1000 ms gap clamps to 100 ms: exactly ten ticks, the tenth emptying
    // the crack timer, paying the row-15 batch and settling at five.
    const beforeClamp = ticks;
    frames.run(6005);
    expect(ticks - beforeClamp).toBe(10);
    expect(ticks).toBe(12);
    expect(state.score).toBe(140);
    expect(state.remaining).toBe(5);
    expect(state.phase).toBe('settle');
    expect(fraction).toBe(0.5);

    // Stop on the first tick of another 100 ms frame: catch-up aborts after
    // one invocation and nothing is left pending.
    stopOnTick = true;
    frames.run(6105);
    expect(ticks).toBe(13);
    expect(state.remaining).toBe(4);
    expect(frames.pending()).toBe(0);

    // Double dispose, then invoke the captured stale callback: unchanged.
    clock.start();
    const stale = frames.captured();
    expect(stale).not.toBeNull();
    clock.dispose();
    clock.dispose();
    expect(frames.pending()).toBe(0);
    stale(9999);
    expect(ticks).toBe(13);
    expect(state.remaining).toBe(4);
    expect(frames.pending()).toBe(0);
  });
});