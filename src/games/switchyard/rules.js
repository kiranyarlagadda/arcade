/**
 * Switchyard — pure rules: timetables and yard state.
 *
 * No randomness, wall clock, rendering, input, or storage lives here.
 */

/**
 * @typedef {object} Ticket
 * @property {number} id - 1-based position in print order.
 * @property {number} dest - station: 1 = A, 2 = B, 3 = C.
 * @property {number} release - earliest tick the ticket may be admitted.
 * @property {number} due - inclusive last tick for delivery.
 */

/**
 * @typedef {object} Schedule
 * @property {number} ms - milliseconds per tick.
 * @property {Ticket[]} tickets - frozen, ordered by id.
 * @property {number} limit - last playable tick.
 */

/**
 * @typedef {object} State
 * @property {'dusk'|'midnight'|'dawn'} mode - shift in play.
 * @property {number} tick - ticks elapsed so far.
 * @property {(number|null)[]} blocks - occupancy of [Gate, A, B, C].
 * @property {number} outMask - open points: bit 1 = A, bit 2 = B, bit 4 = C.
 * @property {number} launched - tickets dispatched so far.
 * @property {boolean} pending - a dispatch request waits for the gate.
 * @property {number} score
 * @property {number} streak
 * @property {number} delivered
 * @property {number} late
 * @property {number} wrong
 * @property {number} jam - consecutive fully occupied end boards.
 * @property {'misroutes'|'deadlock'|'clear'|'timeout'|null} outcome
 */

const MODES = Object.freeze({
  dusk: Object.freeze({ ms: 2000, slack: 2, letters: 'ACBCABCA' }),
  midnight: Object.freeze({ ms: 1450, slack: 1, letters: 'CBACABBCACBA' }),
  dawn: Object.freeze({ ms: 1100, slack: 0, letters: 'CABBCACBABCCABAC' }),
});

const DESTINATION = Object.freeze({ A: 1, B: 2, C: 3 });

const DUSK_RELEASES = Object.freeze([1, 5, 7, 9, 11, 13, 15, 17]);

/**
 * Frozen timetable for one shift.
 *
 * @param {'dusk'|'midnight'|'dawn'} mode
 * @returns {Schedule}
 */
export function schedule(mode) {
  const row = MODES[mode];
  const tickets = row.letters.split('').map((letter, k) => {
    const dest = DESTINATION[letter];
    const release = mode === 'dusk' ? DUSK_RELEASES[k] : 1 + 2 * k;
    const due = release + dest + 1 + row.slack;
    return Object.freeze({ id: k + 1, dest, release, due });
  });
  let lastDue = 0;
  for (const ticket of tickets) {
    if (ticket.due > lastDue) {
      lastDue = ticket.due;
    }
  }
  return Object.freeze({
    ms: row.ms,
    tickets: Object.freeze(tickets),
    limit: lastDue + 6,
  });
}

/**
 * Fresh empty yard for one shift. Every call returns new containers,
 * so two yards never share a block array or any other mutable state.
 *
 * @param {'dusk'|'midnight'|'dawn'} mode
 * @returns {State}
 */
export function initial(mode) {
  return {
    mode,
    tick: 0,
    blocks: [null, null, null, null],
    outMask: 0,
    launched: 0,
    pending: false,
    score: 0,
    streak: 0,
    delivered: 0,
    late: 0,
    wrong: 0,
    jam: 0,
    outcome: null,
  };
}