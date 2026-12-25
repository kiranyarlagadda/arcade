// @vitest-environment node
import { it, expect } from 'vitest';
import {
  parseRecord,
  formatTime,
  splitDelta,
  medal,
  chooseBest,
  encodePose,
  ghostAt,
  joinsTrail,
} from '../src/games/drift/records.js';
import { newRun, step } from '../src/games/drift/rules.js';
import { GATES, COURSES } from '../src/games/drift/course.js';

/**
 * Serialize a record whose final pose is `lastPose`: splits are 1 through 7
 * plus `ticks`, and every other pose is the zero triple.
 *
 * @param {number} ticks
 * @param {number[]} lastPose
 * @returns {string}
 */
function recordAt(ticks, lastPose) {
  const poses = [];
  for (let i = 0; i <= ticks; i += 1) {
    poses.push(i === ticks ? lastPose : [0, 0, 0]);
  }
  return JSON.stringify({ ticks, splits: [1, 2, 3, 4, 5, 6, 7, ticks], poses });
}

const zeroPoses = [
  [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
  [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
  [0, 0, 0],
];

it('rejects corrupt poses and scores before rounding', () => {
  // Minimum test-only record: ticks 8, splits 1 through 8, nine zero triples.
  const minimum = recordAt(8, [0, 0, 0]);
  const base = parseRecord(minimum);
  expect(base).not.toBeNull();
  expect(base.ticks).toBe(8);
  expect(base.splits).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(base.poses).toHaveLength(9);
  expect(base.poses[0]).toEqual([0, 0, 0]);
  expect(base.poses[8]).toEqual([0, 0, 0]);

  // Only ticks, splits and poses are reconstructed.
  expect(Object.keys(base).sort()).toEqual(['poses', 'splits', 'ticks']);
  const withExtra = JSON.stringify({
    ticks: 8,
    splits: [1, 2, 3, 4, 5, 6, 7, 8],
    poses: zeroPoses,
    coach: 'x',
  });
  expect(parseRecord(withExtra)).toEqual(base);

  // The corner triple sits on every inclusive bound; no plausibility filter applies.
  const corner = parseRecord(recordAt(8, [400000, -400000, 1800]));
  expect(corner).not.toBeNull();
  expect(corner.poses[8]).toEqual([400000, -400000, 1800]);

  // One unit past a bound, a fractional component, or a short array is corrupt.
  expect(parseRecord(recordAt(8, [400001, 0, 0]))).toBeNull();
  expect(parseRecord(recordAt(8, [0, 0, 1801]))).toBeNull();
  expect(parseRecord(recordAt(8, [0, 0, 0.5]))).toBeNull();
  expect(parseRecord(recordAt(8, [0, 0]))).toBeNull();

  // Non-string payloads and oversized strings are rejected before parsing.
  expect(parseRecord(null)).toBeNull();
  expect(parseRecord(undefined)).toBeNull();
  expect(parseRecord(145)).toBeNull();
  expect(parseRecord({ ticks: 8 })).toBeNull();
  const oversized = minimum + ' '.repeat(300001 - minimum.length);
  expect(oversized).toHaveLength(300001);
  expect(parseRecord(oversized)).toBeNull();

  // Truncated JSON is caught and rejected.
  expect(parseRecord(minimum.slice(0, -1))).toBeNull();
  expect(parseRecord('{"ticks":8,"splits":')).toBeNull();

  // Ticks must be a safe integer from 8 through 7200.
  expect(parseRecord(JSON.stringify({ ticks: 7, splits: [1, 2, 3, 4, 5, 6, 7, 8], poses: zeroPoses }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 8.5, splits: [1, 2, 3, 4, 5, 6, 7, 8], poses: zeroPoses }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 7201, splits: [1, 2, 3, 4, 5, 6, 7, 7201], poses: zeroPoses }))).toBeNull();

  // Splits: eight strictly increasing positive safe integers ending at ticks.
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [1, 2, 2, 4, 5, 6, 7, 8], poses: zeroPoses }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [0, 1, 2, 3, 4, 5, 6, 8], poses: zeroPoses }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [1, 2, 3, 4, 5, 6, 7], poses: zeroPoses }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [1, 2, 3, 4, 5, 6, 7.5, 8], poses: zeroPoses }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 9, splits: [1, 2, 3, 4, 5, 6, 7, 8], poses: zeroPoses.concat([[0, 0, 0]]) }))).toBeNull();

  // Poses: exactly ticks + 1 triples, starting at a zero spawn.
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [1, 2, 3, 4, 5, 6, 7, 8] }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [1, 2, 3, 4, 5, 6, 7, 8], poses: zeroPoses.slice(1) }))).toBeNull();
  expect(parseRecord(JSON.stringify({
    ticks: 8,
    splits: [1, 2, 3, 4, 5, 6, 7, 8],
    poses: [[100, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  }))).toBeNull();
  expect(parseRecord(JSON.stringify({
    ticks: 8,
    splits: [1, 2, 3, 4, 5, 6, 7, 8],
    poses: [[0, 0, 1], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  }))).toBeNull();
  expect(parseRecord(JSON.stringify({ ticks: 8, splits: [1, 2, 3, 4, 5, 6, 7, 8], poses: zeroPoses.concat([[0, 0, 0]]) }))).toBeNull();

  // A 1650-tick record carrying only 1650 poses fails validation.
  const shortRun = [];
  for (let i = 0; i < 1650; i += 1) shortRun.push([0, 0, 0]);
  expect(parseRecord(JSON.stringify({ ticks: 1650, splits: [1, 2, 3, 4, 5, 6, 7, 1650], poses: shortRun }))).toBeNull();

  // Clock formatting rounds 1000*ticks/60 once and pads m:ss.mmm.
  expect(formatTime(145)).toBe('0:02.417');
  expect(formatTime(7200)).toBe('2:00.000');
  expect(formatTime(8)).toBe('0:00.133');

  // Split deltas score the tick gap before rounding.
  expect(splitDelta(146, 145)).toBe(17);
  expect(splitDelta(145, 146)).toBe(-17);

  // Needle and wide limits compare inclusively.
  expect(medal(1650, 'needle')).toBe('gold');
  expect(medal(1651, 'needle')).toBe('silver');
  expect(medal(1860, 'needle')).toBe('silver');
  expect(medal(1861, 'needle')).toBe('bronze');
  expect(medal(1800, 'wide')).toBe('gold');
  expect(medal(1801, 'wide')).toBe('silver');
  expect(medal(2160, 'wide')).toBe('silver');
  expect(medal(2161, 'wide')).toBe('bronze');

  // Only completed runs supply candidates.
  const best = parseRecord(recordAt(145, [0, 0, 0]));
  expect(best).not.toBeNull();
  expect(chooseBest(best, null)).toBe(best);

  // An equal eight-tick challenger with a different final pose retains old identity.
  const oldEight = parseRecord(recordAt(8, [0, 0, 0]));
  const equalChallenger = parseRecord(recordAt(8, [12345, -678, 90]));
  expect(oldEight).not.toBeNull();
  expect(equalChallenger).not.toBeNull();
  expect(chooseBest(oldEight, equalChallenger)).toBe(oldEight);

  // Slower keeps the old reference, strictly faster replaces it, first is accepted.
  expect(chooseBest(best, parseRecord(recordAt(146, [0, 0, 0])))).toBe(best);
  const faster = parseRecord(recordAt(144, [0, 0, 0]));
  expect(faster).not.toBeNull();
  expect(chooseBest(best, faster)).toBe(faster);
  expect(chooseBest(null, faster)).toBe(faster);
});

it('replays all eight needle splits from unrounded steering', () => {
  const needle = COURSES.needle;

  /**
   * One full needle replay from spawn. Each tick aims at the owed gate
   * centre: the bearing comes from atan2 in degrees, the bearing-minus-
   * heading error reduces into [-180, 180) with repeated ±360, and the
   * unrounded run state feeds the next tick. Quantised poses are only
   * ever recorded, never fed back into a step.
   *
   * @returns {{ run: import('../src/games/drift/rules.js').Run, poses: number[][] }}
   */
  const replay = () => {
    let run = newRun();
    const poses = [encodePose(run)];
    for (let i = 0; i < 7200 && run.outcome === 'live'; i += 1) {
      const gate = GATES[run.next];
      const bearing = (Math.atan2(gate.y - run.y, gate.x - run.x) * 180) / Math.PI;
      let error = bearing - run.h;
      while (error >= 180) error -= 360;
      while (error < -180) error += 360;
      run = step(run, {
        left: error < -1,
        right: error > 1,
        slide: Math.abs(error) > 45,
        recover: false,
      }, needle);
      poses.push(encodePose(run));
    }
    return { run, poses };
  };

  const first = replay();
  expect(first.run.ticks).toBe(1638);
  expect(first.run.outcome).toBe('finish');
  expect(first.run.splits).toEqual([145, 325, 545, 748, 991, 1211, 1396, 1638]);
  expect(medal(first.run.ticks, 'needle')).toBe('gold');
  expect(formatTime(first.run.ticks)).toBe('0:27.300');
  expect(first.poses).toHaveLength(1639);

  // The record round-trips through JSON without losing a literal.
  const record = { ticks: first.run.ticks, splits: first.run.splits, poses: first.poses };
  const roundtripped = JSON.parse(JSON.stringify(record));
  expect(roundtripped).toEqual(record);
  expect(ghostAt(roundtripped, 145)).toEqual({ x: 60.25, y: 0, h: 0 });
  expect(roundtripped.poses[1638]).toEqual([-24041, 2000, 1780]);
  expect(ghostAt(roundtripped, 1639)).toBeNull();

  // A repeated replay is deterministic: identical poses, run for run.
  const second = replay();
  expect(second.poses).toEqual(first.poses);

  // DRIFT-04 recovery replants at the gate 2 centre facing gate 3.
  const recovered = step(
    { ...newRun(), ticks: 400, x: 190, y: 120, next: 2, splits: [145, 325] },
    { left: false, right: false, slide: false, recover: true },
    needle,
  );
  expect(recovered.ticks).toBe(401);
  expect(recovered.x).toBe(150);
  expect(recovered.y).toBe(0);
  expect(recovered.h).toBeCloseTo(70.709953781, 8);
  expect(encodePose(recovered)).toEqual([15000, 0, 707]);

  // Trails join across 0.55 metres and break over it: the recovery jump fails.
  expect(joinsTrail([0, 0, 0], [55, 0, 0])).toBe(true);
  expect(joinsTrail([19000, 12000, 0], [15000, 0, 707])).toBe(false);

  // Encoding normalises negative zero to plain zero in every slot.
  const nearZero = encodePose({ x: -0.004, y: -0.004, h: -0.004 });
  expect(nearZero).toEqual([0, 0, 0]);
  expect(Object.is(nearZero[0], 0)).toBe(true);
  expect(Object.is(nearZero[1], 0)).toBe(true);
  expect(Object.is(nearZero[2], 0)).toBe(true);
});