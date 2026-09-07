// Socket client for the Blueprint relay.
//
// Owns the four byte envelope, the reconnect backoff, and nothing else. It has
// no DOM dependency beyond WebSocket itself, and even that is injectable so it
// can be driven from a test or a worker.
//
// Envelope, matching relay/server.js:
//
//   out  [op][channel][targetLo][targetHi][...payload]
//   in   [0x81][channel][senderLo][senderHi][...payload]
//
// Events, subscribed with `on(type, handler)`:
//
//   open        the socket is up, before the welcome frame
//   welcome     { id, order, room, peers, caps }   you are in
//   join        { id, order }                      someone else arrived
//   leave       { id }                             someone else went away
//   state       { from, payload: Uint8Array }      channel 1, feed to unpackState
//   event       { from, payload: Uint8Array }      channel 2, feed to decodeEvent
//   message     { from, channel, payload }         every peer frame, both channels
//   close       { code, reason, willRetry }
//   reconnect   { attempt, delay }
//   error       { code, reason }                   relay refused us

import { CHANNEL } from './codec.js';

export const OP = { TO_ALL: 0x01, TO_ONE: 0x02, FROM: 0x81 };
export const HEADER_BYTES = 4;

export const DEFAULT_RELAY_URL = 'wss://relay.venomwckd.dev';
export const DEFAULT_ROOM = 'open';

/** Close codes the relay uses. A fatal one means do not bother retrying. */
export const CLOSE_REASONS = {
  4001: 'room full',
  4002: 'too many rooms',
  4003: 'server full',
  4004: 'message too large',
  4005: 'message rate exceeded',
  4006: 'byte rate exceeded',
  4007: 'idle timeout',
  4008: 'bad envelope',
  4009: 'bad room code',
  4010: 'relay shutting down',
};

/** Codes where reconnecting straight away would only annoy the relay. */
const FATAL = new Set([4001, 4002, 4003, 4004, 4005, 4006, 4008, 4009]);

const PING_INTERVAL_MS = 20_000;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15_000;
const MAX_ATTEMPTS = 8;

/** Turn a relay base URL plus a room code into the socket URL. */
export function roomUrl(base, room = DEFAULT_ROOM) {
  const trimmed = String(base ?? DEFAULT_RELAY_URL).replace(/\/+$/, '');
  const code = String(room ?? DEFAULT_ROOM).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 16) || DEFAULT_ROOM;
  return `${trimmed}/room/${code}`;
}

/** The smallest event emitter that does the job. */
export function makeEmitter() {
  const handlers = new Map();
  return {
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
      return () => handlers.get(type)?.delete(fn);
    },
    off(type, fn) {
      handlers.get(type)?.delete(fn);
    },
    emit(type, payload) {
      const set = handlers.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          fn(payload);
        } catch {
          // A listener that throws must not take the socket down with it.
        }
      }
    },
    clear() {
      handlers.clear();
    },
  };
}

/** Build one outbound frame. Exported so tests can read the bytes back. */
export function frame(op, channel, peerId, payload) {
  const body = payload instanceof Uint8Array
    ? payload
    : ArrayBuffer.isView(payload)
      ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
      : new Uint8Array(payload);
  const out = new Uint8Array(HEADER_BYTES + body.length);
  out[0] = op;
  out[1] = channel;
  out[2] = peerId & 0xff;
  out[3] = (peerId >> 8) & 0xff;
  out.set(body, HEADER_BYTES);
  return out;
}

/**
 * @param {object} options
 * @param {string} [options.url]     relay base, for example wss://relay.venomwckd.dev
 * @param {string} [options.room]    room code, 'open' is the public lobby
 * @param {Function} [options.WebSocketImpl]
 * @param {Function} [options.setTimeout]
 * @param {Function} [options.clearTimeout]
 * @param {() => number} [options.random]  jitter source, injectable for tests
 */
export function connectRelay(options = {}) {
  const {
    url = DEFAULT_RELAY_URL,
    room = DEFAULT_ROOM,
    WebSocketImpl = typeof WebSocket === 'undefined' ? null : WebSocket,
    setTimeout: schedule = setTimeout,
    clearTimeout: unschedule = clearTimeout,
    random = Math.random,
    maxAttempts = MAX_ATTEMPTS,
  } = options;

  if (!WebSocketImpl) throw new Error('no WebSocket implementation available');

  const emitter = makeEmitter();
  const target = roomUrl(url, room);

  let socket = null;
  let closedByUs = false;
  let attempt = 0;
  let retryTimer = null;
  let pingTimer = null;

  const api = {
    url: target,
    room,
    /** Our relay id, set by the welcome frame. */
    id: 0,
    order: 0,
    caps: null,
    connected: false,
    on: emitter.on,
    off: emitter.off,
    sendState,
    sendEvent,
    sendTo,
    send,
    close,
    reconnectNow,
  };

  function open() {
    if (closedByUs) return;
    try {
      socket = new WebSocketImpl(target);
    } catch (err) {
      scheduleRetry();
      return;
    }
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      attempt = 0;
      api.connected = true;
      emitter.emit('open', { url: target });
      startPing();
    };
    socket.onmessage = (ev) => onMessage(ev.data);
    socket.onerror = () => {
      // onclose always follows, and it carries the code. Nothing to do here.
    };
    socket.onclose = (ev) => {
      api.connected = false;
      stopPing();
      const code = ev?.code ?? 1006;
      const fatal = FATAL.has(code);
      const willRetry = !closedByUs && !fatal && attempt < maxAttempts;
      emitter.emit('close', { code, reason: ev?.reason || CLOSE_REASONS[code] || '', willRetry });
      if (willRetry) scheduleRetry();
    };
  }

  function scheduleRetry() {
    if (closedByUs || retryTimer) return;
    attempt += 1;
    if (attempt > maxAttempts) return;
    const backoff = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1));
    const delay = Math.round(backoff * (0.7 + random() * 0.6));
    emitter.emit('reconnect', { attempt, delay });
    retryTimer = schedule(() => {
      retryTimer = null;
      open();
    }, delay);
  }

  function startPing() {
    stopPing();
    const beat = () => {
      if (socket && socket.readyState === 1) {
        try {
          socket.send('{"t":"ping"}');
        } catch {
          // The close handler will pick it up.
        }
      }
      pingTimer = schedule(beat, PING_INTERVAL_MS);
    };
    pingTimer = schedule(beat, PING_INTERVAL_MS);
  }

  function stopPing() {
    if (pingTimer) unschedule(pingTimer);
    pingTimer = null;
  }

  function onMessage(data) {
    if (typeof data === 'string') {
      let msg = null;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (!msg || typeof msg.t !== 'string') return;
      if (msg.t === 'welcome') {
        api.id = msg.id;
        api.order = msg.order;
        api.caps = msg.caps ?? null;
        api.room = msg.room ?? room;
      }
      if (msg.t === 'pong') return;
      emitter.emit(msg.t, msg);
      return;
    }
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.length < HEADER_BYTES || bytes[0] !== OP.FROM) return;
    const channel = bytes[1];
    const from = bytes[2] | (bytes[3] << 8);
    const payload = bytes.subarray(HEADER_BYTES);
    const packet = { from, channel, payload };
    emitter.emit('message', packet);
    if (channel === CHANNEL.STATE) emitter.emit('state', packet);
    else if (channel === CHANNEL.EVENT) emitter.emit('event', packet);
  }

  function send(bytes) {
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(bytes);
      return true;
    } catch {
      return false;
    }
  }

  /** Binary actor state to everyone else in the room. */
  function sendState(buffer) {
    return send(frame(OP.TO_ALL, CHANNEL.STATE, 0, buffer));
  }

  /** A JSON event payload (already encoded by codec.encodeEvent) to everyone. */
  function sendEvent(bytes) {
    return send(frame(OP.TO_ALL, CHANNEL.EVENT, 0, bytes));
  }

  /** Anything to one peer, for example the bot snapshot a new host needs. */
  function sendTo(peerId, channel, bytes) {
    return send(frame(OP.TO_ONE, channel, peerId, bytes));
  }

  function reconnectNow() {
    if (retryTimer) {
      unschedule(retryTimer);
      retryTimer = null;
    }
    attempt = 0;
    closedByUs = false;
    if (socket && socket.readyState <= 1) {
      try {
        socket.close(1000, 'reconnect');
      } catch {
        // Already gone.
      }
    }
    open();
  }

  /** Tear down for good. Safe to call twice, which dispose() will. */
  function close() {
    closedByUs = true;
    stopPing();
    if (retryTimer) {
      unschedule(retryTimer);
      retryTimer = null;
    }
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        if (socket.readyState <= 1) socket.close(1000, 'bye');
      } catch {
        // Already gone.
      }
      socket = null;
    }
    api.connected = false;
    emitter.clear();
  }

  open();
  return api;
}
