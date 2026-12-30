# wireguard-manager

Helps to setup multi-way site-to-site and manage client configs. Works well for single site too.

## Network architecture

- each site has to have unique private address space ideally from 192.168.0.0/16 range
- VPN uses 172.16.0.0/16 network
- each site gets a /24 segment assigned, from 172.16.0.0/16 range
- clients get an address at each site, and couple of useful predefined configs:
  - local only
  - local only, pihole dns
  - redirect-all, vpn dns
  - redirect-all, pihole dns

## Deployment

Setup has 2 main steps:

1. deploy and configure wireguard-manager on local server using docker compose
2. configure routing (enable packet forwarding, adjust firewall, add static routes on router)

### Config distribution (agents)

Configs reach each site, including the hub, through a small **agent** (`wg-agent`, a static Go binary run by
systemd as root) installed on that site. The agent connects out to wireguard-manager **through the WireGuard
tunnel**, so sites need no inbound ports, no SSH access, and no sudoers rules.

- Changes are applied only when you **Deploy** a site. Each Deploy creates a release (the desired config) that
  is pushed to the site's agent over a live connection.
- The agent writes the config (keeping a `.bak`) and applies it: `wg syncconf` when only peers changed, a
  restart of `wg-quick@<iface>` when the `[Interface]` section changed.
- If the agent cannot reconnect within ~90s after applying, it restores the previous config and reports the
  release as rolled back. A config bad enough to survive this needs console access to fix.
- The site UI shows each release's status (pending / applied / failed / rolled back), the agent's version,
  peer status, and **drift** (the on-disk config was edited outside wireguard-manager). Drift is reported,
  never overwritten automatically.
- The agent can **update itself** to new releases of this repository, when you click **Update now** or, with
  **Update automatically** turned on for the site (off by default), on its own. It goes back to the version it had
  if the new one can't work with wireguard-manager. See
  [Upgrading the agent](docs/agent-migration.md#upgrading-the-agent).

Background: [ADR 0001](docs/adr/0001-agent-based-config-distribution.md). Wire protocol:
[`docs/agent-protocol.md`](docs/agent-protocol.md). Migrating existing SSH-managed sites, re-keying, recovery
and agent releases: [`docs/agent-migration.md`](docs/agent-migration.md).

### Step 1 - deploy and configure wireguard-manager

#### Deploy in the main site using docker-compose.yaml

Only `docker-compose.yaml` (plus an `.env` with `AUTH_SECRET`, `AUTH_URL`, `GOOGLE_ID`, `GOOGLE_SECRET`) is needed on the host; no source checkout. Both the migration job and the app run from the published `lkarolewski/wg-manager` image, so they are always the same version.

    docker compose pull && docker compose up -d

Every green CI run on `master` publishes `lkarolewski/wg-manager:latest` and `:vYY.MM.DD.<sha>`. To pin a version, set `WG_MANAGER_TAG=v26.12.11.abc1234` in `.env`.

#### Set the Agent endpoint

In **Settings**, set **Agent endpoint** to the URL agents use to reach wireguard-manager through the tunnel:
the hub's tunnel address plus the published port, e.g. `http://10.13.1.1:8888`. It is plain HTTP on purpose:
WireGuard already encrypts the traffic. Do not expose this port outside the tunnel/LAN.

#### Enroll a site's agent

1. On the site, run the installer from the GitHub release. It installs `wg-agent` and its systemd unit,
   generates a key pair (`--adopt` reuses the `PrivateKey` from an existing `wg0.conf`; `--fresh-key` forces a
   new one), and prints the public key.
2. In the site's **Enroll agent** dialog, paste the public key. wireguard-manager issues an agent credential and
   shows a one-line bootstrap bundle.
3. On the site, run `wg-agent enroll <bundle>`. The tunnel comes up, the agent connects, and the site's
   current release is applied.

The credential can be rotated or revoked from the UI; a revoked agent must be re-enrolled.

### Step 2 - configure routing

## Security model

wireguard-manager has no roles: **every signed-in user has full administrative control**, and that extends to
the hosts it manages.

- **PostUp / PostDown run as root on sites.** These values are written into the generated config and executed
  by `wg-quick` via the site's agent, which runs as root. Anyone who can sign in can therefore run arbitrary
  commands as root on every enrolled site, including the hub. This is intentional (it is how WireGuard hooks
  work), so only grant sign-in access to people you would trust with root on those hosts.
- **Agent releases run as root on sites.** On sites with automatic updates turned on, agents install new GitHub
  releases of this repository without asking, so anyone who can publish a release here (or merge a change to
  `agent/`) can run code as root there. The setting is off by default.
- **No host access from the container.** The container holds no SSH keys and does not mount `/etc/wireguard`
  or `~/.ssh`; compromising the app does not directly grant a shell on any host.
- **Site private keys stay on the site.** After enrollment a site's private key lives only in
  `/etc/wg-agent/` on that site; wireguard-manager serves configs without `PrivateKey` and clears the stored
  key from the database. Sites not yet enrolled, and all **client** private keys, are still stored in the
  SQLite database (`prod.db`); protect and back it up accordingly.
- **Preshared keys.** They protect recorded traffic against future quantum computers. New clients get one; add them to
  existing clients and to links between sites on their pages. They are stored in `prod.db`, including in past releases.
  Sites receive them encrypted with ML-KEM, which needs `agent-v0.1.5`. See `docs/adr/0003-preshared-keys.md` and
  `docs/adr/0004-sealed-releases.md`, including what this doesn't protect.
- **Agent authentication.** Each agent authenticates with a per-site bearer credential, stored only as a
  hash and revocable from the UI. The Agent endpoint is plain HTTP and is meant to be reachable only through
  the WireGuard tunnel.
- **Source-IP check (opt-in).** Off by default: the agent credential is the security boundary. The master can
  only read an agent's source address from `x-forwarded-for`, which a client can set itself, so requiring the
  site's tunnel address is meaningful only behind a trusted reverse proxy that appends the real peer address.
  In that setup, `AGENT_SOURCE_IP_CHECK=on` adds defence in depth. Details in `docs/agent-protocol.md`
  (Source IP).

## Persistance/backup

sql lite db is stored in prod.db file

## roadmap

- check for ip conflicts, right now clients start getting assigned with a x.x.x.1 address which is the same as for the site server

- ipv6 subnets
  - https://simpledns.plus/private-ipv6
  - https://computering.tastytea.de/posts/wireguard-vpn-with-2-or-more-subnets/
- wg status integration
  https://github.com/vx3r/wg-gen-web
  https://github.com/jamescun/wg-api
