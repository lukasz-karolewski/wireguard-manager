# Agent protocol (v1)

Normative contract between the master (Next.js app) and the site agent (`wg-agent`, Go). Background and
rationale: [ADR 0001](adr/0001-agent-based-config-distribution.md).

Both sides test against the example payloads in [`protocol/fixtures/`](../protocol/fixtures). The TypeScript
schemas are in `src/server/agent/protocol.ts`; `src/server/agent/protocol.test.ts` validates every fixture. A
change to this document must update the fixtures, and therefore break whichever side was not updated.

## Conventions

- Base URL is the **Agent endpoint** from Settings, e.g. `http://10.13.1.1:8888`. Plain HTTP, reached only
  through the WireGuard tunnel (the hub's own agent can use `http://127.0.0.1:8888`).
- All JSON is UTF-8, `Content-Type: application/json`. Field names are camelCase. Unknown fields must be ignored
  by the receiver.
- `releaseId` is a positive integer (the master's `Release.id`).
- A **hash** is always 64 lowercase hex characters (see [Config hash](#config-hash)).
- Every non-2xx response has the body `{"error": "<human-readable message>"}`
  (fixture: `error.response.json`). Agents must not parse the message.

## Authentication

Every request carries:

```
Authorization: Bearer <credential>
```

- The credential is issued at enrollment: `wga_` followed by 43 base64url characters (32 random bytes,
  unpadded), e.g. `wga_3q2-7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`. The master stores only its sha256 hex
  digest and identifies the site by it.
- **Source-IP rule (opt-in, off by default):** with `AGENT_SOURCE_IP_CHECK=on`, the source address must equal
  the site's tunnel address (`<wg_network>.<siteId>.1`, e.g. `10.13.2.1` for site 2). Loopback (`127.0.0.1`,
  `::1`) is also accepted, for the hub's own agent. IPv4-mapped IPv6 (`::ffff:10.13.2.1`) is normalised before
  comparison. By default (`off`) auth relies on the credential alone: the master can only read the source
  address from `x-forwarded-for`, which a client can set itself unless a trusted proxy appends the real peer
  (see [Source IP](#source-ip)).

| Condition                                          | Status |
| -------------------------------------------------- | ------ |
| Missing / malformed `Authorization` header         | 401    |
| Unknown credential, or agent revoked               | 401    |
| Valid credential, source IP not allowed (check on) | 403    |

On 401 the agent must not retry faster than its normal backoff, and should log that it needs re-enrollment.

### Source IP

The master reads the source address from `x-forwarded-for` (last entry): Next.js route handlers cannot see the
socket, and Next.js fills that header with the socket address **only when the request has none**. A client can
therefore send its own `x-forwarded-for` and pass any source-IP check. So the check is **off by default** — the
credential is the security boundary — and should only be turned on (`AGENT_SOURCE_IP_CHECK=on`) when a trusted
reverse proxy in front of the master appends the real peer address to `x-forwarded-for` (and the tunnel
addresses reach that proxy unchanged). Even then it is defence in depth against a credential used from the
wrong site, not a boundary.

#### Behind Docker

If you turn the check on, note what the shipped `docker-compose.yaml` preserves. Measured with Docker 29 and the `docker-compose.yaml` port mapping (`8888:3000`, default bridge network,
default userland proxy), printing the socket peer inside the container:

| Client connects to                               | Container sees                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| Host's tunnel address (`wg0`, e.g. `172.16.1.1`) | that address — preserved (iptables DNAT)                             |
| Host's LAN address                               | the real client address — preserved                                  |
| `127.0.0.1` / `::1` on the host                  | the bridge gateway (`172.17.0.1`) — **not** preserved (docker-proxy) |

Traffic from remote sites arrives on the host's WireGuard interface and is DNAT'd to the container, so their
tunnel addresses are preserved. Loopback is not: with the check on, the hub's own agent must use the hub's
tunnel address as its Agent endpoint (e.g. `http://10.13.1.1:8888`). With the default (check off) the hub's
agent can use `http://127.0.0.1:8888`. Deployments that rewrite source addresses (rootless Docker, Docker
Desktop, a NAT'ing reverse proxy) must leave the check off.

## Endpoints

### `GET /api/agent/events` — SSE stream (master → agent)

Response: `200`, `Content-Type: text/event-stream`, `Cache-Control: no-cache`. The stream stays open.

1. Immediately on connect, the master sends a comment line `: connected`.
2. It then sends the site's settings as a `settings` event (fixture: `event.settings.json`), and again whenever they
   change: `{"autoUpdate": <bool>}` says whether the agent installs new agent releases on its own schedule. An
   agent that has received no settings treats it as `false`. Agents before `agent-v0.1.3` ignore the event.
3. If the site has at least one Release, it then sends the **current desired release** (the site's newest
   Release that is not `superseded`) as a `release` event. If the site has no Release yet, no event is sent until
   the first Deploy. A release that is not a key-less render (stored before agents existed) is never sent.
4. On every Deploy for this site, another `release` event is sent.
5. When an admin asks for an agent update, an `update` event (fixture: `event.update.json`) is sent, with `{}` as its
   data. The agent then looks for a newer agent release right away. It is not repeated on reconnect. Agents before
   `agent-v0.1.3` ignore it.
6. A heartbeat comment `: heartbeat` is sent about every **25 s**.

```
event: release
data: {"releaseId":42,"hash":"e7add7aa...f028"}

```

- The `data` of a `release` event is a single line of compact JSON matching `event.release.json`. No `id:` or `retry:` fields are sent;
  the agent owns its reconnect backoff (exponential with jitter).
- Events with an unknown `event:` name must be ignored by the agent.
- The master treats the agent as **online** while a stream is open and updates `lastSeenAt` on open, on close,
  and on each status POST. When the last stream for a site closes, the agent is **offline**.
- The agent treats ~60 s without any bytes (two missed heartbeats) as a dead connection and reconnects.
- Re-establishing this stream after an apply, and getting the status report that follows accepted, is what satisfies the
  agent's rollback watchdog (agents before `agent-v0.1.4` don't wait for the report).

Raw example of the first bytes of a stream: `events.stream.txt`.

### `GET /api/agent/releases/:releaseId` — release fetch

Response `200` (fixture: `release.response.json`):

```json
{ "releaseId": 42, "hash": "<hash>", "interfaceName": "wg0", "config": "<rendered key-less config>" }
```

- `404` if the release does not exist **or belongs to a different site** (indistinguishable on purpose).
- `400` if `:releaseId` is not a positive integer.
- `410` if the release can't be served to an agent (it is not a key-less render: stored before agents existed).
  Like any 4xx other than 401, the agent reports it `failed` and does not retry it.
- The agent must verify `sha256(config) == hash` and that `hash` equals the hash from the triggering event
  before writing anything; on mismatch it reports `applyResult: "failed"`.

### `POST /api/agent/releases/:releaseId` — sealed release fetch

The same release, encrypted for this one request, so that breaking the tunnel's Curve25519 later doesn't reveal it. Why:
[ADR 0004](adr/0004-sealed-releases.md). Agents use it since `agent-v0.1.5`.

Request (fixture: `sealed-release.request.json`): `{ "encapsulationKey": "<base64>" }`, an ML-KEM-1024 (FIPS 203)
encapsulation key of 1568 bytes. The agent generates a new key pair for every request and keeps it in memory only.

Response `200` (fixture: `sealed-release.response.json`), all fields standard padded base64:

| Field           | Content                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `kemCiphertext` | ML-KEM-1024 ciphertext (1568 bytes); decapsulates to the shared secret.       |
| `nonce`         | AES-GCM nonce (12 bytes).                                                     |
| `sealed`        | AES-256-GCM output: ciphertext followed by the 16-byte tag.                   |

- AES key: HKDF-SHA256 of the shared secret, empty salt, info `wireguard-manager sealed release v1`, 32 bytes.
- Additional data: `:releaseId` as decimal ASCII.
- Plaintext: the UTF-8 JSON body of `GET /api/agent/releases/:releaseId`, which the agent then checks in the same way.
- Errors are those of the `GET`, plus `400` for an invalid encapsulation key.
- A master from before this endpoint answers `405`; the agent then uses the `GET`.
- The master doesn't deploy a config with a preshared key that is new to the site while its agent is older than
  `agent-v0.1.5`, and answers `426` when such a release is requested with the `GET`.
- An answer the agent can't decrypt is reported `failed`, not retried.

### `POST /api/agent/status` — status report (agent → master)

Request body (fixtures: `status.request.*.json`):

| Field                | Type                                                 | Meaning                                                                                           |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `agentVersion`       | string                                               | `wg-agent` version, e.g. `0.1.0`.                                                                 |
| `appliedReleaseId`   | int \| null                                          | Release currently running on the site; `null` if none ever applied.                               |
| `appliedHash`        | hash \| null                                         | Hash of that release's key-less config.                                                           |
| `applyResult`        | `"applied"` \| `"failed"` \| `"rolled_back"` \| null | Outcome of the most recent apply attempt; `null` if none.                                         |
| `attemptedReleaseId` | int \| null                                          | Release the most recent apply attempt targeted. Equals `appliedReleaseId` when `applied`.         |
| `error`              | string (optional)                                    | stderr / reason; present when `applyResult` is `failed` or `rolled_back`.                         |
| `drift`              | boolean                                              | On-disk config differs from the last applied release (see [Hash parity](#hash-parity-and-drift)). |
| `peers`              | array                                                | One entry per peer from `wg show <iface> dump`.                                                   |

`peers[]`: `{ publicKey: string, endpoint: string | null, latestHandshake: int, rxBytes: int, txBytes: int }`.
`endpoint` is `null` when `wg` reports `(none)`. `latestHandshake` is Unix seconds, `0` = never. Counters are
non-negative integers.

Responses: `204` (no body) on success; `400` if the body fails validation. The master updates the site's
`Agent` row and sets `Release.status`/`appliedAt` for `attemptedReleaseId` from `applyResult`
(`applied` → `applied`, `failed` → `failed`, `rolled_back` → `rolled_back`). When a release is applied, the
site's older releases still `pending` become `superseded`: they were never applied and never will be.

Agents can update themselves (see [ADR 0002](adr/0002-agent-self-update.md)) and so can be newer than the master. A
new agent version must keep working with older masters; a change that can't needs a new major agent version.

The agent POSTs status on every SSE connect, after every apply attempt (including rollback), and periodically
(default every 60 s).

## Config rendering

The master renders site configs **without** a `PrivateKey` line. Canonical form:

- Lines are trimmed of leading/trailing whitespace; line separator is `\n` (never `\r\n`).
- Runs of blank lines are collapsed to a single blank line.
- No leading blank lines; the file ends with exactly one `\n`.
- Exactly one `[Interface]` section, first, followed by zero or more `[Peer]` sections.
- A `[Peer]` with a preshared key has a `PresharedKey` line right after `PublicKey`; one without has no such line. When
  the agent applies a config with `wg syncconf`, it must clear the key of peers without that line, since `wg` would
  keep it (agents before `agent-v0.1.4` don't). See [ADR 0003](adr/0003-preshared-keys.md).

Fixture: `site-config.conf`, rendered by the TS test from `site-config.input.json`.

### Config hash

`hash = lowercase_hex(sha256(utf8_bytes(config)))` over the exact key-less config bytes as served in
`release.response.json` `config` — no normalisation before hashing. Fixture: `site-config.sha256` (no trailing
newline) is the hash of `site-config.conf`.

### Private-key injection

The agent reads the site private key from `/etc/wg-agent/private.key` (base64, surrounding whitespace trimmed)
and inserts exactly one line

```
PrivateKey = <key>
```

immediately after the first line that is exactly `[Interface]`. Nothing else changes. If the received config
already contains a `PrivateKey` line, or has no `[Interface]` line, the agent rejects it (`failed`).
Fixtures: `site-private-key.txt` + `site-config.conf` → `site-config.injected.conf`.

### Hash parity and drift

To hash an on-disk config, the agent removes the line immediately following `[Interface]` if it starts with
`PrivateKey` (i.e. reverses the injection), then hashes the remaining bytes as above. Hashing
`site-config.injected.conf` this way yields `site-config.sha256`.

`drift = (hash of on-disk config) != appliedHash`. A missing or unreadable file counts as drift. Before any
release has been applied (`appliedHash` is `null`) there is nothing to drift from: `drift` is `false`. Drift is
reported, never auto-corrected.

## Bootstrap bundle

The argument to `wg-agent enroll <bundle>` is **standard base64 (RFC 4648 §4, with padding, no line breaks)** of
the compact UTF-8 JSON:

```json
{
  "version": 1,
  "agentEndpoint": "http://10.13.1.1:8888",
  "credential": "wga_…",
  "interfaceName": "wg0",
  "rollbackTimeoutSeconds": 90,
  "config": "<rendered key-less config>"
}
```

- `version` must be `1`; agents reject other versions.
- `config` must be key-less; the agent injects its key, writes `/etc/wireguard/<interfaceName>.conf`, brings the
  interface up, stores `agentEndpoint` + `credential` under `/etc/wg-agent/`, then connects to the SSE stream
  (which delivers the current release and reconciles).
- `interfaceName` matches `^[A-Za-z0-9_][A-Za-z0-9_.=+-]{0,14}$` (no leading `-`, so it can't be read as an
  option by `wg`/`wg-quick`/`systemctl`).
- `rollbackTimeoutSeconds` is the site's rollback timeout, set per site on the master (integer, 15–3600, default
  90): how long the agent waits to re-establish the stream after an apply before restoring the previous config.
  The agent writes it to `agent.json`, replacing any previous value. The bundle is the only way it reaches the
  agent, so a change on the master takes effect on the next enroll or credential rotation. Agents treat a missing
  field (older master) as 90.

Fixtures: `bootstrap-bundle.json` (decoded) and `bootstrap-bundle.txt` (encoded, one line + `\n`).

## Fixture index (`protocol/fixtures/`)

| File                                                             | Content                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `site-config.input.json`                                         | Settings/site/otherSites/clients the TS renderer turns into `site-config.conf`. |
| `site-config.conf`                                               | Rendered key-less config.                                                       |
| `site-config.sha256`                                             | Its hash (no trailing newline).                                                 |
| `site-private-key.txt`                                           | Fake private key for injection tests.                                           |
| `site-config.injected.conf`                                      | `site-config.conf` with the key injected.                                       |
| `event.release.json`                                             | `data` of an SSE `release` event.                                               |
| `event.settings.json`                                            | `data` of an SSE `settings` event.                                              |
| `event.update.json`                                              | `data` of an SSE `update` event.                                                |
| `events.stream.txt`                                              | Raw SSE bytes: connected comment, release event, heartbeat.                     |
| `release.response.json`                                          | `GET /api/agent/releases/42` body.                                              |
| `sealed-release.request.json` / `sealed-release.response.json`   | Sealed release fetch; opens to `release.response.json`.                         |
| `sealed-release.seed.txt`                                        | ML-KEM-1024 seed (base64) of the key pair used in them.                         |
| `status.request.{applied,failed,rolled-back,never-applied}.json` | Status POST bodies.                                                             |
| `error.response.json`                                            | Error body.                                                                     |
| `bootstrap-bundle.json` / `bootstrap-bundle.txt`                 | Bundle, decoded / encoded.                                                      |
