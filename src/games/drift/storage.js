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

import { parseRecord } from './records.js';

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

/** @returns {DriftStore} */
export function createStore() {
  /** @type {Map<string, SessionSlot>} */
  const memory = new Map();

  // Only a successful comparison permits a write. An unreadable key
  // could hold a faster run than anything this mount has seen.
  function sync(course, candidate = null) {
    const key = KEY_PREFIX + course;
    let slot = memory.get(course);
    let storage;
    try {
      const source = window.localStorage;
      const disk = parseRecord(source.getItem(key));
      if (disk && (!slot || disk.ticks <= slot.record.ticks)) {
        slot = { record: freezeCopy(disk), sessionOnly: false };
        memory.set(course, slot);
      }
      storage = source;
    } catch {
      // Keep the last known winner in memory.
    }
    if (candidate && (!slot || candidate.ticks < slot.record.ticks)) {
      slot = { record: freezeCopy(candidate), sessionOnly: true };
      memory.set(course, slot);
      if (storage) {
        try {
          storage.setItem(key, JSON.stringify(slot.record));
          slot.sessionOnly = false;
        } catch {
          // Retain the session record on quota or permission failures.
        }
      }
    }
    return { best: slot?.record ?? null, sessionOnly: slot?.sessionOnly ?? false };
  }

  return { read: course => sync(course), save: sync };
}
