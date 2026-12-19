/**
 * Dusk Drift personal best persistence: per-instance session memory indexed
 * by course, backed by window.localStorage under `arcade:drift:v1:<course>`.
 *
 * Records crossing the boundary are immutable copies, so a launch snapshot
 * never changes underneath the racer and a stored record never aliases the
 * caller's live pose arrays. A denied, absent or failing storage keeps the
 * faster record in memory and flags the course session-only until a write
 * persists it. Unrelated keys are never read, written or cleared.
 */

import { chooseBest, parseRecord } from './records.js';

/** Storage key prefix. The version bumps whenever record rules change. */
const KEY_PREFIX = 'arcade:drift:v1:';

/**
 * @typedef {import('./records.js').Record} Record
 */

/**
 * Session state for one course: the retained record plus the flag that
 * keeps "Session only" visible until the record is persisted.
 *
 * @typedef {object} SessionSlot
 * @property {Record|null} record The fastest record this store instance holds.
 * @property {boolean} sessionOnly True when that record is not on disk.
 */

/**
 * @typedef {object} DriftStore
 * @property {(course: string) => { best: Record | null, sessionOnly: boolean }} read
 *   Choose the faster of the parsed disk record and the session memory.
 * @property {(course: string, candidate: Record) => void} save
 *   Replace the best only with a strictly faster whole record.
 */

/**
 * Evaluate window.localStorage without letting a denied or missing storage
 * escape. Even the property evaluation itself is wrapped, so a getter that
 * throws reads as absent storage rather than crashing the racer.
 *
 * @returns {{ getItem(key: string): string | null, setItem(key: string, value: string): void } | null}
 */
function storage() {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Storage key for one course.
 *
 * @param {string} course
 * @returns {string}
 */
function keyFor(course) {
  return `${KEY_PREFIX}${course}`;
}

/**
 * Deep-copy a record into frozen triples so records stay immutable: saving
 * a new best never mutates a record a caller already holds as a snapshot.
 *
 * @param {Record} record
 * @returns {Record}
 */
function freezeCopy(record) {
  const clone = {
    ticks: record.ticks,
    splits: record.splits.slice(),
    poses: record.poses.map((pose) => [pose[0], pose[1], pose[2]]),
  };
  for (const pose of clone.poses) Object.freeze(pose);
  Object.freeze(clone.splits);
  Object.freeze(clone.poses);
  return Object.freeze(clone);
}

/**
 * Parse the disk copy of one course. Storage access and read failures both
 * read as absent storage; malformed payloads are rejected by parseRecord.
 *
 * @param {string} key
 * @returns {Record|null}
 */
function readDisk(key) {
  const ls = storage();
  try {
    return ls === null ? null : parseRecord(ls.getItem(key));
  } catch {
    return null;
  }
}

/**
 * Create a personal-best store. Memory is per instance and indexed by
 * course, so the session ghost survives in-game restarts while a fresh
 * store falls back to whatever the disk holds.
 *
 * @returns {DriftStore}
 */
export function createStore() {
  /** @type {Map<string, SessionSlot>} */
  const memory = new Map();

  return {
    /**
     * Choose the faster of the parsed disk record and the session memory,
     * and report whether the result lives only in this session.
     *
     * @param {string} course
     * @returns {{ best: Record | null, sessionOnly: boolean }}
     */
    read(course) {
      const slot = memory.get(course);
      const remembered = slot === undefined ? null : slot.record;
      const best = chooseBest(readDisk(keyFor(course)), remembered);
      // Derive the flag from the winning record, not the slot: a disk line
      // that outruns the session ghost is already persisted, so session
      // only belongs to a memory record that wins while unpersisted.
      const sessionOnly = slot !== undefined && best === remembered && slot.sessionOnly;
      return { best, sessionOnly };
    },

    /**
     * Recheck the current best, retain ties and slower records, and replace
     * the whole record in memory before attempting the write. A write that
     * throws — or storage that cannot even be reached — keeps the faster
     * memory and flags the course session-only until it persists.
     *
     * @param {string} course
     * @param {Record} candidate
     */
    save(course, candidate) {
      const key = keyFor(course);
      const slot = memory.get(course);
      const current = chooseBest(readDisk(key), slot === undefined ? null : slot.record);
      const best = chooseBest(current, candidate);
      if (best === current) return;

      const next = { record: freezeCopy(candidate), sessionOnly: false };
      memory.set(course, next);
      const ls = storage();
      if (ls === null) {
        next.sessionOnly = true;
        return;
      }
      try {
        ls.setItem(key, JSON.stringify(next.record));
      } catch {
        next.sessionOnly = true;
      }
    },
  };
}