// Blueprint relay: rooms, membership, and message fan-out. Nothing else.
//
// The relay never looks at game state. Peer traffic is binary and carries a
// four byte envelope that says "send this to everyone else" or "send this to
// peer N". The relay rewrites two bytes of that envelope and forwards the
// frame untouched, so a protocol change on the client needs no deploy here.
//
// Everything that can grow is capped, and every cap is an env var. Over a cap
// the connection is closed with a numbered reason (see CLOSE below).
//
// Wire summary (full detail in README.md):
//
//   client -> relay, binary   [op][channel][peerLo][peerHi][...payload]
//     op 0x01 TO_ALL   payload goes to every other member of the room
//     op 0x02 TO_ONE   payload goes to the peer named in bytes 2..3
//   relay -> client, binary   [0x81][channel][senderLo][senderHi][...payload]
//   relay -> client, text     JSON control frames: welcome, join, leave,
//                             error, pong
//   client -> relay, text     only {"t":"ping"}
//
// Channel is one opaque byte the relay copies through. The client uses 1 for
// binary state and 2 for JSON events.

import http from 'node:http';
import { WebSocketServer } from 'ws';

// --------------------------------------------------------------------------
// Configuration
// --------------------------------------------------------------------------

function num(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number, got ${JSON.stringify(raw)}`);
  }
  return value;
}

/** Read the caps from the environment. Exported so tests can build their own. */
export function readConfig(env = process.env) {
  return {
    host: env.RELAY_HOST ?? '127.0.0.1',
    port: num(env, 'RELAY_PORT', 8787),
    maxRooms: num(env, 'RELAY_MAX_ROOMS', 6),
    maxPlayersPerRoom: num(env, 'RELAY_MAX_PLAYERS_PER_ROOM', 8),
    maxBytesPerSecond: num(env, 'RELAY_MAX_BYTES_PER_SECOND', 64 * 1024),
    maxMessagesPerSecond: num(env, 'RELAY_MAX_MESSAGES_PER_SECOND', 40),
    maxMessageBytes: num(env, 'RELAY_MAX_MESSAGE_BYTES', 1024),
    idleTimeoutMs: num(env, 'RELAY_IDLE_TIMEOUT_MS', 60_000),
    maxConnections: num(env, 'RELAY_MAX_CONNECTIONS', 100),
    sweepMs: num(env, 'RELAY_SWEEP_MS', 5_000),
  };
}

/** Numbered close reasons. WebSocket application codes live in 4000..4999. */
export const CLOSE = {
  ROOM_FULL: [4001, 'room full'],
  TOO_MANY_ROOMS: [4002, 'too many rooms'],
  SERVER_FULL: [4003, 'server full'],
  MESSAGE_TOO_LARGE: [4004, 'message too large'],
  MESSAGE_RATE: [4005, 'message rate exceeded'],
  BYTE_RATE: [4006, 'byte rate exceeded'],
  IDLE: [4007, 'idle timeout'],
  BAD_ENVELOPE: [4008, 'bad envelope'],
  BAD_ROOM: [4009, 'bad room code'],
  SHUTDOWN: [4010, 'relay shutting down'],
};

export const OP = { TO_ALL: 0x01, TO_ONE: 0x02, FROM: 0x81 };
export const HEADER_BYTES = 4;

const ROOM_CODE = /^[a-z0-9][a-z0-9-]{0,15}$/;
const PUBLIC_ROOM = 'open';

// --------------------------------------------------------------------------
// Logging: one JSON object per line, nothing multi line, nothing coloured.
// --------------------------------------------------------------------------

function defaultLog(line) {
  process.stdout.write(`${line}\n`);
}

function makeLogger(sink) {
  return function log(ev, fields = {}) {
    sink(JSON.stringify({ ts: new Date().toISOString(), ev, ...fields }));
  };
}

// --------------------------------------------------------------------------
// Server
// --------------------------------------------------------------------------

/**
 * Start the relay.
 *
 * @param {object} [options]
 * @param {object} [options.config]   overrides merged over readConfig()
 * @param {(line: string) => void} [options.sink]  where log lines go
 * @returns {Promise<{ port: number, config: object, close: () => Promise<void>, rooms: Map }>}
 */
export async function startRelay(options = {}) {
  const config = { ...readConfig(), ...(options.config ?? {}) };
  const log = makeLogger(options.sink ?? defaultLog);
  const startedAt = Date.now();

  /** @type {Map<string, { code: string, members: Map<number, object>, nextOrder: number }>} */
  const rooms = new Map();
  /** @type {Map<number, object>} */
  const connections = new Map();
  let nextId = 1;

  function allocateId() {
    // Ids are uint16 because they travel in the envelope. 0 is reserved.
    for (let attempt = 0; attempt < 65535; attempt++) {
      const id = nextId;
      nextId = nextId >= 65535 ? 1 : nextId + 1;
      if (!connections.has(id)) return id;
    }
    return 0;
  }

  const httpServer = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/health' || path === '/healthz') {
      const usage = process.cpuUsage();
      const mem = process.memoryUsage();
      const body = JSON.stringify({
        ok: true,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        connections: connections.size,
        rooms: rooms.size,
        maxConnections: config.maxConnections,
        maxRooms: config.maxRooms,
        maxPlayersPerRoom: config.maxPlayersPerRoom,
        roomList: [...rooms.values()].map((room) => ({ code: room.code, players: room.members.size })),
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        heapTotal: mem.heapTotal,
        cpuUserMicros: usage.user,
        cpuSystemMicros: usage.system,
      });
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end('not found\n');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: Math.max(8192, config.maxMessageBytes * 4 + 64) });

  httpServer.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '/').split('?')[0];
    const match = /^\/room\/([^/]+)\/?$/.exec(path);
    const raw = match ? decodeURIComponent(match[1]).toLowerCase() : path === '/' ? PUBLIC_ROOM : null;
    if (raw === null || !ROOM_CODE.test(raw)) {
      log('reject', { reason: 'bad-room', path });
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => admit(ws, raw));
  });

  function closeWith(conn, [code, reason]) {
    if (conn.closing) return;
    conn.closing = true;
    sendText(conn, JSON.stringify({ t: 'error', code, reason }));
    try {
      conn.ws.close(code, reason);
    } catch {
      // Already gone.
    }
    // A client that ignores the close handshake still gets dropped.
    conn.forceTimer = setTimeout(() => {
      try {
        conn.ws.terminate();
      } catch {
        // Already gone.
      }
    }, 1000);
    conn.forceTimer.unref?.();
  }

  function sendText(conn, text) {
    if (conn.ws.readyState !== conn.ws.OPEN) return;
    try {
      conn.ws.send(text);
    } catch {
      // Peer vanished mid send. The close handler cleans up.
    }
  }

  function sendBinary(conn, frame) {
    if (conn.ws.readyState !== conn.ws.OPEN) return;
    try {
      conn.ws.send(frame, { binary: true });
    } catch {
      // As above.
    }
  }

  function admit(ws, roomCode) {
    if (connections.size >= config.maxConnections) {
      const conn = { ws, id: 0, room: null, closing: false };
      log('reject', { reason: 'server-full', room: roomCode, connections: connections.size });
      closeWith(conn, CLOSE.SERVER_FULL);
      return;
    }

    let room = rooms.get(roomCode);
    if (!room) {
      if (rooms.size >= config.maxRooms) {
        const conn = { ws, id: 0, room: null, closing: false };
        log('reject', { reason: 'too-many-rooms', room: roomCode, rooms: rooms.size });
        closeWith(conn, CLOSE.TOO_MANY_ROOMS);
        return;
      }
      room = { code: roomCode, members: new Map(), nextOrder: 1 };
      rooms.set(roomCode, room);
      log('room-open', { room: roomCode, rooms: rooms.size });
    }
    if (room.members.size >= config.maxPlayersPerRoom) {
      const conn = { ws, id: 0, room: null, closing: false };
      log('reject', { reason: 'room-full', room: roomCode, players: room.members.size });
      closeWith(conn, CLOSE.ROOM_FULL);
      return;
    }

    const id = allocateId();
    const now = Date.now();
    const conn = {
      ws,
      id,
      room,
      order: room.nextOrder++,
      joinedAt: now,
      lastSeen: now,
      windowStart: now,
      windowMessages: 0,
      windowBytes: 0,
      closing: false,
      forceTimer: null,
    };
    connections.set(id, conn);
    room.members.set(id, conn);

    sendText(conn, JSON.stringify({
      t: 'welcome',
      id,
      order: conn.order,
      room: room.code,
      peers: [...room.members.values()]
        .filter((other) => other.id !== id)
        .map((other) => ({ id: other.id, order: other.order })),
      caps: {
        maxPlayersPerRoom: config.maxPlayersPerRoom,
        maxMessageBytes: config.maxMessageBytes,
        maxMessagesPerSecond: config.maxMessagesPerSecond,
        maxBytesPerSecond: config.maxBytesPerSecond,
        idleTimeoutMs: config.idleTimeoutMs,
      },
    }));

    const announce = JSON.stringify({ t: 'join', id, order: conn.order });
    for (const other of room.members.values()) {
      if (other.id !== id) sendText(other, announce);
    }

    log('join', { id, room: room.code, order: conn.order, players: room.members.size, connections: connections.size });

    ws.on('message', (data, isBinary) => onMessage(conn, data, isBinary));
    ws.on('close', () => onClose(conn));
    ws.on('error', () => onClose(conn));
  }

  function onMessage(conn, data, isBinary) {
    if (conn.closing) return;
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const now = Date.now();
    conn.lastSeen = now;

    if (now - conn.windowStart >= 1000) {
      conn.windowStart = now;
      conn.windowMessages = 0;
      conn.windowBytes = 0;
    }
    conn.windowMessages++;
    conn.windowBytes += buf.length;

    if (buf.length > config.maxMessageBytes + (isBinary ? HEADER_BYTES : 0)) {
      log('cap', { id: conn.id, room: conn.room.code, cap: 'message-bytes', size: buf.length });
      closeWith(conn, CLOSE.MESSAGE_TOO_LARGE);
      return;
    }
    if (conn.windowMessages > config.maxMessagesPerSecond) {
      log('cap', { id: conn.id, room: conn.room.code, cap: 'message-rate', count: conn.windowMessages });
      closeWith(conn, CLOSE.MESSAGE_RATE);
      return;
    }
    if (conn.windowBytes > config.maxBytesPerSecond) {
      log('cap', { id: conn.id, room: conn.room.code, cap: 'byte-rate', bytes: conn.windowBytes });
      closeWith(conn, CLOSE.BYTE_RATE);
      return;
    }

    if (!isBinary) {
      // The only text a client may send is a keepalive. Anything else is a
      // client bug, and parsing arbitrary client JSON is not this server's job.
      const text = buf.toString('utf8');
      if (text === '{"t":"ping"}' || text === 'ping') {
        sendText(conn, '{"t":"pong"}');
        return;
      }
      log('cap', { id: conn.id, room: conn.room.code, cap: 'text-frame' });
      closeWith(conn, CLOSE.BAD_ENVELOPE);
      return;
    }

    if (buf.length < HEADER_BYTES) {
      closeWith(conn, CLOSE.BAD_ENVELOPE);
      return;
    }
    const op = buf[0];
    if (op !== OP.TO_ALL && op !== OP.TO_ONE) {
      log('cap', { id: conn.id, room: conn.room.code, cap: 'bad-op', op });
      closeWith(conn, CLOSE.BAD_ENVELOPE);
      return;
    }
    const target = op === OP.TO_ONE ? buf.readUInt16LE(2) : 0;

    // Rewrite the envelope in place: the receiver reads the sender id where
    // the sender wrote the target. The payload is never touched or parsed.
    buf[0] = OP.FROM;
    buf.writeUInt16LE(conn.id, 2);

    if (op === OP.TO_ALL) {
      for (const other of conn.room.members.values()) {
        if (other.id !== conn.id) sendBinary(other, buf);
      }
      return;
    }
    const peer = conn.room.members.get(target);
    if (peer && peer.id !== conn.id) sendBinary(peer, buf);
  }

  function onClose(conn) {
    if (conn.forceTimer) clearTimeout(conn.forceTimer);
    if (!connections.delete(conn.id)) return;
    const room = conn.room;
    if (!room) return;
    room.members.delete(conn.id);
    const announce = JSON.stringify({ t: 'leave', id: conn.id });
    for (const other of room.members.values()) sendText(other, announce);
    if (room.members.size === 0) {
      rooms.delete(room.code);
      log('room-close', { room: room.code, rooms: rooms.size });
    }
    log('leave', { id: conn.id, room: room.code, players: room.members.size, connections: connections.size });
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const conn of connections.values()) {
      if (conn.closing) continue;
      if (now - conn.lastSeen > config.idleTimeoutMs) {
        log('cap', { id: conn.id, room: conn.room.code, cap: 'idle', idleMs: now - conn.lastSeen });
        closeWith(conn, CLOSE.IDLE);
      }
    }
  }, config.sweepMs);
  sweep.unref?.();

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.port, config.host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const port = httpServer.address().port;
  log('listen', { host: config.host, port, maxRooms: config.maxRooms, maxConnections: config.maxConnections });

  async function close() {
    clearInterval(sweep);
    for (const conn of connections.values()) closeWith(conn, CLOSE.SHUTDOWN);
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => httpServer.close(resolve));
    for (const conn of connections.values()) {
      if (conn.forceTimer) clearTimeout(conn.forceTimer);
      try {
        conn.ws.terminate();
      } catch {
        // Already gone.
      }
    }
    connections.clear();
    rooms.clear();
    log('stopped', {});
  }

  return { port, config, rooms, connections, close };
}

// Run directly: node server.js
const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  const relay = await startRelay();
  const shutdown = () => {
    relay.close().then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
