/**
 * Dusk Drift record boundary: validation, formatting, comparison and
 * ghost pose encoding.
 *
 * Pure module with no browser globals. Only completed runs produce record
 * candidates; malformed, oversized or non-string payloads are rejected as
 * null before any parsing happens.
 */

import { COURSES } from './course.js';

/** Longest serialized record accepted, checked before JSON.parse. */
const MAX_RECORD_CHARS = 300000;

/** Shortest and longest completed-run tick counts, both inclusive. */
const MIN_TICKS = 8;
const MAX_TICKS = 7200;

/** One split per survey gate. */
const SPLIT_COUNT = 8;

/** Inclusive absolute bounds per pose component: x, y, heading. */
const POSE_BOUNDS = [400000, 400000, 1800];

/**
 * @typedef {object} Record
 * @property {number} ticks Running ticks of the completed run.
 * @property {number[]} splits Tick of each gate pass, strictly increasing, ending at ticks.
 * @property {number[][]} poses One [x, y, heading] triple per tick plus spawn; spawn is [0, 0, 0].
 */

/**
 * @param {unknown} pose
 * @returns {boolean}
 */
function isPose(pose) {
  if (!Array.isArray(pose) || pose.length !== 3) return false;
  for (let i = 0; i < 3; i += 1) {
    const value = pose[i];
    if (!Number.isSafeInteger(value) || Math.abs(value) > POSE_BOUNDS[i]) return false;
  }
  return true;
}

/**
 * Parse a serialized record, rejecting anything malformed.
 * @param {unknown} raw
 * @returns {Record|null}
 */
export function parseRecord(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_RECORD_CHARS) return null;

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;

  const { ticks, splits, poses } = data;
  if (!Number.isSafeInteger(ticks) || ticks < MIN_TICKS || ticks > MAX_TICKS) return null;

  if (!Array.isArray(splits) || splits.length !== SPLIT_COUNT) return null;
  let previous = 0;
  for (const split of splits) {
    if (!Number.isSafeInteger(split) || split <= 0 || split <= previous) return null;
    previous = split;
  }
  if (previous !== ticks) return null;

  if (!Array.isArray(poses) || poses.length !== ticks + 1) return null;
  const spawn = poses[0];
  if (!Array.isArray(spawn) || spawn.length !== 3 || spawn[0] !== 0 || spawn[1] !== 0 || spawn[2] !== 0) return null;
  for (const pose of poses) {
    if (!isPose(pose)) return null;
  }

  return {
    ticks,
    splits: splits.slice(),
    poses: poses.map((pose) => [pose[0], pose[1], pose[2]]),
  };
}

/**
 * Format running ticks as m:ss.mmm, rounding 1000*ticks/60 exactly once.
 * @param {number} ticks
 * @returns {string}
 */
export function formatTime(ticks) {
  const ms = Math.round((1000 * ticks) / 60);
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor(ms / 1000) % 60;
  const millis = ms % 1000;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Signed millisecond gap between two split ticks, rounded once after subtraction.
 * @param {number} current Current split tick.
 * @param {number} prior Prior split tick.
 * @returns {number}
 */
export function splitDelta(current, prior) {
  return Math.round((1000 * (current - prior)) / 60);
}

/**
 * Resolve the medal for a completed run on a named course. Limits compare inclusively.
 * @param {number} ticks Elapsed running ticks.
 * @param {string} course Course identifier.
 * @returns {'gold'|'silver'|'bronze'}
 */
export function medal(ticks, course) {
  const limits = COURSES[course];
  if (ticks <= limits.gold) return 'gold';
  if (ticks <= limits.silver) return 'silver';
  return 'bronze';
}

/**
 * Keep the better line: a missing candidate (unfinished run) or an equal or
 * slower record retains the old reference; a strictly faster record replaces it.
 * @param {Record|null} old
 * @param {Record|null} candidate
 * @returns {Record|null}
 */
export function chooseBest(old, candidate) {
  if (candidate === null || candidate === undefined) return old ?? null;
  if (old === null || old === undefined) return candidate;
  return candidate.ticks < old.ticks ? candidate : old;
}

/**
 * Quantise a live pose into the stored integer triple: centimetres for
 * position, tenths of a degree for heading. Negative zero is normalised
 * to plain zero so no slot serialises as "-0". Quantised poses belong
 * to records and ghosts only; never feed them back into a step.
 *
 * @param {{ x: number, y: number, h: number }} run Any state carrying a pose.
 * @returns {[number, number, number]} The integer triple.
 */
export function encodePose(run) {
  const quantise = (value, scale) => {
    const rounded = Math.round(value * scale);
    return rounded === 0 ? 0 : rounded;
  };
  return [quantise(run.x, 100), quantise(run.y, 100), quantise(run.h, 10)];
}

/**
 * Decode the pose stored at one exact tick of a record. An absent or
 * out-of-range index comes back as null.
 *
 * @param {Record|null} record A parsed record.
 * @param {number} tick The exact tick index.
 * @returns {{ x: number, y: number, h: number }|null} The decoded pose.
 */
export function ghostAt(record, tick) {
  if (record === null || record === undefined || !Array.isArray(record.poses)) return null;
  const pose = record.poses[tick];
  if (!Array.isArray(pose) || pose.length !== 3) return null;
  return { x: pose[0] / 100, y: pose[1] / 100, h: pose[2] / 10 };
}

/**
 * Decide whether two consecutive poses may stay connected by one trail.
 * Distance is measured between the decoded positions in metres; a gap
 * over 0.55 — a recovery replant above all — breaks the connection.
 *
 * @param {[number, number, number]} previous The encoded pose before the gap.
 * @param {[number, number, number]} current The encoded pose after the gap.
 * @returns {boolean} True when the trail may join the two poses.
 */
export function joinsTrail(previous, current) {
  const dx = previous[0] / 100 - current[0] / 100;
  const dy = previous[1] / 100 - current[1] / 100;
  return Math.sqrt(dx * dx + dy * dy) <= 0.55;
}