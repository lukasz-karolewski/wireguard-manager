# ADR 0001: Agent-based config distribution (replacing SSH)

- Status: Accepted
- Date: 2026-12-11

## Context

wireguard-manager distributed site configs by shelling out to `ssh` from the app container: `sudo -n cat` to
read, a `/tmp` staging file plus a hand-maintained sudoers rule to write. This proved fragile and is currently
broken. It also:

- only wrote the file; applying it depended on a separately documented `wireguard-reload.path` systemd unit,
  which runs `wg syncconf` and so never applies `[Interface]` changes (Address, PostUp, ...);
- required the container to hold an SSH key that is effectively root on every site;
- required the master DB to hold every site's WireGuard private key;
- cached remote state with a 1h TTL, so "needs update" was often stale.

## Decision

Every site — including the hub host the app runs on — runs a small **agent** that connects out to the master.

### Transport

- The agent reaches the master **only through the WireGuard tunnel**, at a plain-HTTP "Agent endpoint"
  (`http://<hub-tunnel-ip>:8888`) configured once in Settings. WireGuard already encrypts; no TLS inside the
  tunnel. We accept that a bad config can cut the agent off; rollback (below) is the mitigation.
- **SSE + POST**, not WebSocket (App Router route handlers support SSE without a custom server):
  - SSE stream (master → agent): on connect, sends the site's current desired release; pushes again on every
    Deploy; heartbeat every ~25s. Fan-out via an in-process event emitter (single container).
  - Release fetch (agent → master): returns the rendered config for a release.
  - Status POST (agent → master): applied release/hash, apply result, drift, peer status, agent version.
  - The agent reconnects with exponential backoff and reconciles on every connect, so missed events are harmless.

### Auth

- Bearer per-site agent credential, stored only as a hash, revocable/rotatable from the UI.
- Additionally, the request source IP must equal the site's tunnel address (localhost allowed for the hub's own
  agent). WireGuard's AllowedIPs makes this cryptographically meaningful. If Docker's published port does not
  preserve source IPs in a given deployment, the check is skipped rather than breaking auth.
  - In practice the master can only read the source address from `x-forwarded-for`, which Next.js fills in only
    when the client sent none, so a client can forge it. The check therefore ships off
    (`AGENT_SOURCE_IP_CHECK=off`, the skip above) and is opt-in for deployments behind a trusted proxy that
    appends the real peer address.

### Keys

- Site private keys live only on the site (`/etc/wg-agent/`). The master renders configs **without**
  `PrivateKey`; the agent injects it locally. Hashes are computed over the rendered (key-less) config so both
  sides hash identical bytes.
- `Site.privateKey` is nulled per site on enrollment and the column dropped once all sites are migrated.

### Enrollment (no public endpoint)

1. Installer (from public GitHub releases) installs the binary + systemd unit, generates a key pair (or, with
   `--adopt`, takes the `PrivateKey` from the existing `wg0.conf`; `--fresh-key` forces a new one), disables
   `wireguard-reload.path`, prints the public key.
2. Admin pastes the public key into the site's "Enroll agent" UI. The master verifies it (must match
   `Site.publicKey` when adopting), issues a credential, and renders a bootstrap bundle (key-less config,
   credential, agent endpoint).
3. Admin runs the one-shot `wg-agent enroll <bundle>` on the site; the tunnel comes up and the agent connects.

### Apply lifecycle

- Deploys are explicit: Deploy creates a `Release`, which is the desired state the agent pulls.
- Agent writes the config (keeping `.bak`), then applies: `wg syncconf` when only `[Peer]` sections changed,
  `systemctl restart wg-quick@<iface>` when `[Interface]` changed.
- Watchdog: if the SSE stream to the master is not re-established within 90s (configurable), restore `.bak`,
  re-apply, and report `rolled_back` once connected.
- Drift (on-disk config ≠ last applied) is reported, never auto-overwritten.

### Agent implementation

- Go, static binaries for linux/arm64 and linux/amd64 (sites are typically Raspberry Pi on Ubuntu + systemd),
  living in this repo, built and attached to GitHub releases by CI. Runs as root.
- The UI shows the agent version and a copyable upgrade command. Originally there was no self-update; since
  2026-12-22 the agent can update itself, see [ADR 0002](0002-agent-self-update.md).

### Data model

- New 1:1 `Agent` (runtime state) separate from `Site` (WireGuard intent).
- `Release` gains apply status (`pending` / `applied` / `failed` / `rolled_back`) and `appliedAt`.
- `Site` loses `hostname` and `remoteConfig*`; `configPath` becomes `interfaceName` (default `wg0`).

### Rollout

SSH is already broken, so it is removed outright in the first PR (code, README sudoers section, `~/.ssh` and
`/etc/wireguard` container mounts). Two PRs: (1) master side, (2) agent + installer + migration doc/scripts + CI.

## Consequences

- No inbound ports or SSH keys on sites; the app container no longer needs host WireGuard or SSH access.
- A DB leak no longer exposes site private keys.
- Config is actually applied, with rollback and live status instead of a stale 1h cache.
- New moving part: a Go agent with its own release pipeline and a protocol spec that both sides test against.
- Tunnel-only transport means a site whose tunnel is broken beyond rollback needs manual (console) recovery.
