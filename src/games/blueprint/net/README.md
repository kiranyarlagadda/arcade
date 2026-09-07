# Blueprint online: the net module

Free-for-all deathmatch on the same construction site. Up to eight humans in a
room, bots filling to four combatants, five minute rounds, and a relay on the
VPS that knows nothing about any of it.

```
net/
  codec.js   binary state packing and JSON event builders, pure
  relay.js   the socket: envelope, reconnect, room join, event emitter
  lobby.js   host election, host migration, round clock, scoreboard, pure
../bots.js   bots on the grunt behaviour, fill rule, handoff seeds
```

The relay itself lives in `relay/` at the repo root and has its own README.

## The shape of it

Nothing is simulated on the server. The relay copies bytes between sockets.

- **Each human owns its own player.** Position, look, health, and its own
  shots. Nobody corrects anybody.
- **Shots are shooter authoritative.** You say you hit me, I take the damage.
  This is what casual browser shooters do and it needs no server. A modified
  client can claim kills; for an open lobby among friends that is the trade.
- **The oldest human is host.** It runs the bots and the round clock, and
  nothing else. It is not an authority over other players.
- **20 Hz state, binary.** Events are JSON and rare.
- **Remote players are drawn 100 ms behind**, interpolated between the last two
  state packets, which is what makes a 20 Hz feed look smooth.

## Wire protocol

Everything rides the relay's four byte envelope, which `relay.js` owns:

```
byte 0   op        0x01 to all, 0x02 to one peer, 0x81 from a peer
byte 1   channel   1 binary state, 2 JSON event
byte 2   peer id low     target going out, sender coming in
byte 3   peer id high
byte 4+  payload
```

### Channel 1: state

`codec.packState(actors, seq)` packs a batch. One message per network tick
carries the local player and, on the host, every bot it owns.

```
header   magic 0xB1 u8, version u8, count u8, seq u16          5 bytes
actor    id u16, flags u8, hp u8, weapon u8                    5 bytes
         x i16, y i16, z i16                                   6 bytes
         yaw u16, pitch i16                                    4 bytes
         vx i16, vy i16, vz i16                                6 bytes
         anchor x i16, y i16, z i16                            6 bytes, only when GRAPPLING
```

21 bytes an actor, 27 while grappling. Positions and velocities are fixed point
at 1/128 of a metre, so the world runs to plus or minus 255.99 m with 7.8 mm
steps. A host sending itself plus three bots sends 89 bytes, well inside the
relay's 1 KB message cap; eight actors is 173.

| Flag | Bit | Meaning |
|---|---|---|
| `GROUNDED` | 1 | feet on something |
| `GRAPPLING` | 2 | rope out, anchor follows the record |
| `SPRINTING` | 4 | for the remote figure's stride |
| `DEAD` | 8 | draw the tip-over, do not hit test |
| `BOT` | 16 | scoreboard row is a bot |
| `FIRING` | 32 | muzzle flash on the remote viewmodel |

Precision bounds, exported as `POS_EPSILON` and friends and asserted in
`test/blueprint-codec.test.js`: 3.9 mm on position and velocity, 4.8e-5 rad on
yaw, 2.4e-5 rad on pitch. `GRAPPLING` without an anchor is dropped rather than
written as zeroes, and `unpackState` returns `null` for anything malformed or
from a version it does not know, so a peer on an older build cannot throw.

### Channel 2: events

JSON, built by the `ev*` helpers, encoded with `encodeEvent`.

| Event | Sent by | Fields | What the receiver does |
|---|---|---|---|
| `join` | everyone, on join and whenever a new peer arrives | `id, name, bot, score, kills, deaths` | add a scoreboard row, learn the name tag |
| `leave` | the host, for a bot standing down | `id, reason` | drop the row and the figure |
| `shot` | the shooter | `id, x y z, dx dy dz, w, seq` | cosmetic: tracer, muzzle flash |
| `hit` | the shooter | `id, target, dmg, head, seq` | if `target` is you, take the damage |
| `kill` | the victim | `id` (killer), `target` (the victim), `w, head` | score it, once |
| `round` | the host | `round, phase, remaining, scores` | follow the clock |

Two rules keep the scoreboard honest without a server: **only the shooter sends
`hit`**, and **only the victim sends `kill`**. So a death is counted exactly
once, by the one client that cannot be wrong about it.

Names are sanitised by `sanitizeName`: printable ASCII, whitespace collapsed,
16 characters, defaulting to `DRAFTER`.

### Relay control

Text frames from the relay, surfaced by `relay.js` as events: `welcome`,
`join`, `leave`, `error`. `welcome` carries your `id`, your `order`, the room
code, the peers already there with their orders, and the caps. Close codes are
in `relay/README.md`; `relay.js` retries 4007 and 4010 and treats the rest as
fatal.

## Host and bot ownership

**Election.** The relay hands every joiner an `order` that starts at 1 per room
and never repeats. The host is the human with the lowest order. Every client
computes this from the same peer list, so nobody has to agree with anybody: the
answer is a function of the room, not a negotiation.

**What the host does, and only the host:**

- runs `updateBots` and broadcasts the bots inside its own state packet
- runs `reconcileBots` so the roster fills to four combatants and stands down
  one at a time as humans join
- runs the round clock and broadcasts `round` events
- broadcasts a bot snapshot (`botSeeds`) every couple of seconds

**Migration.** When the host leaves, the relay sends `leave` to the room and
every client removes that peer. The next lowest order is now the host, and
`lobby.removePeer` returns a `host-change` event; on the machine that inherited
it, an `adopt-bots` event follows with the last snapshot it stashed.
`restoreBots(seeds)` rebuilds the roster with the same ids, the same positions,
and the same health, skipping the draft-in reveal because those figures are
already on the sheet. Scoreboard rows survive because they are keyed on the
same ids.

**Bot ids** live at `0xFF00` and up, above anything the relay hands a human.

**Fill rule.** `desiredBotCount(humans) = max(0, 4 - humans)`. One change per
`reconcileBots` call, so a filling lobby drains a bot at a time.

## Integration checklist for index.js

The net module is finished and tested. Wiring `online` into `index.js` is the
next agent's hour. Nothing below touches a file this module owns.

**1. The params.** Add to `meta.params`:

```js
mode:  { type: 'select', label: 'Mode', default: 'solo', options: ['solo', 'online'] },
relay: { type: 'string', label: 'Relay', default: DEFAULT_RELAY_URL },
room:  { type: 'string', label: 'Room', default: 'open' },
name:  { type: 'string', label: 'Name', default: '' },
```

`relay` is a param so the demo can point at `ws://localhost:8787`. `name` is
sanitised with `sanitizeName` and stored through `saveOptions`, the same way
`difficulty` already is via `initial()`.

**2. The imports.**

```js
import { connectRelay, DEFAULT_RELAY_URL } from './net/relay.js';
import {
  packState, unpackState, encodeEvent, decodeEvent, sanitizeName, CHANNEL, EVENT,
  evJoin, evShot, evHit, evKill, evRound,
} from './net/codec.js';
import { makeLobby, ROUND_SECONDS } from './net/lobby.js';
import {
  makeBot, updateBots, reconcileBots, restoreBots, botSeeds, botToActor, damageBot,
} from './bots.js';
```

**3. State to add** next to `enemies` and `projectiles`:

```js
let net = null;        // connectRelay handle
let lobby = null;      // makeLobby handle
let bots = [];         // host only
let remotes = new Map();   // id -> { actor, previous, at, previousAt, name, figure }
let netAccumulator = 0;
let netSeq = 0;
let snapshotAccumulator = 0;
```

**4. `startRun()`.** After the existing reset, when `current.mode === 'online'`:

- `net = connectRelay({ url: current.relay, room: current.room })`
- on `welcome`: `lobby = makeLobby({ selfId: msg.id, selfOrder: msg.order, selfName: myName })`,
  then `msg.peers.forEach((p) => lobby.addPeer(p))`, then broadcast
  `evJoin({ id: msg.id, name: myName })`
- on `join`: `lobby.addPeer(msg)` and re-broadcast your own `evJoin` so the new
  peer learns your name; act on any `host-change` and `adopt-bots` it returns
- on `leave`: `lobby.removePeer(msg.id)`, drop the remote, and act on the
  events the same way. `adopt-bots` means `bots = restoreBots(ev.seeds, { difficulty: difficulty() })`
- on `state`: `unpackState(packet.payload)`, and for each actor store it in
  `remotes` with `previous` set to the last one and `at` set to `now`
- on `event`: `decodeEvent(packet.payload)` and switch on `t` (see step 7)
- on `close` with `willRetry === false`: leave the run with a banner

Do not start the relay until the run starts, and never in idle: the idle screen
must not hold a socket open.

**5. `update(dt, now)`.** Only when online, after the existing player update:

```js
if (lobby?.isHost()) {
  reconcileBots(bots, lobby.humanCount(), botCtx());   // once a second is enough
  const events = updateBots(bots, botCtx(), dt);
  // 'shoot' events become projectiles exactly like an enemy's do
  // 'respawn' and 'grapple' are cosmetic for everyone else
  for (const ev of lobby.tick(dt)) { /* round-end, round-start banners */ }
}
netAccumulator += dt;
if (netAccumulator >= 1 / 20) {
  netAccumulator = 0;
  const actors = [playerToActor()];
  if (lobby?.isHost()) for (const bot of bots) actors.push(botToActor(bot));
  net.sendState(packState(actors, netSeq++));
}
```

`botCtx()` returns `{ level: LEVEL, spawns: SPAWNS, waypoints: SPAWNS, combatants, difficulty: difficulty(), rng: Math.random, grapple }`
where `combatants` is the local player plus every remote plus every bot as
`{ id, x, y, z, dead }`.

`playerToActor()` maps `player` straight across; the only field that needs
thought is the anchor, which is already the right shape:

```js
grappling: player.grapple !== null,
anchor: player.grapple?.anchor ?? null,
```

The bot grapple hook is optional. A good one casts from the bot's eye toward
its target and up, and returns the anchor:

```js
function grapple(bot, target) {
  const dir = normalize({ x: target.x - bot.enemy.x, y: 14, z: target.z - bot.enemy.z });
  const hit = grappleCast(enemyEye(bot.enemy), dir, BOXES, GRAPPLE.range);
  if (!hit) return null;
  bot.enemy.vy = 9;                 // a hop toward the anchor, not a full rope sim
  return hit.point;
}
```

Returning `null` skips it, and leaving the hook out entirely is fine: bots
never grapple and nothing else changes.

**6. `fire(now)`.** The existing loop already finds the nearest hit among
`enemies`. Extend the same loop over bots (`bot.enemy` is an enemy, so
`enemyHead`, `enemyShape`, and `damageEnemy` all work on it) and over remote
players (a cylinder at `PLAYER_SHAPE` with a head sphere at `EYE_HEIGHT`).
Then, when online:

- always broadcast `evShot({ id: myId, from: eye, dir, weapon: weaponId })`
- if the victim is a remote human, broadcast `evHit({ id: myId, target, damage, headshot })`
  and do **not** subtract its health locally; the victim does that and tells
  you the outcome
- if the victim is a bot and you are the host, apply `damageBot` locally; if
  you are not the host, send the `hit` and let the host apply it

**7. Incoming events.**

- `shot`: push an impact or tracer, cosmetic only
- `hit` with `target === myId`: `hurt(ev.dmg, from)`; if that takes you to zero,
  broadcast `evKill({ id: ev.id, target: myId, ... })` and respawn rather than
  ending the run
- `kill`: `lobby.recordKill(ev.id, ev.target)`
- `join`: `lobby.addPeer` if new, and remember the name for the tag
- `round`: `lobby.applyRound(ev)` when you are not the host

**8. Drawing.** A remote human draws with the existing `drawEnemy` if you hand
it an enemy-shaped object. Build one per remote and keep it, mutating position
each frame rather than rebuilding:

```js
const figure = {
  def: TYPES.grunt, x, y, z, vx, vz, state: actor.dead ? 'dead' : 'hunt',
  t: 0, phase: 0, facing: actor.yaw, fallDir: 1, hp: actor.hp, maxHp: MAX_HP,
  aimT: 0, windupT: -1, flash: 0,
};
```

Interpolate at `now - 100 ms` between `previous` and `actor`. Draw the name tag
above the head with `PALETTE.faint` and `FONT_MONO`, and the rope from
`actor.anchor` when `actor.grappling`. Sort remotes and bots into the same
back-to-front pass `drawScene` already does for enemies.

**9. HUD.** Room code, player count, and "bots fill to 4" on the idle screen
under the mode select. Tab holds the scoreboard: `lobby.scores()` is already
sorted and stable. The round clock is `lobby.state.remaining`.

**10. `endRun()` and `dispose()`.** `net?.close()` in both. `close()` is safe
to call twice, which is what the 50 cycle dispose audit needs. There is no
timer, observer, or listener left behind: the socket, the reconnect timer, and
the ping timer all die with it.

## Budget

The Phase 4 budget is 6 KB gzipped for this module. As it stands `codec.js`,
`relay.js`, and `lobby.js` are around 21 KB of source between them, most of it
comment, which gzips well under that. `bots.js` counts against the game's 24 KB
rather than this.

## Tests

- `test/blueprint-codec.test.js`, 23 tests: round trips, precision bounds,
  clamping, flags, the anchor, batches, junk input, event builders
- `test/blueprint-lobby.test.js`, 21 tests: host election, migration through a
  full room, snapshot adoption, the fill rule, the round clock, the scoreboard
- `test/blueprint-bots.test.js`, 29 tests: the fill rule, nearest target,
  roaming without shooting the scenery, respawn timing, the grapple hook and
  its cooldown, handoff seeds, and the codec round trip
- `relay/test/relay.test.js`, 33 tests: run separately with `npm test` in
  `relay/`
