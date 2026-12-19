import { it, expect, vi, afterEach } from 'vitest';
import { createStore } from '../src/games/drift/storage.js';

/**
 * Structurally valid storage record: seven initial splits 1 through 7, then
 * the final tick, and ticks + 1 triples starting from the zero spawn. Every
 * pose is the zero triple except the final one, which `lastPose` states so
 * a tie can carry a visibly different line.
 *
 * @param {number} ticks Run length in ticks.
 * @param {number[]} lastPose Final [x, y, heading] triple.
 * @returns {{ ticks: number, splits: number[], poses: number[][] }}
 */
function makeRecord(ticks, lastPose) {
  const poses = [];
  for (let i = 0; i <= ticks; i += 1) {
    poses.push(i === ticks ? lastPose : [0, 0, 0]);
  }
  return { ticks, splits: [1, 2, 3, 4, 5, 6, 7, ticks], poses };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('keeps a faster session ghost through denied storage', () => {
  // Capture the original property descriptor before the stand-in replaces
  // it, so the test can restore the environment afterwards instead of
  // leaking its storage stub into later tests.
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
  // happy-dom ships no window.localStorage: install the stand-in first so
  // the store and the test share one disk.
  const disk = new Map();
  const standIn = {
    getItem: (key) => (disk.has(key) ? disk.get(key) : null),
    setItem: (key, value) => {
      disk.set(key, String(value));
    },
    removeItem: (key) => {
      disk.delete(key);
    },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, get: () => standIn });

  try {
    const store = createStore();

    // Seed wide at 1800 ticks; needle stays empty.
    store.save('wide', makeRecord(1800, [0, 0, 0]));
    const snapshot = store.read('wide').best;
    expect(snapshot).not.toBeNull();
    expect(snapshot.ticks).toBe(1800);
    expect(snapshot).toEqual(makeRecord(1800, [0, 0, 0]));
    expect(store.read('needle').best).toBeNull();

    // Force every write to throw from here on.
    const setItem = vi.spyOn(standIn, 'setItem').mockImplementation(() => {
      throw new Error('storage denied');
    });

    // A faster candidate survives the denied write; the tie with a different
    // final pose and the slower record never reach setItem again.
    store.save('wide', makeRecord(1700, [0, 0, 0]));
    store.save('wide', makeRecord(1700, [12345, -678, 90]));
    store.save('wide', makeRecord(1801, [0, 0, 0]));
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem.mock.calls[0][0]).toBe('arcade:drift:v1:wide');
    expect(JSON.parse(setItem.mock.calls[0][1])).toEqual(makeRecord(1700, [0, 0, 0]));

    const denied = store.read('wide');
    expect(denied.best.ticks).toBe(1700);
    expect(denied.best.splits).toEqual([1, 2, 3, 4, 5, 6, 7, 1700]);
    expect(denied.best.poses[1700]).toEqual([0, 0, 0]);
    expect(denied.best).toEqual(makeRecord(1700, [0, 0, 0]));
    expect(denied.sessionOnly).toBe(true);
    // The launch snapshot is immutable and needle stays untouched.
    expect(snapshot.ticks).toBe(1800);
    expect(store.read('needle').best).toBeNull();

    // Restore writes: the faster record persists whole and the flag clears.
    setItem.mockRestore();
    store.save('wide', makeRecord(1699, [0, 0, 0]));
    const persisted = store.read('wide');
    expect(persisted.best.ticks).toBe(1699);
    expect(persisted.sessionOnly).toBe(false);

    const fresh = createStore();
    const reloaded = fresh.read('wide');
    expect(reloaded.best.ticks).toBe(1699);
    expect(reloaded.sessionOnly).toBe(false);
    expect(reloaded.best).toEqual(makeRecord(1699, [0, 0, 0]));

    // A storage getter that throws: reads survive and the record still
    // comes back from memory, flagged session only.
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('storage denied');
      },
    });
    const deniedStore = createStore();
    expect(deniedStore.read('needle').best).toBeNull();
    deniedStore.save('needle', makeRecord(1650, [0, 0, 0]));
    const memoryOnly = deniedStore.read('needle');
    expect(memoryOnly.best.ticks).toBe(1650);
    expect(memoryOnly.sessionOnly).toBe(true);
    expect(memoryOnly.best).toEqual(makeRecord(1650, [0, 0, 0]));
  } finally {
    // Restore the original descriptor so the stand-in never leaks into later
    // tests. happy-dom exposes no window.localStorage, so the captured
    // descriptor is normally undefined and deleting the property undoes the
    // install; if an environment did ship one, redefine it verbatim.
    if (originalDescriptor === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', originalDescriptor);
    }
  }
});

it('clears the session-only flag once the disk holds the faster ghost', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
  // This test owns its stand-in and disk so it never leans on a key or a
  // session-memory entry another test wrote.
  const disk = new Map();
  const standIn = {
    getItem: (key) => (disk.has(key) ? disk.get(key) : null),
    setItem: (key, value) => {
      disk.set(key, String(value));
    },
    removeItem: (key) => {
      disk.delete(key);
    },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, get: () => standIn });

  try {
    const store = createStore();
    store.save('wide', makeRecord(1800, [0, 0, 0]));

    // A denied write keeps the faster 1700 record in memory, session only.
    const setItem = vi.spyOn(standIn, 'setItem').mockImplementation(() => {
      throw new Error('storage denied');
    });
    store.save('wide', makeRecord(1700, [0, 0, 0]));
    const denied = store.read('wide');
    expect(denied.best.ticks).toBe(1700);
    expect(denied.sessionOnly).toBe(true);

    // The disk later holds a faster record: another store on the same
    // stand-in persists 1600 ticks once writes are allowed again.
    setItem.mockRestore();
    const other = createStore();
    other.save('wide', makeRecord(1600, [0, 0, 0]));
    expect(JSON.parse(disk.get('arcade:drift:v1:wide')).ticks).toBe(1600);

    // The faster disk line wins, and the winning record is the persisted
    // one, so the session-only flag must not ride along from the denied
    // memory slot.
    const recovered = store.read('wide');
    expect(recovered.best.ticks).toBe(1600);
    expect(recovered.best).toEqual(makeRecord(1600, [0, 0, 0]));
    expect(recovered.sessionOnly).toBe(false);
  } finally {
    if (originalDescriptor === undefined) {
      delete window.localStorage;
    } else {
      Object.defineProperty(window, 'localStorage', originalDescriptor);
    }
  }
});
it('retains the mounted best and never writes blind, even on a cold read failure', () => {
  let disk = JSON.stringify(makeRecord(1600, [0, 0, 0]));
  let blocked = false;
  const setItem = vi.fn((_, value) => { disk = value; });
  vi.stubGlobal('localStorage', {
    getItem() {
      if (blocked) throw Error('read denied');
      return disk;
    },
    setItem,
  });
  try {
    const store = createStore();
    expect(store.read('wide').best.ticks).toBe(1600);
    blocked = true;
    store.save('wide', makeRecord(1800, [0, 0, 0]));
    expect(store.read('wide').best.ticks).toBe(1600);
    const cold = createStore();
    cold.save('wide', makeRecord(1700, [0, 0, 0]));
    expect(cold.read('wide').sessionOnly).toBe(true);
    store.save('wide', makeRecord(1550, [0, 0, 0]));
    expect(setItem).not.toHaveBeenCalled();
    blocked = false;
    expect(cold.read('wide').best.ticks).toBe(1600);
    expect(store.read('wide').best.ticks).toBe(1550);
    expect(store.read('wide').sessionOnly).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
