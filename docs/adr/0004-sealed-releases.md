# ADR 0004: Sealed releases

- Status: Accepted
- Date: 2026-12-30

## Context

Preshared keys ([ADR 0003](0003-preshared-keys.md)) protect recorded tunnel traffic against a future quantum computer. But
they reach a site in a release, over plain HTTP inside a tunnel that may not have a preshared key yet. Someone who records
that exchange and later breaks Curve25519 could read the keys, and with them everything recorded afterwards.

## Decision

- The agent fetches releases with a **one-time ML-KEM-1024 key**. The master encapsulates a secret to it and returns the
  release encrypted with AES-256-GCM. The key pair lives in the agent's memory for one request. Wire format:
  [agent-protocol.md](../agent-protocol.md).
- **ML-KEM-1024** and AES-256 are the sizes in the NSA's CNSA 2.0 suite. The extra few kilobytes per deploy don't matter.
- Both sides use built-in implementations: Go's `crypto/mlkem` and `node:crypto` (Node 24.7 or later). The tunnel keeps its
  own encryption, so a flaw in this layer leaves things no worse than before.
- A deploy that would bring a site a **new** preshared key is refused while its agent is older than `agent-v0.1.5`. This
  includes the first deploy after adding a client, since new clients have a key. Changing keys of site links needs that
  version too. A revoked agent doesn't count, since it can't fetch anything.
- The `GET` stays for older agents, but refuses a release with a preshared key the site doesn't run yet. Keys the site already
  runs are still in every release such an agent fetches.

TLS with a hybrid key exchange was the alternative. It needs certificates for an address inside the tunnel, and their
distribution to every site.

## Consequences

- Keys delivered before both sides had this should be replaced once.
- It protects against recording now and decrypting later, not against someone who can break Curve25519 live. They could pose
  as the master, since neither side proves its identity with a post-quantum signature.
- The agent's credential is still sent under the tunnel's encryption alone. Rotate it after moving a site to preshared keys:
  the new one is pasted on the site, and then only travels through a tunnel with a preshared key.
- The config a person downloads for a client, and the enroll command, are as safe as their browser's connection to
  wireguard-manager and the way they reach the site.
