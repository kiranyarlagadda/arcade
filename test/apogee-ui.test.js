import { describe, expect, it } from 'vitest';
import { initial, step } from '../src/games/apogee/rules.js';
import { draw, layout, scene } from '../src/games/apogee/render.js';

// Literal drivers, mirroring the rules test conventions: wait runs n
// unpressed steps; a release spends one separate step at f=0 and then the
// flight settles over sixty more unpressed steps.
const wait = (s, n) => {
  let out = s;
  for (let i = 0; i < n; i += 1) {
    out = step(out, false);
  }
  return out;
};

// A minimal recording canvas context: every operation draw may issue is a
// no-op, and fillText arguments are captured so the test can assert on the
// literal HUD strings the frame shows.
const recordingCtx = () => {
  const texts = [];
  return {
    texts,
    setTransform() {},
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    closePath() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    translate() {},
    rotate() {},
    scale() {},
    rect() {},
    clip() {},
    strokeRect() {},
    fillText(text) {
      texts.push(String(text));
    },
    strokeText() {},
    measureText() {
      return { width: 0 };
    },
  };
};

describe('apogee ui', () => {
  it('letterboxes the loaded courier and renders results without a thirteenth leg', () => {
    // --- Letterbox geometry, stated literally. ---
    // layout(360,320,3): DPR caps at 2, so the backing store is 720x640;
    // scale is min(360/720, 320/480) = 0.5; the 720x480 logical frame fits
    // 360x240 CSS px and centres with offsets (0,40); 360 < 480 is compact.
    const box = layout(360, 320, 3);
    expect(box).not.toBeNull();
    expect(box.backing).toEqual({ width: 720, height: 640 });
    expect(box.scale).toBe(0.5);
    expect(box.offsetX).toBe(0);
    expect(box.offsetY).toBe(40);
    expect(box.compact).toBe(true);

    // Zero dimensions yield no layout at all.
    expect(layout(0, 320, 2)).toBeNull();
    expect(layout(360, 0, 2)).toBeNull();

    // --- West AB centre flight, f=30, loaded. ---
    // Start press winds leg 0 to age 0, ninety unpressed steps reach the
    // tangent (k = 0), the release consumes one step at f=0, and thirty more
    // steps sample the saddle at f=30.
    let flight = step(initial(), true);
    expect(flight.phase).toBe('orbit');
    expect(flight.leg).toBe(0);
    expect(flight.age).toBe(0);
    flight = wait(flight, 90);
    expect(flight.age).toBe(90);
    flight = step(flight, true);
    expect(flight.phase).toBe('flight');
    expect(flight.k).toBe(0);
    expect(flight.f).toBe(0);
    flight = wait(flight, 30);
    expect(flight.phase).toBe('flight');
    expect(flight.f).toBe(30);
    expect(flight.loaded).toBe(true);
    expect(flight.leg).toBe(0);

    // The loaded frame: courier at the saddle crest, logical (360,160).
    const loaded = scene(flight, false, true);
    expect(loaded.courier).not.toBeNull();
    expect(loaded.courier.x).toBeCloseTo(360, 6);
    expect(loaded.courier.y).toBeCloseTo(160, 6);
    // CSS (180,120) and backing (360,240) for the same logical point.
    const css = box.toCss(loaded.courier.x, loaded.courier.y);
    expect(css.x).toBeCloseTo(180, 6);
    expect(css.y).toBeCloseTo(120, 6);
    const backing = box.toBacking(loaded.courier.x, loaded.courier.y);
    expect(backing.x).toBeCloseTo(360, 6);
    expect(backing.y).toBeCloseTo(240, 6);
    // The tied parcel rides in the saddle now: zero loose parcels.
    expect(loaded.parcels).toEqual([]);
    // A moving courier leaves a trail; reduced motion strips it.
    expect(loaded.trail.length).toBeGreaterThan(0);

    // --- Toggle reduced motion: same coordinates, no trail. ---
    const calm = scene(flight, true, true);
    expect(calm.courier.x).toBeCloseTo(360, 6);
    expect(calm.courier.y).toBeCloseTo(160, 6);
    expect(calm.trail).toEqual([]);

    // --- Drawing twice cannot advance f. ---
    const ctx = recordingCtx();
    draw(ctx, box, loaded);
    draw(ctx, box, loaded);
    expect(flight.f).toBe(30);
    expect(flight.phase).toBe('flight');
    expect(flight.loaded).toBe(true);
    expect(flight.score).toBe(0);
    // A null context is harmless.
    expect(() => draw(null, box, loaded)).not.toThrow();

    // --- Leg 12 results: 12/12 and 2750, without a thirteenth leg. ---
    // The perfect shift: three laps of four transfers wound to each lap's
    // tangent (waits 90, 75, 60), each release followed by sixty settling
    // steps. Every launch freezes k at zero, so the shift banks the flat
    // fare plus the full precision tip twelve times over.
    let shift = step(initial(), true);
    const lapWaits = [90, 75, 60];
    for (let lap = 0; lap < 3; lap += 1) {
      for (let leg = 0; leg < 4; leg += 1) {
        shift = wait(shift, lapWaits[lap]);
        shift = step(shift, true);
        shift = wait(shift, 60);
      }
    }
    expect(shift.phase).toBe('results');
    expect(shift.leg).toBe(12);
    expect(shift.score).toBe(2750);
    expect(shift.chain).toBe(12);
    expect(shift.longest).toBe(12);
    expect(shift.misses).toBe(0);
    expect(shift.seals).toBe(3);
    expect(shift.receipt).toBe('PAID 250');

    // The results frame branches before any route lookup: leg 12 has no
    // geometry, and drawing must not throw or invent a thirteenth leg.
    const results = scene(shift, false, false);
    expect(results.legView).toBeNull();
    expect(results.hud.progress).toBe('12/12');
    expect(results.hud.score).toBe('2750');
    expect(results.courier).toBeNull();
    expect(results.parcels).toEqual([]);

    const resultsCtx = recordingCtx();
    expect(() => draw(resultsCtx, box, results)).not.toThrow();
    expect(resultsCtx.texts).toContain('12/12');
    expect(resultsCtx.texts).toContain('2750');
    // A second draw of the results frame is equally harmless.
    expect(() => draw(resultsCtx, box, results)).not.toThrow();
    expect(shift.f).toBe(0);
    expect(shift.score).toBe(2750);
  });
});