# Migrating sites to the agent

This guide moves existing SSH-managed sites to `wg-agent` (see
[ADR 0001](adr/0001-agent-based-config-distribution.md)). Each site is migrated on its own; un-migrated sites
keep working as before until you get to them. Wire-level details live in [agent-protocol.md](agent-protocol.md).

Do the **hub first**: every other site's agent reaches wireguard-manager through the hub.

## Before you start

- wireguard-manager is running a version with agent support, and you can sign in.
- **Settings → Agent endpoint** is set to the hub's tunnel address plus the published port, e.g.
  `http://10.13.1.1:8888`. It must be reachable from every site through the tunnel, and must not be exposed
  outside the tunnel/LAN.
- On each site: root access, systemd, `curl`, `sha256sum` and `wireguard-tools` (`wg-quick`), on x86_64,
  aarch64, or 32-bit ARM (`armv6l`/`armv7l`, e.g. a Raspberry Pi on 32-bit Raspberry Pi OS).
- Console (or out-of-band) access to the site, in case the tunnel does not come back. See
  [Recovery](#recovery).

## Per-site migration

1. **Install the agent, adopting the existing key.** On the site:

   ```sh
   curl -fsSL https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh \
     | sudo bash -s -- --adopt            # add --interface wg1 if the site does not use wg0
   ```

   `--adopt` copies the `PrivateKey` from `/etc/wireguard/<interface>.conf` into `/etc/wg-agent/private.key`,
   so the site keeps its public key and no other site needs to change. The installer also disables the old
   `wireguard-reload.path` watcher if present, and prints the site's public key. The running tunnel is not
   touched yet.

2. **Enroll in the UI.** Open the site, choose **Enroll agent**, paste the public key. For an adopted key it
   matches the key wireguard-manager already has. The dialog shows a one-line bootstrap bundle.

3. **Apply the bundle.** On the site:

   ```sh
   sudo wg-agent enroll <bundle>
   ```

   This writes `/etc/wireguard/<interface>.conf` (keeping the previous file as `<interface>.conf.bak`), saves
   the agent configuration and credential in `/etc/wg-agent/`, and enables and restarts
   `wg-quick@<interface>` and `wg-agent.service`. Expect a brief tunnel restart.

4. **Verify the agent is online.** The site page shows the agent as online, with its version and peer status.
   If it stays offline, see [Troubleshooting](#troubleshooting).

5. **Deploy.** Click **Deploy** on the site. The release should go to **applied**. From now on changes reach
   the site only through Deploy; wireguard-manager clears the site's private key from its database once the
   agent is enrolled.

### The hub

The hub's agent runs on the same host as the wireguard-manager container. The Agent endpoint in Settings is
shared by all sites, so it is normally the hub's **tunnel address** (e.g. `http://10.13.1.1:8888`), which works
for the hub's agent too. Agents are authenticated by their credential; the optional source-IP check
(`AGENT_SOURCE_IP_CHECK`) is off by default, so the hub's agent may also reach the container on localhost
(`http://127.0.0.1:8888`). If you turn the check on (only behind a trusted proxy that appends
`x-forwarded-for`), keep the hub on its tunnel address: with the shipped `docker-compose.yaml`, connections to
`127.0.0.1` arrive from the Docker bridge gateway (`172.17.0.1`) and fail it.

Details: [agent-protocol.md → Source IP](agent-protocol.md#source-ip).

## Re-keying a site

To replace a site's key pair (suspected key compromise, or a site rebuilt from scratch):

1. On the site: `curl -fsSL .../install.sh | sudo bash -s -- --fresh-key`. It generates a new private key and
   prints the new public key.
2. In the UI, **Enroll agent** again with the new public key, and run the `wg-agent enroll <bundle>` it shows.
3. **Deploy every other site** that peers with this one (for a spoke: at least the hub; for the hub: every
   site), so their configs carry the new public key. Until then those peers cannot handshake with the re-keyed
   site.

Re-keying the hub cuts every spoke's tunnel until that spoke is redeployed, and spokes reach
wireguard-manager through the hub, so they cannot receive that redeploy over the tunnel. Re-key the hub only
with console access to the spokes, and plan to update each spoke's hub peer key by hand (or restore the
spoke's tunnel, then Deploy it).

## Upgrading the agent

The agent updates itself. It looks for a newer release on GitHub within an hour of starting and then about every
six hours, verifies the download against `SHA256SUMS`, and restarts into it. The tunnel stays up. The site needs
outbound HTTPS to `api.github.com`, `github.com` and `release-assets.githubusercontent.com`.

- **To update right away**, click **Update now** on the site page while the agent is online. If there is a newer
  release, the version shown there changes within a few minutes; if it doesn't, `journalctl -u wg-agent` says why.
- **Agents older than `agent-v0.1.3` can't do this yet**: upgrade them once by hand, as below.
- **If the new version doesn't work at first**, meaning it crashes on start or can't report to wireguard-manager
  within about 5 minutes, the previous one is restored and the new one is left alone for a day.
  `journalctl -u wg-agent` shows why. The site page shows the version that is running. A version that has reported
  for about a minute is kept, so a problem that only appears later needs a new release or the installer.
- **Major versions** (`agent-v0.x` to `agent-v1.x`) are never installed automatically.
- **Changes to `wg-agent.service`** are not picked up; re-run the installer on each site when a release has one.

To turn automatic updates off on a site, for example to stay on a specific version (**Update now** still works), run
`sudo systemctl edit wg-agent`, add the lines below, then `sudo systemctl restart wg-agent`:

```ini
[Service]
Environment=WG_AGENT_AUTO_UPDATE=off
```

To upgrade by hand, re-run the installer without key options on an enrolled site:

```sh
curl -fsSL https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh | sudo bash
```

It replaces the binary and unit, restarts `wg-agent.service`, and keeps keys and configuration. To install a
specific version, turn automatic updates off first and set `WG_AGENT_VERSION=agent-v1.2.3` (pass it through `sudo`, e.g.
`... | sudo WG_AGENT_VERSION=agent-v1.2.3 bash`).

## Recovery

- **Automatic rollback.** After applying a release, the agent must reconnect to wireguard-manager within its
  rollback timeout (90s unless changed on the site's agent status card); otherwise it restores the previous config
  and reports the release as rolled back. A changed timeout reaches the agent with its next enroll or credential
  rotation.
- **Manual rollback.** The previous config is kept next to the live one. With console access:

  ```sh
  sudo cp /etc/wireguard/wg0.conf.bak /etc/wireguard/wg0.conf
  sudo systemctl restart wg-quick@wg0
  ```

  Then fix the site in the UI and Deploy again. wireguard-manager will report drift until the next applied
  release.
- **A config that breaks the tunnel and survives rollback** (e.g. a bad `PostUp` that also cuts the console
  network path) needs console access to fix; there is no remote path while the tunnel is down.
- **Lost or revoked credential.** Revoke (if needed) and re-enroll from the UI, then run the new
  `wg-agent enroll <bundle>`. The key is kept unless you re-run the installer with `--fresh-key`.

## Troubleshooting

- Agent logs: `journalctl -u wg-agent -f`. Tunnel: `journalctl -u wg-quick@wg0` and `sudo wg show`.
- **401 / "needs re-enrollment"**: the credential was revoked or rotated; re-enroll the site.
- **403**: the source-IP check (enabled with `AGENT_SOURCE_IP_CHECK=on`) rejected the request — the agent is
  not connecting from the site's tunnel address. For the hub, see [The hub](#the-hub); behind rootless Docker,
  Docker Desktop or a NAT'ing reverse proxy, turn the check off.
- **Cannot connect**: check that the Agent endpoint is reachable from the site through the tunnel
  (`curl -s http://10.13.1.1:8888/` from the site) and that `wg show` reports a recent handshake with the hub.
- **Drift reported**: `/etc/wireguard/<interface>.conf` was edited outside wireguard-manager. Make the change in
  the UI and Deploy; the agent never overwrites drift on its own.

## Agent releases

Agent binaries are published as GitHub releases by `.github/workflows/agent.yaml`:

- **Automatically**, for every push to `master` that changes anything under `agent/`. The workflow bumps the
  patch version of the newest `agent-v*` tag (e.g. `agent-v0.1.2` → `agent-v0.1.3`), tags that commit and
  publishes the release in the same run. Pushes that don't touch `agent/` publish nothing.
- **By hand**, by pushing a tag matching `agent-v*` (e.g. `agent-v0.2.0` for a minor or major bump); the next
  automatic release continues from it.

Publishing a release rolls it out: enrolled agents install it by themselves within hours, unless it is a new major
version. To hold a release back, mark it as a pre-release on GitHub; sites that already installed it keep it.

Each release carries `wg-agent-linux-amd64`,
`wg-agent-linux-arm64`, `wg-agent-linux-arm` (GOARM=6, for 32-bit ARM), `wg-agent.service`, `install.sh` and `SHA256SUMS` (covering the binaries and the unit;
the installer verifies them). The binary reports the tag as its version (`wg-agent version` →
`agent-v0.1.0`), which is also the value `WG_AGENT_VERSION` accepts.

The installer downloads from `releases/latest/download/`, and GitHub resolves "latest" to the most recent
non-draft, non-prerelease release. The app itself ships as a Docker image (`lkarolewski/wg-manager`), not as
GitHub releases, so agent releases are the only releases and the workflow marks each one `--latest`. If GitHub
releases are ever created for the app, they must be created with `--latest=false` so the stable installer URL
keeps serving the agent.
