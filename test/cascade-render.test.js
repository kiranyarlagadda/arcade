/**
 * @vitest-environment happy-dom
 */

import { create } from '../src/games/cascade/index.js';
import { describe, expect, it, vi } from 'vitest';
import { initial, step } from '../src/games/cascade/rules.js';
import { PALETTE, SOCKETS, layout, scene, draw } from '../src/games/cascade/render.js';

// A canvas stand-in that keeps every drawing call, stamped with the style
// that was in force when it happened, so a frame can be read back as data.
function mockContext() {
  const calls = [];
  const style = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    dash: [],
  };
  const record = (method, args) => calls.push({ method, args, ...style });
  const ctx = {
    set font(v) { style.font = v; },
    set fillStyle(v) { style.fillStyle = v; },
    get fillStyle() { return style.fillStyle; },
    set strokeStyle(v) { style.strokeStyle = v; },
    get strokeStyle() { return style.strokeStyle; },
    set lineWidth(v) { style.lineWidth = v; },
    get lineWidth() { return style.lineWidth; },
    set globalAlpha(v) { style.globalAlpha = v; },
    get globalAlpha() { return style.globalAlpha; },
    setLineDash(dash) { style.dash = dash; record('setLineDash', [dash]); },
    setTransform(...args) { record('setTransform', args); },
    save() { record('save', []); },
    restore() { record('restore', []); },
    beginPath() { record('beginPath', []); },
    closePath() { record('closePath', []); },
    moveTo(...args) { record('moveTo', args); },
    lineTo(...args) { record('lineTo', args); },
    rect(...args) { record('rect', args); },
    roundRect(...args) { record('roundRect', args); },
    clip() { record('clip', []); },
    arc(...args) { record('arc', args); },
    fill() { record('fill', []); },
    stroke() { record('stroke', []); },
    fillRect(...args) { record('fillRect', args); },
    fillText(...args) { record('fillText', args); },
  };
  return { ctx, calls };
}

// Board-space coordinates of a rect call: which cell did it land on?
const cellOf = (call, box) => [
  Math.round((call.args[0] - box.x) / box.cell),
  Math.round((call.args[1] - box.y) / box.cell),
];

// Whether a rect sits inside the bowl, previews and HUD excluded.
const inBoard = (call, box) => {
  const [x, y, w, h] = call.args;
  return x >= box.x && y >= box.y
    && x + w <= box.x + box.width + 0.001
    && y + h <= box.y + box.height + 0.001;
};

const methodCalls = (calls, method, style) => calls.filter(
  (c) => c.method === method && (style === undefined || c[style] === style),
);

describe('cascade render', () => {
  it('frames the bowl and previews without advancing the clock', () => {
    // --- framing: 960x640 at DPR 3 backs onto a 2x surface, bowl centred ---
    const wide = layout(960, 640, 3);
    expect(wide.mode).toBe('wide');
    expect(wide.backingWidth).toBe(1920);
    expect(wide.backingHeight).toBe(1280);
    expect(wide.board.cell).toBe(36);
    expect(wide.board.width).toBe(324);
    expect(wide.board.height).toBe(612);
    expect(wide.board.x).toBe(318);
    expect(wide.board.y).toBe(14);
    expect(wide.pads).toBeNull();

    // --- framing: 360x240 at DPR 1 backs one to one, board left, HUD above
    // --- a 3x2 pad grid of at least 44px targets
    const tight = layout(360, 240, 1);
    expect(tight.mode).toBe('compact');
    expect(tight.backingWidth).toBe(360);
    expect(tight.backingHeight).toBe(240);
    expect(tight.board.x).toBe(12);
    expect(tight.board.cell).toBe(12);
    expect(tight.pads.columns).toBe(3);
    expect(tight.pads.rows).toBe(2);
    expect(tight.pads.size).toBeGreaterThanOrEqual(44);
    expect(tight.hud.x).toBe(tight.pads.x);
    expect(tight.hud.y + tight.hud.height).toBeLessThanOrEqual(tight.pads.y);
    expect(tight.board.x + tight.board.width).toBeLessThan(tight.hud.x);

    // --- draw data for a fresh well: seed 1 opens with B over nine blue E
    const well = initial({ seed: 1 });
    const fresh = scene(well, well);
    expect(SOCKETS).toHaveLength(147);
    expect(fresh.sockets).toHaveLength(147);
    expect(fresh.chips).toHaveLength(9);
    expect(fresh.chips.every((c) => c.glaze === PALETTE.glaze[2])).toBe(true);
    expect(fresh.chips.every((c) => c.moved === false)).toBe(true);
    expect(fresh.active.cells.map(([x, y]) => `${x},${y}`)).toEqual(['3,0', '4,0', '5,0']);
    expect(fresh.ghost.cells.map(([x, y]) => `${x},${y}`)).toEqual(['3,15', '4,15', '5,15']);
    expect(fresh.previews.map((p) => p.name)).toEqual(['E', 'F']);
    expect(fresh.marks).toEqual([]);
    expect(fresh.phase).toBe('fall');
    expect(fresh.remaining).toBe(0);

    // --- one wide frame paints the sockets, the floor, the ghost and both
    // --- previews, and touches nothing outside the bowl but the HUD
    const { ctx, calls } = mockContext();
    draw(ctx, fresh, wide, 0, false);
    expect(methodCalls(calls, 'setTransform')).toHaveLength(1);
    expect(methodCalls(calls, 'setTransform')[0].args).toEqual([2, 0, 0, 2, 0, 0]);
    expect(calls.filter((c) => c.method === 'fillRect' && c.fillStyle === PALETTE.ground)).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'fillRect' && c.fillStyle === PALETTE.socket)).toHaveLength(147);
    expect(calls.filter(
      (c) => c.method === 'fillRect' && c.fillStyle === PALETTE.glaze[2] && inBoard(c, wide.board),
    )).toHaveLength(9);
    expect(fresh.chips.map((c) => `${c.x},${c.y}`)).toEqual([
      '2,14', '1,15', '2,15', '6,15', '7,15', '3,16', '4,16', '5,16', '6,16',
    ]);

    // The ghost is the only dotted stroke in the frame, one cell at a time.
    const ghost = calls.filter((c) => c.method === 'rect' && c.dash.length > 0);
    expect(ghost).toHaveLength(3);
    expect(ghost.map((c) => cellOf(c, wide.board))).toEqual([[3, 15], [4, 15], [5, 15]]);
    expect(ghost.every((c) => c.strokeStyle === PALETTE.ghost)).toBe(true);

    // Two preview cards, each carrying its own glaze.
    const previews = calls.filter((c) => c.method === 'fillRect' && c.fillStyle === PALETTE.panel);
    expect(previews).toHaveLength(2);
    expect(previews.every((c) => c.args[0] >= wide.previews.x)).toBe(true);

    // --- a slam on the opening well cracks row 15; six ticks in, the seam
    // --- outline has swept half way across the seven-cell span
    let cracked = step(initial({ seed: 1 }), ['slam']);
    for (let i = 0; i < 6; i += 1) cracked = step(cracked);
    expect(cracked.phase).toBe('crack');
    expect(cracked.remaining).toBe(6);
    expect(cracked.marked).toEqual([15]);

    const sweeping = scene(cracked, cracked);
    expect(sweeping.marks).toEqual([{ y: 15, lo: 1, hi: 7, cells: 7 }]);
    const mid = mockContext();
    draw(mid.ctx, sweeping, wide, 0, false);
    const seam = methodCalls(mid.calls, 'rect').filter((c) => c.strokeStyle === PALETTE.gold);
    expect(seam).toHaveLength(1);
    expect(seam[0].args).toEqual([
      wide.board.x + 1 * wide.board.cell,
      wide.board.y + 15 * wide.board.cell,
      wide.board.cell * 7 * 0.5,
      wide.board.cell,
    ]);

    // Reduced motion holds the mark whole instead of sweeping it.
    const still = mockContext();
    draw(still.ctx, sweeping, wide, 0, true);
    const held = methodCalls(still.calls, 'rect').filter((c) => c.strokeStyle === PALETTE.gold);
    expect(held).toHaveLength(1);
    expect(held[0].args).toEqual([
      wide.board.x + 1 * wide.board.cell,
      wide.board.y + 15 * wide.board.cell,
      wide.board.cell * 7,
      wide.board.cell,
    ]);

    // --- two more redraws: the same frame twice over, and the snapshot
    // --- untouched, timer and bytes both
    const settled = Array.from(cracked.board);
    const drawn = calls.length;
    draw(ctx, fresh, wide, 0, false);
    const frame = calls.length - drawn;
    draw(ctx, fresh, wide, 0, false);
    expect(frame).toBeGreaterThan(0);
    expect(calls.length - drawn).toBe(frame * 2);
    expect(cracked.remaining).toBe(6);
    expect(Array.from(cracked.board)).toEqual(settled);
    expect(cracked.marked).toEqual([15]);

    // --- a zero-size host paints nothing at all
    const none = layout(0, 0, 1);
    expect(none.board.cell).toBe(0);
    const blank = mockContext();
    draw(blank.ctx, fresh, none, 0, false);
    expect(blank.calls).toHaveLength(0);

    // --- a host whose canvas hands back no context is skipped, not thrown at
    const canvas = document.createElement('canvas');
    let missing = null;
    try {
      missing = canvas.getContext('2d');
    } catch {
      missing = null;
    }
    expect(() => draw(missing, fresh, wide, 0, false)).not.toThrow();
    expect(() => draw(null, fresh, wide, 0, false)).not.toThrow();
    expect(() => draw({}, fresh, wide, 0, false)).not.toThrow();
  });
});
it('keeps the score and both previews clear of the touch pads', () => {
  const state = initial({ seed: 1 });
  const data = { ...scene(state, state), score: 12345678, best: 23456789 };
  for (const [width, height] of [[300, 200], [320, 213], [360, 240], [540, 360], [600, 400], [960, 640]]) {
    const box = layout(width, height, 1);
    const {ctx, calls} = mockContext();
    draw(ctx, data, box);
    expect(box.previews.height).toBeGreaterThanOrEqual(26);
    const text = methodCalls(calls, 'fillText');
    expect(text.map(c => c.args[0])).toEqual(expect.arrayContaining(['12345678', '23456789']));
    expect(box.hud.y + box.hud.height).toBeLessThanOrEqual(box.pads?.y ?? height);
    for (const {args: [,x,y,max], font} of text) {
      const size = Number(font.match(/(\d+)px/)[1]);
      expect(size).toBeGreaterThanOrEqual(10);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + max).toBeLessThanOrEqual(width);
      expect(y + size).toBeLessThanOrEqual(box.pads?.y ?? height);
    }
    if (box.mode === 'wide') {
      expect(text.map(c => c.args[0])).toContain('NEXT');
      expect(box.hud.x + box.hud.width).toBeLessThan(box.board.x - 4);
      expect(box.previews.x).toBeGreaterThan(box.board.x + box.board.width + 4);
    }
  }
});

describe('Cascade cabinet artwork', () => {
  const state = initial({ seed: 1 });
  function painted(width, height) {
    const { ctx, calls } = mockContext();
    const box = layout(width, height, 2);
    draw(ctx, { ...scene(state, state), chain: 2 }, box);
    return { calls, box };
  }

  it('keeps both banner boxes beyond the painted outer edge of the well on resize', () => {
    const host = document.createElement('div');
    const { ctx, calls } = mockContext();
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const game = create({ container: host, element: host, params: { sound: false } });
    try {
      for (const [width, height] of [[910, 606], [365, 242], [300, 200], [320, 213], [599, 399], [600, 400]]) {
        Object.defineProperties(host, {
          clientWidth: { configurable: true, value: width },
          clientHeight: { configurable: true, value: height },
        });
        calls.length = 0;
        game.resize();
        const frame = calls.find(c => c.method === 'rect' && c.strokeStyle === PALETTE.frame);
        const right = frame.args[0] + frame.args[2] + frame.lineWidth / 2;
        for (const name of ['hint', 'batch']) {
          const { left, width: span } = host.querySelector('.cascade-' + name).style;
          expect(parseFloat(left)).toBeGreaterThan(right);
          expect(parseFloat(span)).toBeGreaterThanOrEqual(52);
          expect(parseFloat(left) + parseFloat(span)).toBeLessThanOrEqual(width);
        }
      }
    } finally {
      game.dispose();
      canvas.mockRestore();
    }
  });

  it('separates adjacent phone sockets in both axes', () => {
    const { calls } = painted(365, 242);
    const sockets = calls.filter(c => c.method === 'fillRect' && c.fillStyle === PALETTE.socket);
    const [x, y, w, h] = sockets[0].args;
    expect(x + w).toBeLessThan(sockets[1].args[0]);
    expect(y + h).toBeLessThan(sockets[9].args[1]);
  });

  it('clips both facets to inset rounded tiles on the board and in both previews', () => {
    for (const [w, h] of [[365, 242], [910, 606]]) {
      const { calls, box } = painted(w, h);
      const tiles = methodCalls(calls, 'roundRect');
      expect(tiles.filter(c => inBoard(c, box.board))).toHaveLength(12);
      expect(tiles.filter(c => inBoard(c, box.previews))).toHaveLength(8);
      expect(tiles.every(c => c.args[4] > 0)).toBe(true);
      const [x, y, size] = tiles[0].args;
      expect(x).toBeGreaterThan(box.board.x + 2 * box.board.cell);
      expect(y).toBeGreaterThan(box.board.y + 14 * box.board.cell);
      expect(size).toBeLessThan(box.board.cell);
      expect(methodCalls(calls, 'clip')).toHaveLength(20);
      for (const alpha of ['0.14', '0.1']) {
        expect(calls.filter(c => c.method === 'fillRect' && c.fillStyle === `rgba(255,255,255,${alpha})`)).toHaveLength(20);
      }
      expect(calls.filter(c => c.method === 'stroke' && c.strokeStyle === PALETTE.grout)).toHaveLength(20);
      expect(calls.filter(c => c.method === 'stroke' && c.strokeStyle === 'rgba(4,5,10,0.45)')).toHaveLength(20);
    }
  });

  it('paints the persistent chain under the right previews and above the pads', () => {
    const { calls, box } = painted(910, 606);
    for (const value of ['CHAIN', '×2']) {
      const { args: [, x, y] } = calls.find(c => c.method === 'fillText' && c.args[0] === value);
      expect(x).toBeGreaterThanOrEqual(box.previews.x);
      expect(y).toBeGreaterThanOrEqual(box.previews.y + box.previews.height);
      expect(y + 22).toBeLessThan(box.height - 112);
    }
  });
});
