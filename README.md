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

Configs reach each site (including the hub) through a small agent running on the site, which connects to
wireguard-manager through the WireGuard tunnel. See `docs/adr/0001-agent-based-config-distribution.md`.

### Step 1 - deploy and configure wireguard-manager

#### Deploy in the main site using docker-compose.yaml

Only `docker-compose.yaml` (plus an `.env` with `AUTH_SECRET`, `AUTH_URL`, `GOOGLE_ID`, `GOOGLE_SECRET`) is needed on the host; no source checkout. Both the migration job and the app run from the published `lkarolewski/wg-manager` image, so they are always the same version.

    docker compose pull && docker compose up -d

Every green CI run on `master` publishes `lkarolewski/wg-manager:latest` and `:vYY.MM.DD.<sha>`. To pin a version, set `WG_MANAGER_TAG=v26.12.11.abc1234` in `.env`.

### Step 2 - configure routing

## Security model

wireguard-manager has no roles: **every signed-in user has full administrative control**, and that extends to
the hosts it manages.

- A site's `PostUp` / `PostDown` values are written into the generated config and executed as root by
  `wg-quick` (via the site's agent, which runs as root) on that host. Anyone who can sign in can therefore
  run arbitrary commands as root on every WireGuard host, local or remote. This is intentional (it is how
  WireGuard hooks work), so only grant sign-in access to people you would trust with root on those hosts.
- Client private keys, and site private keys for sites not yet managed by an agent, are stored in the
  SQLite database (`prod.db`); protect and back it up accordingly.
- The container holds no SSH keys and does not mount `/etc/wireguard`.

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
