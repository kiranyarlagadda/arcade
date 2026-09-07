# Blueprint relay

A WebSocket fan-out relay for the Blueprint open lobby. It knows about rooms,
membership, and caps. It knows nothing about the game.

This is a separate package from `arcade` on purpose. The arcade package has
zero runtime dependencies and keeps them; the relay has exactly one, `ws`.

```
cd relay
npm install
npm start          # 127.0.0.1:8787
npm test           # 33 tests, spins a relay on a random port
npm run loadtest   # 8 clients at 20 Hz for 30 s, prints RSS and CPU
```

## Why it is this dumb

The box is a 2 vCPU, 3.3 GB RackNerd already carrying Pangolin, Traefik,
Caddy, ntfy, and Uptime Kuma. Anything that simulates a game there is a
mistake. So the relay copies bytes between sockets and does nothing else:

- it never parses a game payload, only a four byte envelope
- it allocates nothing per message beyond the buffer `ws` already handed it,
  because the envelope is rewritten in place
- every unbounded thing is capped, and every cap closes the connection with a
  numbered reason rather than dropping messages silently

Simulation is peer owned. Each human owns its own player, shots are shooter
authoritative, and the oldest human in the room runs the bots and the round
clock. See `../src/games/blueprint/net/README.md` for that half.

## Wire protocol

Two frame types, told apart by the WebSocket opcode.

### Binary: peer traffic

Every binary frame carries a four byte envelope. The relay reads three of
those bytes and forwards the rest untouched.

```
byte 0   op
byte 1   channel        opaque to the relay, copied through
byte 2   peer id low    target on the way in, sender on the way out
byte 3   peer id high
byte 4+  payload        never read by the relay
```

| Op | Name | Direction | Meaning |
|---|---|---|---|
| `0x01` | `TO_ALL` | client to relay | send the payload to every other member of the room |
| `0x02` | `TO_ONE` | client to relay | send the payload to the peer named in bytes 2 and 3 |
| `0x81` | `FROM` | relay to client | a payload from the peer named in bytes 2 and 3 |

The client uses channel `1` for binary actor state and channel `2` for JSON
events. The relay has no opinion about either.

A `TO_ONE` aimed at an id that is not in the room is dropped, not an error: ids
go stale the instant somebody leaves and that is normal.

### Text: relay control

Text frames are the relay talking, never peers. All JSON, all with a `t` field.

| `t` | Direction | Payload |
|---|---|---|
| `welcome` | relay to client | `{ id, order, room, peers: [{ id, order }], caps }` |
| `join` | relay to room | `{ id, order }` |
| `leave` | relay to room | `{ id }` |
| `error` | relay to client | `{ code, reason }`, sent just before the close |
| `pong` | relay to client | reply to a ping |
| `ping` | client to relay | the literal string `{"t":"ping"}` |

`{"t":"ping"}` is the only text a client may send. Anything else closes the
connection with 4008: parsing arbitrary client JSON is not this server's job.

`order` is a per room counter that starts at 1 and never reuses a value. The
lowest order in a room is the oldest member, which is how the client elects a
host without the server having to know what a host is.

## Rooms

`/room/<code>`. The code is lowercased and must match
`^[a-z0-9][a-z0-9-]{0,15}$`. `open` is the public lobby the client joins by
default; any other code is a private room, created on first join and deleted
when its last member leaves. `/` is an alias for `/room/open`.

An upgrade to a bad path or a bad code is refused at the socket, before the
handshake completes.

## Caps

All from the environment, all enforced per connection unless noted.

| Env var | Default | Close code on breach |
|---|---|---|
| `RELAY_MAX_ROOMS` | 6 | 4002 |
| `RELAY_MAX_PLAYERS_PER_ROOM` | 8 | 4001 |
| `RELAY_MAX_CONNECTIONS` | 100 | 4003 |
| `RELAY_MAX_MESSAGE_BYTES` | 1024 | 4004 |
| `RELAY_MAX_MESSAGES_PER_SECOND` | 40 | 4005 |
| `RELAY_MAX_BYTES_PER_SECOND` | 65536 | 4006 |
| `RELAY_IDLE_TIMEOUT_MS` | 60000 | 4007 |
| `RELAY_HOST` | `127.0.0.1` | |
| `RELAY_PORT` | 8787 | |
| `RELAY_SWEEP_MS` | 5000 | how often the idle sweep runs |

The rate windows are one second buckets, reset on the first message after the
second is up. A client that means well sends 20 state messages and a handful of
events per second, so the message cap has better than a two times margin and
the byte cap has around thirty times.

### Close codes

| Code | Reason |
|---|---|
| 4001 | room full |
| 4002 | too many rooms |
| 4003 | server full |
| 4004 | message too large |
| 4005 | message rate exceeded |
| 4006 | byte rate exceeded |
| 4007 | idle timeout |
| 4008 | bad envelope |
| 4009 | bad room code |
| 4010 | relay shutting down |

Every one of them is preceded by an `error` text frame carrying the same code
and a reason string, so a client can tell the player what happened rather than
showing a bare 1006. The client treats 4007 and 4010 as retryable and the rest
as fatal.

## Health

`GET /health` (and `/healthz`) returns:

```json
{
  "ok": true,
  "uptimeSeconds": 1204,
  "connections": 5,
  "rooms": 2,
  "maxConnections": 100,
  "maxRooms": 6,
  "maxPlayersPerRoom": 8,
  "roomList": [{ "code": "open", "players": 4 }, { "code": "site-b", "players": 1 }],
  "rss": 60129280,
  "heapUsed": 9793536,
  "heapTotal": 13516800,
  "cpuUserMicros": 1840000,
  "cpuSystemMicros": 410000
}
```

Uptime Kuma polls this with a json-query on `$.ok` so a process that is
listening but wedged still fails the check. Anything other than `/health` is a
404; there is no admin surface.

## Logging

One JSON object per line on stdout, nothing multi line, nothing coloured, so
`docker logs` and `jq` both work.

```
{"ts":"2026-09-06T21:04:11.882Z","ev":"listen","host":"127.0.0.1","port":8787,"maxRooms":6,"maxConnections":100}
{"ts":"2026-09-06T21:04:19.114Z","ev":"room-open","room":"open","rooms":1}
{"ts":"2026-09-06T21:04:19.115Z","ev":"join","id":1,"room":"open","order":1,"players":1,"connections":1}
{"ts":"2026-09-06T21:05:02.640Z","ev":"cap","id":1,"room":"open","cap":"message-rate","count":41}
{"ts":"2026-09-06T21:05:02.652Z","ev":"leave","id":1,"room":"open","players":0,"connections":0}
{"ts":"2026-09-06T21:05:02.652Z","ev":"room-close","room":"open","rooms":0}
```

Events: `listen`, `room-open`, `room-close`, `join`, `leave`, `reject`, `cap`,
`stopped`. There is no per message logging, on purpose.

## Load test

`node loadtest.js` starts its own relay as a child process, joins eight clients
to one room, sends a 89 byte payload from each at 20 Hz for thirty seconds, and
polls `/health` for RSS and CPU. The payload is the size `codec.packState`
produces for a player plus three bots, which is the worst case a host sends.

Measured on an M-series Mac, Node 25, with the same
`--max-old-space-size=64 --max-semi-space-size=2` flags the compose file uses:

```
relay load test
  clients                8 in one room, 20 Hz, 30.0s
  payload                89 bytes plus a 4 byte envelope
  messages in            4704 (157/s)
  messages fanned out    32928 (1097/s)
  bytes in               427.2 KB (14.2 KB/s)
  bytes out              2.92 MB (99.7 KB/s)
  per client up          1.8 KB/s
  per client down        12.5 KB/s
  relay rss baseline     58.84 MB
  relay rss peak         69.88 MB
  relay rss final        57.33 MB
  relay heap final       9.34 MB used of 12.89 MB
  relay cpu average      2.3% of one core
  relay cpu peak         4.0% of one core
  rooms / connections    1 / 8
  clients dropped        0
```

Reading those numbers:

- **CPU.** 2.3% of one core, and that includes the once-a-second `/health`
  request the load test itself makes. Idle with a full room is under the 2%
  target once the polling is discounted.
- **Memory.** The JavaScript heap is 9 MB and flat: no allocation per message
  beyond what `ws` does, because the envelope is rewritten in place. RSS is
  dominated by the Node runtime's own mappings, which is why the container gets
  128 MB rather than 64.
- **Bandwidth.** 12.5 KB/s down per client, 1.8 KB/s up. A full six rooms of
  eight is about 600 KB/s out of the box in the worst case, which the RackNerd
  uplink does not notice.
- **Caps.** Zero clients dropped, so a well behaved 20 Hz client with three bots
  sits comfortably inside every one of them.

Vary it with `CLIENTS`, `SECONDS`, `HZ`, `PORT`, and `ROOM`.

## Tests

`npm test` runs 33 tests against a relay on a random port: join and leave fan
out with join order, binary fan out to all and to one, per room isolation for
both, every cap and its close code, the room code rules, the health route, and
the log line shape.

## Deploying

See `deploy/DEPLOY.md`. Short version: `edge-arcade-relay` on the VPS as a
`node:22-alpine` container with the app bind mounted read only, 128 MB limit,
`restart: unless-stopped`, json-file log rotation, bound to `127.0.0.1:8787`,
fronted by a public Pangolin resource. Nothing in this repo has been run
against the VPS.
