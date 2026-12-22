# ADR 0002: Agents update themselves from GitHub releases

- Status: Accepted
- Date: 2026-12-22

## Context

[ADR 0001](0001-agent-based-config-distribution.md) left self-update out of the first agent version: upgrading
meant running the installer on every site. Every push to `master` that touches `agent/` now publishes a release,
so sites fall behind quickly. A site is often remote, and a broken agent there needs console access to fix.

## Decision

- **Automatic updates are a setting on each site, off by default.** The master sends it to the agent in a
  `settings` event on every connect and change. An agent that hasn't been told otherwise leaves it off.
- **The agent pulls.** With the setting on, it asks GitHub for the latest release, within an hour and then about
  every six hours, at random times so that sites don't all update at once.
- **An admin can ask for it now.** "Update now" on the site page sends an `update` event over the agent's open
  stream. The agent then makes the same check, with the same verification and rollback. The master doesn't choose
  the version or serve the binary. The request also works with automatic updates off, and retries a version that
  was rolled back recently, because someone explicitly asked.
- **It only moves forward, within a major version.** A breaking agent change gets a new major version, which has
  to be installed by hand. Agents can therefore be newer than the master and must keep working with older ones.
- **Downloads are checked** against the release's `SHA256SUMS`, and the binary must run on the site and report the
  expected version before it replaces the installed one.
- **It updates only while connected** to the master and not during a config apply. WireGuard runs in the kernel,
  so the tunnel stays up while the agent restarts. A version found before the connection dropped is looked up
  again, because the setting or the release may have changed meanwhile.
- **A new version has to prove itself.** The previous binary is kept as `wg-agent.prev`. The update is confirmed
  when the master accepts a periodic status report, about a minute after connecting. Otherwise:
  - if that doesn't happen within 5 minutes, the new version restores the previous one itself. It gets a little
    longer when the master only just came back, or when a bad config was what cut the master off;
  - if its main loop hangs, a separate timer in the same process does the same after about 15 minutes;
  - if it crashes, `wg-agent.prev` restores itself: systemd runs its `update-guard` before every start, and it
    allows an unconfirmed version three starts. Starts are counted because a Raspberry Pi has no reliable clock
    at boot.
- **A version that was rolled back is retried after a day**, because the cause may have been the master being down.

## Consequences

- Merging a change to `agent/` rolls it out to every site with automatic updates on, as root, without another
  approval. The trust is the same as piping the installer into `sudo bash`, but it is now exercised continuously.
  `SHA256SUMS` comes from the same release, so it catches corruption, not a compromised GitHub account; signing
  releases with a key kept outside GitHub would.
- Once confirmed, the previous binary is gone. A version that only fails later (for example on its first config
  apply) is not rolled back: it is replaced by the next release if it stays up long enough to check, and otherwise
  needs the installer.
- Only the binary is updated. Changes to `wg-agent.service` still need the installer.
- A rollback is visible in the site's journal and as an unchanged version in the UI, not as an error there. The same
  goes for an "Update now" that found nothing newer or failed.
