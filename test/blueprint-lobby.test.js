// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { makeLobby, ROUND_SECONDS, SCOREBOARD_SECONDS, MIN_COMBATANTS } from '../src/games/blueprint/net/lobby.js';
import { desiredBotCount } from '../src/games/blueprint/bots.js';

/** A room seen from one client's point of view. */
function room(selfId, selfOrder) {
  return makeLobby({ selfId, selfOrder, selfName: `P${selfId}` });
}

describe('lobby: host election', () => {
  it('a lone client hosts itself', () => {
    const lobby = room(1, 1);
    expect(lobby.isHost()).toBe(true);
    expect(lobby.hostId()).toBe(1);
    expect(lobby.humanCount()).toBe(1);
  });

  it('the oldest human is host, whatever order they arrive in the list', () => {
    const lobby = room(5, 5); // we joined fifth
    lobby.addPeer({ id: 9, order: 9 });
    lobby.addPeer({ id: 2, order: 2 });
    lobby.addPeer({ id: 7, order: 7 });
    expect(lobby.hostId()).toBe(2);
    expect(lobby.isHost()).toBe(false);
  });

  it('a later joiner never steals the room', () => {
    const lobby = room(1, 1);
    const events = lobby.addPeer({ id: 4, order: 4 });
    expect(lobby.hostId()).toBe(1);
    expect(events.map((e) => e.kind)).toEqual(['peer-join']);
  });

  it('bots are not candidates for host', () => {
    const lobby = room(6, 6);
    lobby.addPeer({ id: 0xff00, order: 0, bot: true });
    expect(lobby.hostId()).toBe(6);
    expect(lobby.humanCount()).toBe(1);
  });

  it('lists peers oldest first', () => {
    const lobby = room(3, 3);
    lobby.addPeer({ id: 8, order: 8 });
    lobby.addPeer({ id: 1, order: 1 });
    expect(lobby.peerList().map((p) => p.id)).toEqual([1, 3, 8]);
  });
});

describe('lobby: host migration and bot ownership', () => {
  it('hands the room to the next oldest when the host leaves', () => {
    const lobby = room(4, 4);
    lobby.addPeer({ id: 1, order: 1 });
    lobby.addPeer({ id: 2, order: 2 });
    expect(lobby.hostId()).toBe(1);
    expect(lobby.botOwner()).toBe(1);

    const events = lobby.removePeer(1);
    expect(lobby.hostId()).toBe(2);
    expect(lobby.botOwner()).toBe(2);
    const change = events.find((e) => e.kind === 'host-change');
    expect(change).toMatchObject({ from: 1, to: 2, becameHost: false });
    // We are not the new host, so we are not told to adopt anything.
    expect(events.find((e) => e.kind === 'adopt-bots')).toBeUndefined();
  });

  it('tells us to adopt the last snapshot when we inherit the room', () => {
    const lobby = room(2, 2);
    lobby.addPeer({ id: 1, order: 1 });
    expect(lobby.isHost()).toBe(false);
    lobby.noteBotSnapshot([
      { id: 0xff00, slot: 0, x: 1, y: 0, z: 2, hp: 60, dead: false, waypoint: 3 },
      { id: 0xff01, slot: 1, x: -4, y: 0, z: 9, hp: 100, dead: true, waypoint: 0 },
    ]);

    const events = lobby.removePeer(1);
    expect(lobby.isHost()).toBe(true);
    const adopt = events.find((e) => e.kind === 'adopt-bots');
    expect(adopt.seeds).toHaveLength(2);
    expect(adopt.seeds[0]).toMatchObject({ id: 0xff00, hp: 60, waypoint: 3 });
    expect(adopt.seeds[1].dead).toBe(true);
  });

  it('gives the seeds out as copies so the caller cannot corrupt the snapshot', () => {
    const lobby = room(2, 2);
    lobby.addPeer({ id: 1, order: 1 });
    const snapshot = [{ id: 0xff00, slot: 0, x: 1, y: 0, z: 2, hp: 60, dead: false, waypoint: 0 }];
    lobby.noteBotSnapshot(snapshot);
    snapshot[0].hp = 1; // the host's own object moved on
    const adopt = lobby.removePeer(1).find((e) => e.kind === 'adopt-bots');
    adopt.seeds[0].hp = 5;
    expect(lobby.state.botSnapshot[0].hp).toBe(60);
  });

  it('migrates twice in a row down the join order', () => {
    const lobby = room(3, 3);
    lobby.addPeer({ id: 1, order: 1 });
    lobby.addPeer({ id: 2, order: 2 });
    expect(lobby.hostId()).toBe(1);
    lobby.removePeer(1);
    expect(lobby.hostId()).toBe(2);
    const events = lobby.removePeer(2);
    expect(lobby.hostId()).toBe(3);
    expect(events.find((e) => e.kind === 'host-change')).toMatchObject({ to: 3, becameHost: true });
  });

  it('reports losing the room when we were the host', () => {
    // We are the oldest, then an older order appears. That cannot happen from
    // the relay, but a rejoin under a stale id can, and the flag must be right.
    const lobby = room(5, 5);
    expect(lobby.isHost()).toBe(true);
    const events = lobby.addPeer({ id: 1, order: 1 });
    expect(events.find((e) => e.kind === 'host-change')).toMatchObject({ lostHost: true, becameHost: false });
  });

  it('ignores a leave for somebody who was never here', () => {
    const lobby = room(1, 1);
    expect(lobby.removePeer(99)).toEqual([]);
    expect(lobby.hostId()).toBe(1);
  });

  it('a full room of eight elects the first joiner and survives five departures', () => {
    const lobby = room(8, 8);
    for (let id = 1; id <= 7; id++) lobby.addPeer({ id, order: id });
    expect(lobby.humanCount()).toBe(8);
    for (let id = 1; id <= 5; id++) {
      expect(lobby.hostId()).toBe(id);
      lobby.removePeer(id);
    }
    expect(lobby.hostId()).toBe(6);
    expect(lobby.humanCount()).toBe(3);
  });
});

describe('lobby: bot fill rule', () => {
  it('fills to four combatants and stands down one at a time', () => {
    expect(desiredBotCount(0)).toBe(MIN_COMBATANTS);
    expect(desiredBotCount(1)).toBe(3);
    expect(desiredBotCount(2)).toBe(2);
    expect(desiredBotCount(3)).toBe(1);
    expect(desiredBotCount(4)).toBe(0);
    expect(desiredBotCount(8)).toBe(0);
  });

  it('tracks the human count as a room fills, which is what drives the fill', () => {
    const lobby = room(1, 1);
    const seen = [desiredBotCount(lobby.humanCount())];
    for (let id = 2; id <= 5; id++) {
      lobby.addPeer({ id, order: id });
      seen.push(desiredBotCount(lobby.humanCount()));
    }
    expect(seen).toEqual([3, 2, 1, 0, 0]);
  });
});

describe('lobby: round clock', () => {
  it('runs five minutes then shows the scoreboard', () => {
    const lobby = room(1, 1);
    expect(lobby.state.remaining).toBe(ROUND_SECONDS);
    expect(lobby.tick(ROUND_SECONDS - 1)).toEqual([]);
    const events = lobby.tick(1);
    expect(events[0].kind).toBe('round-end');
    expect(lobby.state.phase).toBe('scoreboard');
    expect(lobby.state.remaining).toBe(SCOREBOARD_SECONDS);
  });

  it('starts the next round after the scoreboard and clears the scores', () => {
    const lobby = room(1, 1);
    lobby.addPeer({ id: 2, order: 2 });
    lobby.recordKill(1, 2);
    lobby.tick(ROUND_SECONDS);
    expect(lobby.scores()[0].score).toBe(100);
    const events = lobby.tick(SCOREBOARD_SECONDS);
    expect(events[0]).toMatchObject({ kind: 'round-start', round: 2 });
    expect(lobby.state.phase).toBe('running');
    expect(lobby.state.remaining).toBe(ROUND_SECONDS);
    expect(lobby.scores().every((row) => row.score === 0)).toBe(true);
  });

  it('a follower takes the clock from the host instead of running its own', () => {
    const lobby = room(2, 2);
    lobby.addPeer({ id: 1, order: 1 });
    const events = lobby.applyRound({ round: 3, phase: 'scoreboard', remaining: 7.5 });
    expect(events[0].kind).toBe('round-end');
    expect(lobby.state.round).toBe(3);
    expect(lobby.state.remaining).toBe(7.5);
    expect(lobby.applyRound({ round: 3, phase: 'scoreboard', remaining: 6 })).toEqual([]);
  });
});

describe('lobby: scoreboard', () => {
  it('credits the killer and charges the victim', () => {
    const lobby = room(1, 1);
    lobby.addPeer({ id: 2, order: 2 });
    lobby.recordKill(1, 2);
    lobby.recordKill(1, 2);
    const board = lobby.scores();
    expect(board[0]).toMatchObject({ id: 1, kills: 2, deaths: 0, score: 200 });
    expect(board[1]).toMatchObject({ id: 2, kills: 0, deaths: 2 });
  });

  it('takes a point off for falling off the crane', () => {
    const lobby = room(1, 1);
    lobby.recordKill(1, 1);
    expect(lobby.scores()[0]).toMatchObject({ deaths: 1, kills: 0, score: -100 });
  });

  it('carries bots on the board and drops them when they stand down', () => {
    const lobby = room(1, 1);
    lobby.addBotRow(0xff00, 'DRAFT-A');
    lobby.recordKill(0xff00, 1);
    expect(lobby.scores().find((r) => r.id === 0xff00)).toMatchObject({ bot: true, kills: 1 });
    lobby.removeBotRow(0xff00);
    expect(lobby.scores().find((r) => r.id === 0xff00)).toBeUndefined();
  });

  it('sorts by score, then deaths, then id so the order never flickers', () => {
    const lobby = room(1, 1);
    lobby.addPeer({ id: 2, order: 2 });
    lobby.addPeer({ id: 3, order: 3 });
    lobby.recordKill(2, 3); // 2 has 100, 3 has one death
    expect(lobby.scores().map((r) => r.id)).toEqual([2, 1, 3]);
  });
});
