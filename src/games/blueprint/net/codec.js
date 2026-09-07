// Wire codec for the Blueprint open lobby.
//
// Two kinds of payload travel between peers, and both ride inside the relay's
// four byte envelope (see relay.js, which owns that envelope):
//
//   channel 1  binary actor state, packed here, sent at 20 Hz
//   channel 2  JSON events, small and rare: join, leave, shot, hit, kill, round
//
// Everything in this file is pure. No DOM, no imports, no clocks.
//
// State packing is fixed point. Positions and velocities are int16 at 1/128
// of a metre, which covers +/- 255.99 m with 7.8 mm of resolution: enough for
// a construction site with cranes and a pit, and small enough that eight
// actors fit in a quarter of the 1 KB message cap.
//
//   header   magic u8, version u8, count u8, seq u16          5 bytes
//   actor    id u16, flags u8, hp u8, weapon u8               5 bytes
//            x i16, y i16, z i16                              6 bytes
//            yaw u16, pitch i16                               4 bytes
//            vx i16, vy i16, vz i16                           6 bytes
//            anchorX i16, anchorY i16, anchorZ i16            6 bytes, only when GRAPPLING
//
// So an actor is 21 bytes, or 27 while grappling.

export const MAGIC = 0xb1;
export const VERSION = 1;

export const CHANNEL = { STATE: 1, EVENT: 2 };

export const HEADER_BYTES = 5;
export const ACTOR_BYTES = 21;
export const ANCHOR_BYTES = 6;

/** Fixed point scale for metres and metres per second. */
export const POS_SCALE = 128;
export const POS_LIMIT = 32767 / POS_SCALE; // 255.99 m either side of the origin

/** Worst case error introduced by packing, for anyone budgeting interpolation. */
export const POS_EPSILON = 1 / (2 * POS_SCALE); // 3.9 mm
export const VEL_EPSILON = 1 / (2 * POS_SCALE);
export const YAW_EPSILON = Math.PI / 65536; // 4.8e-5 rad
export const PITCH_EPSILON = Math.PI / 2 / 32767; // 2.4e-5 rad

export const FLAG = {
  GROUNDED: 1 << 0,
  GRAPPLING: 1 << 1,
  SPRINTING: 1 << 2,
  DEAD: 1 << 3,
  BOT: 1 << 4,
  FIRING: 1 << 5,
};

/** Weapon ids on the wire. Keep in step with weapons.js WEAPON_ORDER. */
export const WEAPON_CODES = { rifle: 0, shotgun: 1 };
export const WEAPON_NAMES = ['rifle', 'shotgun'];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function toFixed16(metres) {
  return Math.round(clamp(metres, -POS_LIMIT, POS_LIMIT) * POS_SCALE);
}

function fromFixed16(raw) {
  return raw / POS_SCALE;
}

/** Wrap to [0, 2*PI) then quantise to 16 bits. */
function packYaw(yaw) {
  const tau = Math.PI * 2;
  let a = yaw % tau;
  if (a < 0) a += tau;
  const raw = Math.round((a / tau) * 65536);
  return raw >= 65536 ? 0 : raw;
}

function unpackYaw(raw) {
  return (raw / 65536) * Math.PI * 2;
}

function packPitch(pitch) {
  const half = Math.PI / 2;
  return Math.round((clamp(pitch, -half, half) / half) * 32767);
}

function unpackPitch(raw) {
  return (raw / 32767) * (Math.PI / 2);
}

/** Build the flags byte from a loose actor object. */
export function packFlags(actor) {
  let flags = 0;
  if (actor.grounded) flags |= FLAG.GROUNDED;
  if (actor.grappling) flags |= FLAG.GRAPPLING;
  if (actor.sprinting) flags |= FLAG.SPRINTING;
  if (actor.dead) flags |= FLAG.DEAD;
  if (actor.bot) flags |= FLAG.BOT;
  if (actor.firing) flags |= FLAG.FIRING;
  return flags;
}

/** How many bytes `packState` will produce for these actors. */
export function stateByteLength(actors) {
  let bytes = HEADER_BYTES;
  for (const actor of actors) {
    bytes += ACTOR_BYTES + (actor.grappling && actor.anchor ? ANCHOR_BYTES : 0);
  }
  return bytes;
}

/**
 * Pack a batch of actors into one ArrayBuffer. One message per network tick
 * carries the local player and, on the host, every bot it owns.
 *
 * @param {Array<object>} actors  each: { id, x, y, z, yaw, pitch, vx, vy, vz, hp,
 *   weapon, grounded, grappling, sprinting, dead, bot, firing, anchor }
 * @param {number} [seq]  wrapping tick counter, used for ordering and interpolation
 * @returns {ArrayBuffer}
 */
export function packState(actors, seq = 0) {
  if (actors.length > 255) throw new RangeError('packState takes at most 255 actors');
  const buffer = new ArrayBuffer(stateByteLength(actors));
  const view = new DataView(buffer);
  view.setUint8(0, MAGIC);
  view.setUint8(1, VERSION);
  view.setUint8(2, actors.length);
  view.setUint16(3, seq & 0xffff, true);

  let off = HEADER_BYTES;
  for (const actor of actors) {
    const flags = packFlags(actor);
    const grappling = (flags & FLAG.GRAPPLING) !== 0 && Boolean(actor.anchor);
    view.setUint16(off, actor.id & 0xffff, true);
    view.setUint8(off + 2, grappling ? flags : flags & ~FLAG.GRAPPLING);
    view.setUint8(off + 3, clamp(Math.round(actor.hp ?? 0), 0, 255));
    view.setUint8(off + 4, weaponCode(actor.weapon));
    view.setInt16(off + 5, toFixed16(actor.x ?? 0), true);
    view.setInt16(off + 7, toFixed16(actor.y ?? 0), true);
    view.setInt16(off + 9, toFixed16(actor.z ?? 0), true);
    view.setUint16(off + 11, packYaw(actor.yaw ?? 0), true);
    view.setInt16(off + 13, packPitch(actor.pitch ?? 0), true);
    view.setInt16(off + 15, toFixed16(actor.vx ?? 0), true);
    view.setInt16(off + 17, toFixed16(actor.vy ?? 0), true);
    view.setInt16(off + 19, toFixed16(actor.vz ?? 0), true);
    off += ACTOR_BYTES;
    if (grappling) {
      view.setInt16(off, toFixed16(actor.anchor.x ?? 0), true);
      view.setInt16(off + 2, toFixed16(actor.anchor.y ?? 0), true);
      view.setInt16(off + 4, toFixed16(actor.anchor.z ?? 0), true);
      off += ANCHOR_BYTES;
    }
  }
  return buffer;
}

function weaponCode(weapon) {
  if (typeof weapon === 'number') return weapon & 0xff;
  return WEAPON_CODES[weapon] ?? 0;
}

/**
 * Unpack a state batch. Returns null for anything that is not a state packet
 * of a version we know, so a peer on an older build cannot throw here.
 *
 * @param {ArrayBuffer|ArrayBufferView} data
 * @returns {{ seq: number, actors: Array<object> }|null}
 */
export function unpackState(data) {
  const view = data instanceof DataView
    ? data
    : ArrayBuffer.isView(data)
      ? new DataView(data.buffer, data.byteOffset, data.byteLength)
      : new DataView(data);
  if (view.byteLength < HEADER_BYTES) return null;
  if (view.getUint8(0) !== MAGIC || view.getUint8(1) !== VERSION) return null;
  const count = view.getUint8(2);
  const seq = view.getUint16(3, true);

  const actors = [];
  let off = HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    if (off + ACTOR_BYTES > view.byteLength) return null;
    const flags = view.getUint8(off + 2);
    const grappling = (flags & FLAG.GRAPPLING) !== 0;
    if (grappling && off + ACTOR_BYTES + ANCHOR_BYTES > view.byteLength) return null;
    const actor = {
      id: view.getUint16(off, true),
      flags,
      hp: view.getUint8(off + 3),
      weapon: WEAPON_NAMES[view.getUint8(off + 4)] ?? WEAPON_NAMES[0],
      x: fromFixed16(view.getInt16(off + 5, true)),
      y: fromFixed16(view.getInt16(off + 7, true)),
      z: fromFixed16(view.getInt16(off + 9, true)),
      yaw: unpackYaw(view.getUint16(off + 11, true)),
      pitch: unpackPitch(view.getInt16(off + 13, true)),
      vx: fromFixed16(view.getInt16(off + 15, true)),
      vy: fromFixed16(view.getInt16(off + 17, true)),
      vz: fromFixed16(view.getInt16(off + 19, true)),
      grounded: (flags & FLAG.GROUNDED) !== 0,
      grappling,
      sprinting: (flags & FLAG.SPRINTING) !== 0,
      dead: (flags & FLAG.DEAD) !== 0,
      bot: (flags & FLAG.BOT) !== 0,
      firing: (flags & FLAG.FIRING) !== 0,
      anchor: null,
    };
    off += ACTOR_BYTES;
    if (grappling) {
      actor.anchor = {
        x: fromFixed16(view.getInt16(off, true)),
        y: fromFixed16(view.getInt16(off + 2, true)),
        z: fromFixed16(view.getInt16(off + 4, true)),
      };
      off += ANCHOR_BYTES;
    }
    actors.push(actor);
  }
  return { seq, actors };
}

// --------------------------------------------------------------------------
// Events: small JSON on channel 2
// --------------------------------------------------------------------------

export const EVENT = {
  JOIN: 'join',
  LEAVE: 'leave',
  SHOT: 'shot',
  HIT: 'hit',
  KILL: 'kill',
  ROUND: 'round',
};

export const MAX_NAME_LENGTH = 16;

/** Strip anything that would not draw as a clean name tag, then trim to 16. */
export function sanitizeName(raw) {
  const text = String(raw ?? '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, MAX_NAME_LENGTH) || 'DRAFTER';
}

/** Announce yourself. Sent on join and again whenever a new peer arrives. */
export function evJoin({ id, name, bot = false, score = 0, kills = 0, deaths = 0 }) {
  return { t: EVENT.JOIN, id, name: sanitizeName(name), bot, score, kills, deaths };
}

/** Announce an actor going away. Humans leave via the relay; bots leave via this. */
export function evLeave({ id, reason = 'left' }) {
  return { t: EVENT.LEAVE, id, reason };
}

/** A shot was fired. Cosmetic: the tracer and the muzzle kick for everyone else. */
export function evShot({ id, from, dir, weapon, seq = 0 }) {
  return {
    t: EVENT.SHOT,
    id,
    x: round3(from.x),
    y: round3(from.y),
    z: round3(from.z),
    dx: round4(dir.x),
    dy: round4(dir.y),
    dz: round4(dir.z),
    w: weaponCode(weapon),
    seq,
  };
}

/** Shooter authoritative: "I hit you for this much". The victim applies it. */
export function evHit({ id, target, damage, headshot = false, seq = 0 }) {
  return { t: EVENT.HIT, id, target, dmg: Math.max(0, Math.round(damage)), head: headshot, seq };
}

/** The victim confirms its own death, so the scoreboard has one source. */
export function evKill({ id, target, weapon, headshot = false }) {
  return { t: EVENT.KILL, id, target, w: weaponCode(weapon), head: headshot };
}

/** Host only: the round clock. phase is 'running' or 'scoreboard'. */
export function evRound({ round, phase, remaining, scores = [] }) {
  return { t: EVENT.ROUND, round, phase, remaining: round3(remaining), scores };
}

function round3(v) {
  return Math.round((v ?? 0) * 1000) / 1000;
}

function round4(v) {
  return Math.round((v ?? 0) * 10000) / 10000;
}

const encoder = typeof TextEncoder === 'undefined' ? null : new TextEncoder();
const decoder = typeof TextDecoder === 'undefined' ? null : new TextDecoder();

/** JSON event to the bytes that go in a channel 2 payload. */
export function encodeEvent(event) {
  const json = JSON.stringify(event);
  return encoder ? encoder.encode(json) : Uint8Array.from(Buffer.from(json, 'utf8'));
}

/** Channel 2 payload back to an event, or null if it is not usable. */
export function decodeEvent(bytes) {
  try {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const json = decoder ? decoder.decode(view) : Buffer.from(view).toString('utf8');
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.t !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}
