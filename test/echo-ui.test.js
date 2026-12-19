import { afterEach, describe, expect, it, vi } from 'vitest';

import { bindPads, eventMs } from '../src/games/echo/input.js';
import { createView } from '../src/games/echo/view.js';

const ORIGIN = 1700000000000;
const NOW = 7300;

// Synthetic events carry a test-only timestamp. The adapter reads the
// standard `timeStamp`; the value is injected here so the production
// module never grows a test hook.
function synthetic(type, stamp, init = {}) {
  const Ctor = type.startsWith('key')
    ? KeyboardEvent
    : typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  const event = new Ctor(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'timeStamp', { value: stamp, configurable: true });
  return event;
}

describe('echo ui', () => {
  let root;
  let pads;

  // A focusable host wrapping four pads, each holding a nested SVG mark,
  // mirroring the rendered orchard.
  function mount() {
    root = document.createElement('div');
    root.tabIndex = 0;
    document.body.append(root);
    pads = {};
    for (const key of ['A', 'S', 'D', 'F']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.pad = key;
      button.innerHTML =
        '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4"/></svg>';
      root.append(button);
      pads[key] = button;
    }
    root.focus();
  }

  afterEach(() => {
    vi.restoreAllMocks();
    root?.remove();
    root = undefined;
    pads = undefined;
  });

  it('ECHO-07 normalizes epoch taps and suppresses compatibility clicks', () => {
    mount();
    // The adapter takes the round origin from performance.now() at bind and
    // the clock at each handler entry; the test pins both values.
    vi.spyOn(performance, 'now').mockReturnValueOnce(ORIGIN).mockReturnValue(NOW);
    const onPad = vi.fn();
    const unbind = bindPads(root, onPad);

    // Pad A receives an epoch-stamped pointerdown, then the events a real
    // tap also produces that must not double-fire.
    pads.A.dispatchEvent(synthetic('pointerdown', ORIGIN + 7255.5, { button: 0 }));
    pads.A.dispatchEvent(synthetic('pointerup', ORIGIN + 7255.5, { button: 0 }));
    pads.A.dispatchEvent(synthetic('click', ORIGIN + 7255.5, { detail: 1 }));
    // Autorepeat and a modified shortcut are both rejected.
    root.dispatchEvent(synthetic('keydown', NOW, { code: 'KeyA', repeat: true }));
    root.dispatchEvent(synthetic('keydown', NOW, { code: 'KeyD', ctrlKey: true }));
    // A bare relative stamp is used directly.
    root.dispatchEvent(synthetic('keydown', 7260, { code: 'KeyS' }));
    // A zero-detail click is accessible activation, not compatibility.
    pads.F.dispatchEvent(synthetic('click', 0, { detail: 0 }));

    expect(onPad.mock.calls).toEqual([
      ['A', 7255.5, NOW],
      ['S', 7260, NOW],
      ['F', NOW, NOW],
    ]);

    // The first tap against a fractional origin leaves a fractional
    // elapsed that rounds to the nearest millisecond for the judge.
    const fractional = eventMs(ORIGIN + 7255.5, NOW, ORIGIN + 55.25);
    expect(fractional).toBe(7200.25);
    expect(Math.round(fractional)).toBe(7200);

    // A future stamp is clamped to now, never ahead of the clock.
    expect(eventMs(ORIGIN + 7310, NOW, ORIGIN)).toBe(NOW);

    // Unbind removes the listeners; D yields no fourth call.
    unbind();
    pads.D.dispatchEvent(synthetic('pointerdown', ORIGIN + 7261, { button: 0 }));
    expect(onPad).toHaveBeenCalledTimes(3);
  });

  it('ECHO-07 ignores pads outside the delegated root', () => {
    // The root sits inside an outer matching pad button. An ancestor lookup
    // from a non-pad child of the root would forward a tap belonging to a
    // pad outside the delegated scope, so containment decides the match.
    const outer = document.createElement('button');
    outer.type = 'button';
    outer.dataset.pad = 'D';
    root = document.createElement('div');
    root.tabIndex = 0;
    outer.append(root);
    document.body.append(outer);

    const plain = document.createElement('span');
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.dataset.pad = 'S';
    pad.innerHTML =
      '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4"/></svg>';
    root.append(plain, pad);
    root.focus();

    vi.spyOn(performance, 'now').mockReturnValueOnce(ORIGIN).mockReturnValue(NOW);
    const onPad = vi.fn();
    const unbind = bindPads(root, onPad);

    // Neither the tap nor the accessible activation on the plain child may
    // surface the outer D pad.
    plain.dispatchEvent(synthetic('pointerdown', ORIGIN + 7255, { button: 0 }));
    plain.dispatchEvent(synthetic('click', ORIGIN + 7256, { detail: 0 }));
    expect(onPad).not.toHaveBeenCalled();

    // A pad actually contained by the root still forwards.
    pad.dispatchEvent(synthetic('pointerdown', ORIGIN + 7257, { button: 0 }));
    expect(onPad.mock.calls).toEqual([['S', 7257, NOW]]);

    unbind();
    outer.remove();
  });

  it('ECHO-08 erases the call before the first early answer', () => {
    // The gate renders synthetic grove snapshots straight into the view,
    // so every expectation below is hardcoded against the ticket times.
    const host = document.createElement('div');
    document.body.append(host);

    // Reduced motion is a stated precondition: the view must observe it
    // through matchMedia and keep every timestamp identical.
    const reduceQuery = '(prefers-reduced-motion: reduce)';
    const realMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === reduceQuery,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });

    const onAction = vi.fn();
    const view = createView(host, onAction);
    try {
      const root = host.firstElementChild;
      expect(root).not.toBeNull();
      expect(root.getAttribute('data-reduced-motion')).toBe('true');

      // One grove round-one snapshot, re-stamped per checkpoint.
      const snap = (phase, elapsed, attempts = []) => ({
        mode: 'grove',
        offset: 0,
        origin: 0,
        round: 0,
        phase,
        elapsed,
        attempts,
        records: [],
        stats: {
          perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0,
          score: 0, apples: 0, crown: false,
        },
      });

      // The call reveals: bird A sings only inside [1200, 1360), the
      // pocket prefix grows to "A–" once the rest pulse begins at 1800.
      const singing = () =>
        ['A', 'S', 'D', 'F'].find(
          (key) => root.querySelector(`[data-bird="${key}"]`).dataset.singing === 'true',
        ) ?? null;
      const expectedMarks = () =>
        [...root.querySelectorAll('.echo-strip-expected .echo-cell-mark')].map(
          (cell) => cell.textContent,
        );
      const actualMarks = () =>
        [...root.querySelectorAll('.echo-strip-actual .echo-cell-mark')].map(
          (cell) => cell.textContent,
        );

      view.render(snap('call', 1200));
      const padNodes = [...root.querySelectorAll('button[data-pad]')];
      expect(padNodes).toHaveLength(4);
      expect(singing()).toBe('A');
      expect(expectedMarks().join('')).toBe('A');

      view.render(snap('call', 1359));
      expect(singing()).toBe('A');

      view.render(snap('call', 1360));
      expect(singing()).toBeNull();

      view.render(snap('call', 1800));
      expect(singing()).toBeNull();
      expect(expectedMarks().join('')).toBe('A–');

      // Handover erases the whole call before any early answer lands.
      view.render(snap('ready', 6000));
      expect(expectedMarks()).toEqual(['', '', '', '', '', '', '', '']);

      // The first early answer: D stamped at 7060, exactly −good against
      // pocket zero, shows in the actual strip alone.
      view.render(snap('answer', 7200, [['D', 7060]]));
      expect(actualMarks()).toEqual(['D', '', '', '', '', '', '', '']);
      expect(expectedMarks()).toEqual(['', '', '', '', '', '', '', '']);

      // Review compares both strips: the wrong D keeps its signed error,
      // untouched notes 2 and 4 become crosses, and nothing counted extra.
      view.render(snap('review', 12000, [['D', 7060]]));
      expect(expectedMarks().join('')).toBe('A–S–A–––');
      expect(actualMarks()).toEqual(['D', '–', '✕', '–', '✕', '–', '–', '–']);
      expect(
        root.querySelector('.echo-strip-actual .echo-cell[data-index="0"] .echo-cell-sub')
          .textContent,
      ).toBe('-140');
      expect(root.querySelector('.echo-extras').textContent).toBe('0');

      // The pad nodes survive every render above untouched.
      expect([...root.querySelectorAll('button[data-pad]')]).toEqual(padNodes);
    } finally {
      view.dispose();
      expect(host.children).toHaveLength(0);
      if (realMatchMedia === undefined) delete window.matchMedia;
      else window.matchMedia = realMatchMedia;
      host.remove();
    }
  });
});