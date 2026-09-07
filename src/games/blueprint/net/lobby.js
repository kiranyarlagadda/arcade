// Lobby logic for the Blueprint open lobby: who is host, who owns the bots,
// how long the round has left, and what the scoreboard says.
//
// Pure. It never touches a socket, a clock, or the DOM. The caller feeds it
// relay events and a delta time and reads events back out. That makes host
// migration testable by simulating joins and leaves in an array.
//
// The rules:
//   - Every human in a room has a join order, handed out by the relay and
//     never reused. The oldest human, meaning the lowest order, is the host.
//   - The host runs the bots and the round clock. Nobody else simulates a bot.
//   - When the host leaves, the next oldest takes over and adopts the bots
//     from the last snapshot it saw. Bot ids are kept, so remote figures do
//     not blink out and back in.
//   - Bots fill up to MIN_COMBATANTS and stand down one at a time as humans
//     arrive. That arithmetic lives in bots.js; the lobby only says who owns it.

export const ROUND_SECONDS = 300; // five minutes
export const SCOREBOARD_SECONDS = 12;
export const MIN_COMBATANTS = 4;

/**
 * @param {object} options
 * @param {number} options.selfId     this client's relay id
 * @param {number} options.selfOrder  this client's join order
 * @param {string} [options.selfName]
 * @param {number} [options.maxPlayers]
 */
export function makeLobby({ selfId, selfOrder, selfName = 'DRAFTER', maxPlayers = 8 }) {
  /** @type {Map<number, { id: number, order: number, name: string, bot: boolean }>} */
  const peers = new Map();
  peers.set(selfId, { id: selfId, order: selfOrder, name: selfName, bot: false });

  /** @type {Map<number, { id: number, name: string, bot: boolean, kills: number, deaths: number, score: number }>} */
  const board = new Map();
  board.set(selfId, { id: selfId, name: selfName, bot: false, kills: 0, deaths: 0, score: 0 });

  const lobby = {
    selfId,
    maxPlayers,
    peers,
    board,
    round: 1,
    phase: 'running',
    remaining: ROUND_SECONDS,
    /** Last bot snapshot seen from the host, kept so a new host can adopt it. */
    botSnapshot: [],
    hostId: selfId,
  };

  function recomputeHost() {
    let best = null;
    for (const peer of peers.values()) {
      if (peer.bot) continue;
      if (best === null || peer.order < best.order) best = peer;
    }
    return best ? best.id : selfId;
  }

  lobby.hostId = recomputeHost();

  /** True when this client owns the bots and the round clock. */
  function isHost() {
    return lobby.hostId === lobby.selfId;
  }

  /** The client that owns the bots. Always the host. */
  function botOwner() {
    return lobby.hostId;
  }

  function humanCount() {
    let n = 0;
    for (const peer of peers.values()) if (!peer.bot) n++;
    return n;
  }

  /**
   * Add a peer. `order` comes from the relay's join or welcome frame.
   * Returns the events the caller should act on.
   */
  function addPeer({ id, order, name = 'DRAFTER', bot = false }) {
    const events = [];
    const previousHost = lobby.hostId;
    peers.set(id, { id, order, name, bot });
    if (!board.has(id)) board.set(id, { id, name, bot, kills: 0, deaths: 0, score: 0 });
    else Object.assign(board.get(id), { name, bot });
    lobby.hostId = recomputeHost();
    events.push({ kind: 'peer-join', id, order, name, bot });
    if (lobby.hostId !== previousHost) events.push(...hostChange(previousHost));
    return events;
  }

  /** Remove a peer. This is where host migration happens. */
  function removePeer(id) {
    const events = [];
    const peer = peers.get(id);
    if (!peer) return events;
    const previousHost = lobby.hostId;
    peers.delete(id);
    board.delete(id);
    lobby.hostId = recomputeHost();
    events.push({ kind: 'peer-leave', id, bot: peer.bot });
    if (lobby.hostId !== previousHost) events.push(...hostChange(previousHost));
    return events;
  }

  function hostChange(previousHost) {
    const events = [{
      kind: 'host-change',
      from: previousHost,
      to: lobby.hostId,
      becameHost: lobby.hostId === lobby.selfId,
      lostHost: previousHost === lobby.selfId,
    }];
    if (lobby.hostId === lobby.selfId) {
      // We are the new host. Adopt the bots we last saw rather than respawning
      // a fresh set, so the round keeps its shape.
      events.push({ kind: 'adopt-bots', seeds: lobby.botSnapshot.map((seed) => ({ ...seed })) });
    }
    return events;
  }

  /**
   * Remember the bots the host last broadcast, so we can adopt them if the
   * host drops. Seeds are whatever bots.js can rebuild from.
   */
  function noteBotSnapshot(seeds) {
    lobby.botSnapshot = seeds.map((seed) => ({ ...seed }));
  }

  /**
   * Advance the round clock. Only meaningful on the host; everyone else takes
   * the numbers from the host's round events via `applyRound`.
   */
  function tick(dt) {
    const events = [];
    lobby.remaining -= dt;
    if (lobby.remaining > 0) return events;
    if (lobby.phase === 'running') {
      lobby.phase = 'scoreboard';
      lobby.remaining = SCOREBOARD_SECONDS;
      events.push({ kind: 'round-end', round: lobby.round, scores: scores() });
    } else {
      lobby.phase = 'running';
      lobby.round += 1;
      lobby.remaining = ROUND_SECONDS;
      resetScores();
      events.push({ kind: 'round-start', round: lobby.round });
    }
    return events;
  }

  /** Non hosts follow the host's clock rather than running their own. */
  function applyRound({ round, phase, remaining }) {
    const changed = phase !== lobby.phase || round !== lobby.round;
    lobby.round = round;
    lobby.phase = phase;
    lobby.remaining = remaining;
    if (changed && phase === 'running') resetScores();
    return changed ? [{ kind: phase === 'running' ? 'round-start' : 'round-end', round }] : [];
  }

  function ensureRow(id, name, bot) {
    let row = board.get(id);
    if (!row) {
      row = { id, name: name ?? 'DRAFTER', bot: Boolean(bot), kills: 0, deaths: 0, score: 0 };
      board.set(id, row);
    }
    return row;
  }

  /**
   * One kill, reported once. The victim is the authority on its own death, so
   * the caller should only feed kill events that came from the victim.
   */
  function recordKill(killerId, victimId) {
    const victim = ensureRow(victimId);
    victim.deaths += 1;
    if (killerId === victimId || killerId === 0 || killerId === undefined) {
      // A fall or a self inflicted blast: no credit, and a point off.
      victim.score -= 100;
      return scores();
    }
    const killer = ensureRow(killerId);
    killer.kills += 1;
    killer.score += 100;
    return scores();
  }

  function resetScores() {
    for (const row of board.values()) {
      row.kills = 0;
      row.deaths = 0;
      row.score = 0;
    }
  }

  /** Scoreboard, best first, then fewest deaths, then id so ties are stable. */
  function scores() {
    return [...board.values()]
      .map((row) => ({ ...row }))
      .sort((a, b) => b.score - a.score || a.deaths - b.deaths || a.id - b.id);
  }

  /** Register a bot on the scoreboard. Bots are rows, not peers. */
  function addBotRow(id, name) {
    ensureRow(id, name, true).bot = true;
    return board.get(id);
  }

  function removeBotRow(id) {
    board.delete(id);
  }

  return {
    state: lobby,
    isHost,
    botOwner,
    hostId: () => lobby.hostId,
    humanCount,
    peerList: () => [...peers.values()].sort((a, b) => a.order - b.order),
    addPeer,
    removePeer,
    noteBotSnapshot,
    tick,
    applyRound,
    recordKill,
    resetScores,
    scores,
    addBotRow,
    removeBotRow,
  };
}
