import { afterEach, describe, expect, it, vi } from 'vitest';

import { bindPads, eventMs } from '../src/games/echo/input.js';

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
});