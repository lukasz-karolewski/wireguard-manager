# ADR 0003: Preshared keys

- Status: Accepted
- Date: 2026-12-30

## Context

WireGuard agrees on session keys with Curve25519, which a large quantum computer could break. Traffic recorded today
could then be decrypted. The
[joint statement of 2026-12-30](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4687735/usg-follow-up-joint-statement-on-post-quantum-cryptography/)
asks to move away from elliptic curve cryptography with more urgency, and to add protective layers meanwhile.

WireGuard has no post-quantum key exchange. It can mix a 256-bit symmetric **preshared key** per peer into the
handshake, which keeps sessions secret as long as that key is secret. Three properties shape the design:

- A peer has one preshared key. While the two ends differ, no new handshake succeeds. An open session goes on for up to
  3 minutes.
- Agents fetch releases through the tunnel to the hub, so a site cut off from the hub can't receive the fix.
- `wg syncconf` leaves a running peer's key in place when the config no longer mentions one.

## Decision

- **Clients** have one preshared key (`Client.presharedKey`), used with all of their sites. New clients get one.
  Existing clients, and clients created with a supplied private key, have none until it is added on their page, because
  the device then needs its new config.
- **Links between sites** have one key per pair (`SitePresharedKey`). It is added, replaced or removed per link, and off
  until then.
- **The hub goes last.** The hub's config only ever contains the key that the other site already runs, according to the
  release its agent applied. The other site gets the new key over its open session and confirms it before that session
  ends. Then the hub shows a change to deploy, and that deploy restores the link. The order holds whatever the admin
  deploys first. The hub is the site whose tunnel address is the Agent endpoint, so keys between sites can't be changed
  while that setting points anywhere else, and changes under way are put on hold.
- **The master has to know what a site runs.** Keys of a link can't change until both agents have applied a release, and
  an agent keeps its rollback protection until the master has accepted its report of the new release.
- **A changed key never travels with changed interface settings** to a site's hub link. Those restart the tunnel, which
  needs a new handshake at once. The key waits for the next deploy. It also waits when a site (re-)enrolls.
- **The agent clears absent keys**: it gives `wg syncconf` an explicit empty key for each peer without one. Changing a key
  between sites, or removing a client's, therefore requires `agent-v0.1.4` (since ADR 0004, `agent-v0.1.5`) on the sites involved. Otherwise a
  rollback would leave the new key in use and cut the site off.

## Consequences

- Between the two deploys of a hub link, the other site goes offline after 2 to 3 minutes, until the hub is deployed.
- Preshared keys are stored in the database, in releases and in the config on each site, like client private keys. Anyone
  who can sign in can read them.
- **The tunnel alone doesn't protect the first delivery.** A site's key reaches it in a release, through a tunnel that has
  no preshared key yet. The same goes for client keys on sites other than the hub. Someone who recorded that exchange and
  later breaks Curve25519 could read the key. [ADR 0004](0004-sealed-releases.md) closes this gap by encrypting releases
  with ML-KEM.
- Authentication still relies on Curve25519 together with the preshared key.
