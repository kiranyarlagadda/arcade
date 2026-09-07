# Deploying the Blueprint relay

Nothing in this directory has been run. It is written so Kiran can read it,
change the hostname, and run the playbook when he wants to.

> `~/Workspace/vps-ansible` was not mounted when this was written (the TrueNAS
> SMB share was offline), so the role and the group_vars entries live here
> under `deploy/ansible/` instead of in the automation repo. Copy them across
> once the share is back: see "Moving this into vps-ansible" at the bottom.

## What gets deployed

| Thing | Value |
|---|---|
| Compose project | `edge-arcade-relay` |
| Container | `edge-arcade-relay` |
| Image | `node:22-alpine`, no build step |
| App directory on the VPS | `/opt/edge-stack/arcade-relay` (bind mounted read only) |
| Listen | `127.0.0.1:8787`, plus the `pangolin` network for Traefik |
| Memory | `mem_limit: 128m`, the process itself sits near 57 MB RSS |
| Restart | `unless-stopped` |
| Logs | json-file, 5 MB by 3 files |
| Health | `GET /health` returns JSON with room and connection counts |

The relay holds no state worth persisting, so there is no volume and a restart
costs nothing but the players in a room reconnecting, which the client does on
its own.

## Steps

1. **Sync the app.** Copy `relay/` from the arcade repo to
   `/opt/edge-stack/arcade-relay` on the VPS. `server.js`, `package.json`, and
   `package-lock.json` are the only files the container needs. The test
   directory and `loadtest.js` can come along, they are never loaded.

2. **Install the one dependency.** The bind mount is read only, so
   `node_modules` is built on the host before the container starts:

   ```
   docker run --rm -v /opt/edge-stack/arcade-relay:/app -w /app \
     node:22-alpine npm ci --omit=dev
   ```

3. **Bring it up.**

   ```
   cd /opt/edge-stack/arcade-relay/deploy/compose/arcade-relay
   cp .env.example .env      # edit if any cap needs to move
   docker compose -p edge-arcade-relay up -d
   ```

   Mind the project name. As with `edge-static-site`, a bare `docker compose
   up` in that directory picks the directory name and collides on the
   container name.

4. **Check it.**

   ```
   curl -s http://127.0.0.1:8787/health | jq
   docker logs edge-arcade-relay --tail 20
   ```

   `/health` should return `{"ok":true,"rooms":0,"connections":0,...}` and the
   log should have one JSON line per event, starting with `"ev":"listen"`.

## Pangolin resource

The relay needs a **public resource**, not a protected one. Browser WebSocket
clients cannot follow an SSO redirect, and there is nothing behind this
hostname but a fan-out socket with hard caps, so SSO buys nothing here. This is
the same reasoning as the AI gateway resource in `ai-gateway-public`, and it
sidesteps the known Pangolin limitation where a protected resource cannot have
one public path.

- **Hostname:** `relay.venomwckd.dev` as a placeholder. Kiran decides; the
  alternative is a subdomain of `kiranyarlagadda.dev`, which would put the
  relay on the same apex as the site that embeds the game. Whatever is picked
  goes in three places: this file, the `relay` game param default in
  `src/games/blueprint/index.js`, and the Uptime Kuma public monitor.
- **Type:** HTTP resource, public, no auth.
- **Target:** `edge-arcade-relay:8787` on the `pangolin` network. Local target,
  not a Newt site, since the relay runs on the VPS itself.
- **WebSocket:** must be allowed. Traefik passes upgrades through by default;
  confirm with `curl -i -H 'Connection: Upgrade' -H 'Upgrade: websocket' ...`
  returning 101 rather than 200.
- **Path rules** (allow list, in this order):
  - allow `/room/*`
  - allow `/health`
  - deny `*`

  Allow and deny rules on a public resource do work, unlike the public-path-on-
  a-protected-resource case. Nothing else is served, but the deny keeps a
  future route from leaking by accident.
- **Client URL:** `wss://relay.venomwckd.dev`. The client appends `/room/open`.

## Uptime Kuma

`uptime-kuma-monitor.json` has two monitors, local and public. Add them through
the Kuma UI or to the monitor list in
`ansible/group_vars/vps_edge.yml`, next to the existing ones. Both notify the
`ops-alerts` ntfy topic.

The local monitor uses a json-query on `$.ok` so a process that is listening
but wedged still fails. Keep the interval at 60 s or slower: a game relay does
not need second-level monitoring and the box is a 2 vCPU RackNerd.

## Cost on the box

Measured with `loadtest.js`, eight clients in one room at 20 Hz for thirty
seconds, on an M-series Mac:

- 57 MB RSS, 9 MB of that JavaScript heap, well inside the 128 MB limit
- 2.3% of one core on average, 4.0% peak, and that includes the once-a-second
  `/health` poll the load test makes
- 100 KB/s out of the relay in total, 12.5 KB/s per client down, 1.8 KB/s up

A full six rooms of eight would be roughly six times that fan-out, which is
still under 1 MB/s and a fraction of one of the two cores. Memory is flat: the
relay allocates nothing per message beyond the buffer `ws` already handed it.

## Moving this into vps-ansible

When `~/Workspace` is mounted again:

1. Copy `deploy/compose/arcade-relay/` to `vps-ansible/compose/arcade-relay/`.
2. Copy `deploy/ansible/roles/arcade_relay/` to `vps-ansible/ansible/roles/arcade_relay/`.
3. Merge `deploy/ansible/group_vars/vps_edge.arcade-relay.yml` into
   `vps-ansible/ansible/group_vars/vps_edge.yml`, including the two Uptime Kuma
   monitor entries.
4. Add `arcade_relay` to the role list in the `vps_edge` play.
5. Run with `--check --diff` first. Do not run it as part of another change.

Then add a row to `30 Wiki/Tools/vps-edge.md` under Services, and a route line
under Public Routes, once it is actually live.
