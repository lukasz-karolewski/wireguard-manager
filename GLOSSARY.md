# WireGuard Manager

A self-hosted manager for site-to-site and client WireGuard VPN configurations, which distributes each site's
config to that site.

## Language

### Network

**Site**:
A location running a WireGuard interface that joins the site-to-site mesh; the hub is also a Site.
_Avoid_: Server, node, host

**Hub**:
The Site whose host runs wireguard-manager itself.
_Avoid_: Master site, main server

**Client**:
A single device (phone, laptop) that connects to one or more Sites but does not route for others.
_Avoid_: Peer, user, device

**Preshared key**:
A symmetric secret that both ends of one WireGuard link hold, in addition to their key pairs.
_Avoid_: PSK (in the UI), password, shared secret

### Config distribution

**Release**:
An immutable snapshot of a Site's desired config, created by a Deploy.
_Avoid_: Version, revision, push

**Deploy**:
The explicit admin action that creates a new Release for a Site.
_Avoid_: Sync, publish, push

**Release status**:
The outcome of applying a Release on its Site: pending, applied, failed, or rolled back — or superseded, when
it was never applied and a newer Release of the Site has been applied since.
_Avoid_: Deploy status, sync state

**Agent**:
The program running as root on a Site that receives Releases from wireguard-manager, applies them, and reports back.
_Avoid_: Client, daemon, worker

**Agent endpoint**:
The URL, reachable only through the WireGuard tunnel, at which Agents contact wireguard-manager.
_Avoid_: API URL, server URL, master URL

**Enrollment**:
Registering an Agent with wireguard-manager by exchanging its public key for a credential.
_Avoid_: Registration, pairing, onboarding

**Bootstrap bundle**:
The one-time payload produced at Enrollment that gives a new Agent its first config, credential, and Agent endpoint.
_Avoid_: Enrollment token, install code

**Drift**:
A difference between the config on a Site's disk and the last Release applied there.
_Avoid_: Out of sync, needs update, divergence
