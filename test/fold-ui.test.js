import { expect, it } from 'vitest';
import { createView } from '../src/games/fold/view.js';
import { start, step } from '../src/games/fold/rules.js';

it('FOLD-07 separates live ink from the selected ghost', () => {
  // The fixture is a plain attached div and real runs — no custom element.
  const host = document.createElement('div');
  document.body.appendChild(host);
  const view = createView(host);

  try {
    // ---- Launch 1 V3: live ink at A3, the selected ghost at F3.
    view.render({ run: start(1), selected: 'V3', best: 0, paused: false });
    const root = host.querySelector('.fold-root');
    expect(root).toBeTruthy();
    expect(root.querySelector('style')).toBeTruthy();
    expect(root.querySelector('svg')).toBeTruthy();

    const solid = root.querySelector('[data-ink="solid"]');
    expect(solid).toBeTruthy();
    expect(solid.getAttribute('data-cell')).toBe('1,3');
    expect(solid.getAttribute('transform')).toBe('translate(100,300)');

    const ghost = root.querySelector('[data-ink="ghost"]');
    expect(ghost).toBeTruthy();
    expect(ghost.getAttribute('data-cell')).toBe('6,3');
    expect(ghost.getAttribute('transform')).toBe('translate(600,300)');

    const seam = root.querySelector('[data-seam]');
    expect(seam.getAttribute('data-seam')).toBe('V3');
    expect(seam.getAttribute('x1')).toBe('350');
    expect(seam.getAttribute('x2')).toBe('350');

    const status = root.querySelector('[role="status"]');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('Fold along the dots to print your boat at F3.');

    const fold = root.querySelector('[data-action="fold"]');
    const undo = root.querySelector('[data-action="undo"]');
    expect(fold.disabled).toBe(false);
    expect(undo.disabled).toBe(true); // disabled at launch
    expect(root.querySelector('[data-action="restart"]')).toBeTruthy();
    expect(root.querySelector('[data-crease="V3"]')).toBeTruthy();
    expect(root.querySelector('[data-action="next"]')).toBeNull();

    // ---- Controls stay stable across redraws: the same Fold node survives.
    view.render({ run: start(4), selected: 'V2', best: 0, paused: false });
    expect(root.querySelector('[data-action="fold"]')).toBe(fold);
    expect(root.querySelector('[data-action="undo"]')).toBe(undo);

    // ---- Launch 4 V2 carries the boat off the chart: Off sheet.
    expect(status.textContent).toBe('Off sheet');
    expect(root.querySelector('[data-ink="ghost"]')).toBeNull();
    expect(fold.disabled).toBe(true);

    // ---- Launch 4 H3 lands on reef F2: Reef.
    view.render({ run: start(4), selected: 'H3', best: 0, paused: false });
    expect(status.textContent).toBe('Reef');
    expect(root.querySelector('[data-ink="ghost"]')).toBeNull();
    expect(fold.disabled).toBe(true);

    // ---- Stage 2 after H3 V3 with H3 selected: docked, one punch missing.
    let elbow = start(2);
    elbow = step(elbow, 'H3');
    elbow = step(elbow, 'V3');
    expect(elbow.frames[2]).toEqual({ cell: [5, 5], punches: 0, via: 'V3' });

    view.render({ run: elbow, selected: 'H3', best: 0, paused: false });
    expect(status.textContent).toBe('Missing ① at E2');
    const lateGhost = root.querySelector('[data-ink="ghost"]');
    expect(lateGhost.getAttribute('data-cell')).toBe('5,2');
    expect(lateGhost.getAttribute('transform')).toBe('translate(500,200)');
    expect(root.querySelector('[data-action="next"]')).toBeNull();
    expect(fold.disabled).toBe(false);

    // ---- Dispose removes only owned content.
    const foreign = document.createElement('p');
    foreign.textContent = 'not mine';
    host.appendChild(foreign);
    view.dispose();
    expect(host.querySelector('.fold-root')).toBeNull();
    expect(host.querySelector('style')).toBeNull();
    expect(host.contains(foreign)).toBe(true);
    view.dispose(); // a second dispose stays safe
  } finally {
    host.remove();
  }
});