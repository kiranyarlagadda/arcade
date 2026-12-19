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

/**
 * The oldest unlaunched ticket is eligible once its release falls within
 * the tick being planned. Dispatch never searches by destination.
 *
 * @param {State} state
 * @param {number} tick - the pre-step tick.
 * @returns {boolean}
 */
function eligible(state, tick) {
  const head = schedule(state.mode).tickets[state.launched];
  return head !== undefined && head.release <= tick + 1;
}

/**
 * One input against a yard. Point presses toggle the matching bit of
 * outMask even while a train occupies that point. Dispatch toggles the
 * single pending request for the oldest unlaunched ticket, but only when
 * that ticket releases by the next tick. Unknown actions and terminal
 * states return the same state. Nothing else is touched: no train moves,
 * no ticket is consumed, and time never advances.
 *
 * @param {State} state
 * @param {string} action - 'dispatch', 'A', 'B', or 'C'.
 * @returns {State}
 */
export function command(state, action) {
  if (state.outcome !== null) {
    return state;
  }
  if (action === 'dispatch') {
    return eligible(state, state.tick) ? { ...state, pending: !state.pending } : state;
  }
  let bit = 0;
  if (action === 'A') {
    bit = 1;
  } else if (action === 'B') {
    bit = 2;
  } else if (action === 'C') {
    bit = 4;
  } else {
    return state;
  }
  return { ...state, outMask: state.outMask ^ bit };
}

/**
 * Route every train against the occupancy the yard held before the step.
 * A train sitting at an open point (A, B, or C) leaves through it and is
 * reported in the exits list; every other train advances one block
 * clockwise, but only into a block the OLD occupancy left empty. Nothing
 * moves twice, a full board never rotates, and no train follows another
 * into a freshly vacated block.
 *
 * @param {State} s
 * @returns {{ blocks: (number|null)[], exits: Array<[number, number]> }}
 */
function route(s) {
  const old = s.blocks;
  const next = [null, null, null, null];
  const exits = [];
  for (let i = 0; i < 4; i += 1) {
    const id = old[i];
    if (id === null) {
      continue;
    }
    if (i > 0 && (s.outMask & (1 << (i - 1))) !== 0) {
      exits.push([i, id]);
      continue;
    }
    const j = (i + 1) % 4;
    next[old[j] === null ? j : i] = id;
  }
  return { blocks: next, exits };
}

/**
 * Settle one ticket leaving through an open point. A ticket at the wrong
 * station counts as wrong, resets the streak, and costs 75 points with
 * the score floored at zero immediately; settlement never stops early,
 * so a tick with a second wrong exit still finishes. A ticket at its
 * destination is delivered: late tickets (r = due − tick negative) count
 * late, reset the streak, and pay max(10, 60 + 10r), while on-time
 * tickets pay 100 + 5r + 10 × min(5, the streak before this settlement)
 * and then climb the streak, which itself is never capped.
 *
 * @param {State} draft - the fresh draft; only it is mutated.
 * @param {number} station - the exit's block index, 1 = A, 2 = B, 3 = C.
 * @param {number} id - the 1-based ticket leaving.
 */
function settle(draft, station, id) {
  const ticket = schedule(draft.mode).tickets[id - 1];
  if (station !== ticket.dest) {
    draft.wrong += 1;
    draft.streak = 0;
    draft.score = Math.max(0, draft.score - 75);
    return;
  }
  draft.delivered += 1;
  const r = ticket.due - draft.tick;
  if (r < 0) {
    draft.late += 1;
    draft.streak = 0;
    draft.score += Math.max(10, 60 + 10 * r);
  } else {
    draft.score += 100 + 5 * r + 10 * Math.min(5, draft.streak);
    draft.streak += 1;
  }
}

/**
 * Admit one pending train into an empty gate. Routing runs first, so a
 * train arriving from C claims the gate before any admission, and the
 * request only fires once the oldest unlaunched ticket has released.
 *
 * @param {State} draft
 */
function admit(draft) {
  if (!draft.pending || draft.blocks[0] !== null) {
    return;
  }
  const head = schedule(draft.mode).tickets[draft.launched];
  if (head === undefined || head.release > draft.tick) {
    return;
  }
  draft.blocks[0] = draft.launched + 1;
  draft.launched += 1;
  draft.pending = false;
}

/**
 * Close one tick against the board as it stands after admission. Jam
 * counts consecutive fully occupied end boards, the filling tick
 * included, and the first applicable reason is assigned exactly once:
 * misroutes at two wrong exits, deadlock at three jammed boards, clear
 * once delivered plus wrong equals the timetable length (one error is
 * tolerated), and timeout at the last playable tick.
 *
 * @param {State} draft - the fresh draft; only it is mutated.
 * @returns {State} the same draft.
 */
function finishTick(draft) {
  draft.jam = draft.blocks.every((id) => id !== null) ? draft.jam + 1 : 0;
  const sheet = schedule(draft.mode);
  if (draft.wrong >= 2) {
    draft.outcome = 'misroutes';
  } else if (draft.jam >= 3) {
    draft.outcome = 'deadlock';
  } else if (draft.delivered + draft.wrong === sheet.tickets.length) {
    draft.outcome = 'clear';
  } else if (draft.tick >= sheet.limit) {
    draft.outcome = 'timeout';
  }
  return draft;
}

/**
 * Advance the yard one tick. Trains move against the pre-step occupancy,
 * every train collected through an open point settles in A, B, C order,
 * and only then may one pending train claim an empty gate. Jam and the
 * terminal reason resolve against the finished board, never mid-tick. A
 * terminal yard is returned unchanged.
 *
 * @param {State} s
 * @returns {State}
 */
export function step(s) {
  if (s.outcome !== null) {
    return s;
  }
  const draft = { ...s, tick: s.tick + 1 };
  const routed = route(s);
  draft.blocks = routed.blocks;
  for (const [station, id] of routed.exits) {
    settle(draft, station, id);
  }
  admit(draft);
  return finishTick(draft);
}