import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { startRelay, CLOSE, OP, HEADER_BYTES } from '../server.js';

// Every test gets its own relay on a random port, so the suite can run in
// parallel with a real relay on the box without fighting over 8787.

const running = [];

afterEach(async () => {
  while (running.length) {
    const relay = running.pop();
    await relay.close().catch(() => {});
  }
});

async function relayWith(config = {}) {
  const relay = await startRelay({
    config: { host: '127.0.0.1', port: 0, sweepMs: 20, ...config },
    sink: () => {}, // keep the test output clean; the log shape is asserted separately
  });
  running.push(relay);
  return relay;
}

function frame(op, channel, peerId, payload = new Uint8Array(0)) {
  const out = Buffer.alloc(HEADER_BYTES + payload.length);
  out[0] = op;
  out[1] = channel;
  out.writeUInt16LE(peerId, 2);
  Buffer.from(payload).copy(out, HEADER_BYTES);
  return out;
}

/** A test client that records everything it is told. */
function client(relay, room = 'open') {
  const ws = new WebSocket(`ws://127.0.0.1:${relay.port}/room/${room}`);
  ws.binaryType = 'nodebuffer';
  const state = { ws, texts: [], binaries: [], closed: null, welcome: null };
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      state.binaries.push(Buffer.from(data));
      return;
    }
    const msg = JSON.parse(data.toString());
    state.texts.push(msg);
    if (msg.t === 'welcome') state.welcome = msg;
  });
  ws.on('close', (code, reason) => {
    state.closed = { code, reason: reason.toString() };
  });
  ws.on('error', () => {
    // A refused upgrade shows up here. `closed` and `welcome` carry the result.
  });
  state.send = (buf) => ws.send(buf, { binary: Buffer.isBuffer(buf) });
  state.of = (t) => state.texts.filter((m) => m.t === t);
  return state;
}

async function joined(relay, room = 'open') {
  const c = client(relay, room);
  await waitFor(() => c.welcome !== null || c.closed !== null);
  return c;
}

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('timed out waiting for a condition');
}

async function health(relay) {
  const res = await fetch(`http://127.0.0.1:${relay.port}/health`);
  return { status: res.status, body: await res.json() };
}

// --------------------------------------------------------------------------

describe('relay: health', () => {
  it('reports rooms and connections as JSON', async () => {
    const relay = await relayWith();
    const empty = await health(relay);
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ ok: true, rooms: 0, connections: 0 });
    expect(typeof empty.body.rss).toBe('number');
    expect(typeof empty.body.uptimeSeconds).toBe('number');

    const a = await joined(relay);
    const b = await joined(relay, 'site-b');
    await waitFor(() => b.welcome);

    const busy = await health(relay);
    expect(busy.body.rooms).toBe(2);
    expect(busy.body.connections).toBe(2);
    expect(busy.body.roomList).toEqual(
      expect.arrayContaining([{ code: 'open', players: 1 }, { code: 'site-b', players: 1 }]),
    );
    expect(busy.body.maxPlayersPerRoom).toBe(8);
    a.ws.close();
    b.ws.close();
  });

  it('drops a room from the count once the last member leaves', async () => {
    const relay = await relayWith();
    const a = await joined(relay, 'temp');
    a.ws.close();
    await waitFor(() => relay.rooms.size === 0);
    expect((await health(relay)).body.rooms).toBe(0);
  });

  it('404s anything that is not the health route', async () => {
    const relay = await relayWith();
    const res = await fetch(`http://127.0.0.1:${relay.port}/admin`);
    expect(res.status).toBe(404);
  });
});

describe('relay: join and leave fan-out', () => {
  it('welcomes a client with an id, a join order, and the caps', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    expect(a.welcome.room).toBe('open');
    expect(a.welcome.id).toBeGreaterThan(0);
    expect(a.welcome.order).toBe(1);
    expect(a.welcome.peers).toEqual([]);
    expect(a.welcome.caps).toMatchObject({ maxPlayersPerRoom: 8, maxMessageBytes: 1024 });
  });

  it('gives every joiner the next order so the oldest human can be elected host', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    const c = await joined(relay);
    expect([a.welcome.order, b.welcome.order, c.welcome.order]).toEqual([1, 2, 3]);
    expect(c.welcome.peers.map((p) => p.order).sort()).toEqual([1, 2]);
    expect(c.welcome.peers.map((p) => p.id).sort()).toEqual([a.welcome.id, b.welcome.id].sort());
  });

  it('tells the room when somebody arrives, with their order', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    await waitFor(() => a.of('join').length === 1);
    expect(a.of('join')[0]).toEqual({ t: 'join', id: b.welcome.id, order: 2 });
    expect(b.of('join')).toHaveLength(0); // you are not announced to yourself
  });

  it('tells the room when somebody leaves', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    await waitFor(() => a.of('join').length === 1);
    b.ws.close();
    await waitFor(() => a.of('leave').length === 1);
    expect(a.of('leave')[0]).toEqual({ t: 'leave', id: b.welcome.id });
  });

  it('keeps handing out fresh orders after a departure, so host election is stable', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    a.ws.close();
    await waitFor(() => relay.rooms.size === 0);
    const b = await joined(relay);
    // The room went away with its last member, so the order restarts. What
    // matters is that within a room the order only ever climbs.
    const c = await joined(relay);
    expect(c.welcome.order).toBeGreaterThan(b.welcome.order);
  });
});

describe('relay: message fan-out', () => {
  it('sends a TO_ALL frame to everyone else, stamped with the sender', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    const c = await joined(relay);
    await waitFor(() => a.of('join').length === 2);

    a.send(frame(OP.TO_ALL, 1, 0, Uint8Array.from([0xb1, 1, 0, 9, 0])));
    await waitFor(() => b.binaries.length === 1 && c.binaries.length === 1);

    for (const other of [b, c]) {
      const got = other.binaries[0];
      expect(got[0]).toBe(OP.FROM);
      expect(got[1]).toBe(1);
      expect(got.readUInt16LE(2)).toBe(a.welcome.id);
      expect([...got.subarray(HEADER_BYTES)]).toEqual([0xb1, 1, 0, 9, 0]);
    }
    expect(a.binaries).toHaveLength(0); // never echoed to the sender
  });

  it('leaves the payload byte for byte alone', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    const payload = Uint8Array.from({ length: 200 }, (_, i) => i & 0xff);
    a.send(frame(OP.TO_ALL, 2, 0, payload));
    await waitFor(() => b.binaries.length === 1);
    expect([...b.binaries[0].subarray(HEADER_BYTES)]).toEqual([...payload]);
  });

  it('sends a TO_ONE frame only to the named peer', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    const c = await joined(relay);
    await waitFor(() => a.of('join').length === 2);

    a.send(frame(OP.TO_ONE, 2, c.welcome.id, Uint8Array.from([7])));
    await waitFor(() => c.binaries.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(b.binaries).toHaveLength(0);
    expect(c.binaries[0].readUInt16LE(2)).toBe(a.welcome.id);
  });

  it('drops a TO_ONE aimed at somebody who is not here', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    const b = await joined(relay);
    a.send(frame(OP.TO_ONE, 2, 60000, Uint8Array.from([7])));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(b.binaries).toHaveLength(0);
    expect(a.closed).toBe(null); // a stale id is not a protocol error
  });

  it('answers a keepalive ping', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    a.ws.send('{"t":"ping"}');
    await waitFor(() => a.of('pong').length === 1);
    expect(a.closed).toBe(null);
  });
});

describe('relay: room isolation', () => {
  it('never leaks a frame between rooms', async () => {
    const relay = await relayWith();
    const a = await joined(relay, 'open');
    const b = await joined(relay, 'open');
    const outsider = await joined(relay, 'private-1');
    await waitFor(() => a.of('join').length === 1);

    a.send(frame(OP.TO_ALL, 1, 0, Uint8Array.from([1, 2, 3])));
    await waitFor(() => b.binaries.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(outsider.binaries).toHaveLength(0);
    expect(outsider.texts.filter((m) => m.t === 'join')).toHaveLength(0);
  });

  it('never leaks a TO_ONE across rooms even with the right id', async () => {
    const relay = await relayWith();
    const a = await joined(relay, 'open');
    const outsider = await joined(relay, 'other');
    a.send(frame(OP.TO_ONE, 1, outsider.welcome.id, Uint8Array.from([1])));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(outsider.binaries).toHaveLength(0);
  });

  it('keeps a separate join order per room', async () => {
    const relay = await relayWith();
    await joined(relay, 'open');
    await joined(relay, 'open');
    const first = await joined(relay, 'fresh');
    expect(first.welcome.order).toBe(1);
  });

  it('normalises the room code and refuses a silly one', async () => {
    const relay = await relayWith();
    const upper = await joined(relay, 'MiXeD');
    expect(upper.welcome.room).toBe('mixed');

    const bad = client(relay, 'no spaces or slashes/here');
    await waitFor(() => bad.closed !== null || bad.welcome !== null);
    expect(bad.welcome).toBe(null);
  });
});

describe('relay: caps', () => {
  it('closes the ninth player in a room with 4001', async () => {
    const relay = await relayWith({ maxPlayersPerRoom: 2 });
    await joined(relay, 'open');
    await joined(relay, 'open');
    const third = await joined(relay, 'open');
    expect(third.welcome).toBe(null);
    expect(third.texts[0]).toMatchObject({ t: 'error', code: CLOSE.ROOM_FULL[0] });
    await waitFor(() => third.closed !== null);
    expect(third.closed.code).toBe(4001);
  });

  it('closes a client asking for a room past the room cap with 4002', async () => {
    const relay = await relayWith({ maxRooms: 2 });
    await joined(relay, 'one');
    await joined(relay, 'two');
    const third = await joined(relay, 'three');
    expect(third.texts[0]).toMatchObject({ t: 'error', code: CLOSE.TOO_MANY_ROOMS[0] });
    await waitFor(() => third.closed !== null);
    expect(third.closed.code).toBe(4002);
    // An existing room still admits people.
    const extra = await joined(relay, 'one');
    expect(extra.welcome).not.toBe(null);
  });

  it('closes past the total connection cap with 4003', async () => {
    const relay = await relayWith({ maxConnections: 2, maxRooms: 6 });
    await joined(relay, 'a');
    await joined(relay, 'b');
    const third = await joined(relay, 'c');
    expect(third.texts[0]).toMatchObject({ t: 'error', code: CLOSE.SERVER_FULL[0] });
    await waitFor(() => third.closed !== null);
    expect(third.closed.code).toBe(4003);
  });

  it('closes an oversized message with 4004', async () => {
    const relay = await relayWith({ maxMessageBytes: 64 });
    const a = await joined(relay);
    a.send(frame(OP.TO_ALL, 1, 0, new Uint8Array(400)));
    await waitFor(() => a.closed !== null);
    expect(a.closed.code).toBe(4004);
    expect(a.texts.find((m) => m.t === 'error')).toMatchObject({ code: 4004 });
  });

  it('lets a message right on the cap through', async () => {
    const relay = await relayWith({ maxMessageBytes: 64 });
    const a = await joined(relay);
    const b = await joined(relay);
    a.send(frame(OP.TO_ALL, 1, 0, new Uint8Array(64)));
    await waitFor(() => b.binaries.length === 1);
    expect(a.closed).toBe(null);
  });

  it('closes a client over the message rate with 4005', async () => {
    const relay = await relayWith({ maxMessagesPerSecond: 5, maxBytesPerSecond: 1024 * 1024 });
    const a = await joined(relay);
    for (let i = 0; i < 12; i++) a.send(frame(OP.TO_ALL, 1, 0, Uint8Array.from([i])));
    await waitFor(() => a.closed !== null);
    expect(a.closed.code).toBe(4005);
  });

  it('closes a client over the byte rate with 4006', async () => {
    const relay = await relayWith({ maxMessagesPerSecond: 1000, maxBytesPerSecond: 2000, maxMessageBytes: 900 });
    const a = await joined(relay);
    for (let i = 0; i < 4; i++) a.send(frame(OP.TO_ALL, 1, 0, new Uint8Array(880)));
    await waitFor(() => a.closed !== null);
    expect(a.closed.code).toBe(4006);
  });

  it('lets a well behaved 20 Hz client run for a second inside every rate cap', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    for (let i = 0; i < 20; i++) {
      a.send(frame(OP.TO_ALL, 1, 0, new Uint8Array(120)));
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(a.closed).toBe(null);
  });

  it('closes an idle client with 4007', async () => {
    const relay = await relayWith({ idleTimeoutMs: 80, sweepMs: 15 });
    const a = await joined(relay);
    await waitFor(() => a.closed !== null, 3000);
    expect(a.closed.code).toBe(4007);
  });

  it('keeps a chatty client alive past the idle timeout', async () => {
    const relay = await relayWith({ idleTimeoutMs: 120, sweepMs: 15 });
    const a = await joined(relay);
    for (let i = 0; i < 8; i++) {
      a.ws.send('{"t":"ping"}');
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    expect(a.closed).toBe(null);
  });

  it('closes an unknown opcode with 4008', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    a.send(frame(0x55, 1, 0, Uint8Array.from([1])));
    await waitFor(() => a.closed !== null);
    expect(a.closed.code).toBe(4008);
  });

  it('closes a truncated envelope with 4008', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    a.send(Buffer.from([OP.TO_ALL, 1]));
    await waitFor(() => a.closed !== null);
    expect(a.closed.code).toBe(4008);
  });

  it('closes a client that sends text other than a ping with 4008', async () => {
    const relay = await relayWith();
    const a = await joined(relay);
    a.ws.send('{"t":"hack","d":1}');
    await waitFor(() => a.closed !== null);
    expect(a.closed.code).toBe(4008);
  });

  it('frees the slot when a capped client goes, so the room recovers', async () => {
    const relay = await relayWith({ maxPlayersPerRoom: 1 });
    const a = await joined(relay);
    const rejected = await joined(relay);
    expect(rejected.closed?.code ?? rejected.texts[0].code).toBe(4001);
    a.ws.close();
    await waitFor(() => relay.rooms.size === 0);
    const c = await joined(relay);
    expect(c.welcome).not.toBe(null);
  });
});

describe('relay: logging', () => {
  it('writes one JSON object per line', async () => {
    const lines = [];
    const relay = await startRelay({
      config: { host: '127.0.0.1', port: 0, sweepMs: 20 },
      sink: (line) => lines.push(line),
    });
    running.push(relay);
    const a = await joined(relay);
    a.ws.close();
    await waitFor(() => lines.some((l) => l.includes('"ev":"leave"')));

    for (const line of lines) {
      expect(line).not.toContain('\n');
      const parsed = JSON.parse(line);
      expect(typeof parsed.ts).toBe('string');
      expect(typeof parsed.ev).toBe('string');
    }
    const events = lines.map((l) => JSON.parse(l).ev);
    expect(events).toContain('listen');
    expect(events).toContain('room-open');
    expect(events).toContain('join');
    expect(events).toContain('leave');
  });

  it('logs the cap that fired', async () => {
    const lines = [];
    const relay = await startRelay({
      config: { host: '127.0.0.1', port: 0, maxMessageBytes: 32, sweepMs: 20 },
      sink: (line) => lines.push(line),
    });
    running.push(relay);
    const a = await joined(relay);
    a.send(frame(OP.TO_ALL, 1, 0, new Uint8Array(200)));
    await waitFor(() => lines.some((l) => l.includes('"cap":"message-bytes"')));
  });
});
