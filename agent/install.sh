#!/usr/bin/env bash
# Installs or upgrades the WireGuard Manager site agent (wg-agent).
#
#   curl -fsSL https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh | sudo bash
#   curl -fsSL .../install.sh | sudo bash -s -- --adopt [--interface wg0]
#
# Options:
#   --adopt            reuse PrivateKey from /etc/wireguard/<interface>.conf (migrating an existing site)
#   --fresh-key        generate a new key pair even if one exists (re-keys the site)
#   --interface IFACE  WireGuard interface for --adopt (default wg0)
#
# Environment:
#   WG_AGENT_VERSION   release tag to install (e.g. agent-v1.2.3); default: latest release
#
# On a site that is already enrolled (/etc/wg-agent/agent.json exists) and run
# without key options, this is an upgrade: the binary and unit are replaced
# and the service restarted; keys and configuration are kept.
#
# Requires: systemd, curl, sha256sum, wireguard-tools (wg-quick).
set -euo pipefail

REPO="lukasz-karolewski/wireguard-manager"

say() { printf '%s\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

usage() {
  sed -n '2,19s/^# \{0,1\}//p' "${BASH_SOURCE[0]}" 2>/dev/null ||
    say "usage: install.sh [--adopt | --fresh-key] [--interface IFACE]"
}

main() {
  local key_mode="" iface="wg0"
  while [ $# -gt 0 ]; do
    case "$1" in
      --adopt | --fresh-key)
        [ -z "$key_mode" ] || die "--adopt and --fresh-key are mutually exclusive"
        key_mode="$1"
        ;;
      --interface)
        [ $# -ge 2 ] || die "--interface needs a value"
        iface="$2"
        shift
        ;;
      --interface=*) iface="${1#*=}" ;;
      -h | --help)
        usage
        return 0
        ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done

  # WG_AGENT_ROOT and WG_AGENT_BASE_URL exist for install_test.sh.
  local root="${WG_AGENT_ROOT:-}"
  if [ -z "$root" ] && [ "$(id -u)" -ne 0 ]; then
    die "must run as root (pipe to 'sudo bash')"
  fi
  local cmd
  for cmd in curl sha256sum systemctl; do
    command -v "$cmd" >/dev/null 2>&1 || die "$cmd is required"
  done
  command -v wg-quick >/dev/null 2>&1 || die "wireguard-tools is required (e.g. apt install wireguard-tools)"

  local arch
  case "$(uname -m)" in
    x86_64 | amd64) arch=amd64 ;;
    aarch64 | arm64) arch=arm64 ;;
    # 32-bit Raspberry Pi OS (Pi 1/Zero are ARMv6, Pi 2/3 on a 32-bit OS report armv7l): one GOARM=6 build runs on both.
    armv6l | armv7l) arch=arm ;;
    *) die "unsupported architecture: $(uname -m) (supported: x86_64, aarch64, armv6l, armv7l)" ;;
  esac

  local base
  if [ -n "${WG_AGENT_BASE_URL:-}" ]; then
    base="$WG_AGENT_BASE_URL"
  elif [ -n "${WG_AGENT_VERSION:-}" ]; then
    base="https://github.com/$REPO/releases/download/$WG_AGENT_VERSION"
  else
    base="https://github.com/$REPO/releases/latest/download"
  fi

  local bin_asset="wg-agent-linux-$arch" unit_asset="wg-agent.service"
  local tmp
  tmp="$(mktemp -d)"
  # shellcheck disable=SC2064 # expand $tmp now
  trap "rm -rf '$tmp'" EXIT

  local asset
  for asset in SHA256SUMS "$bin_asset" "$unit_asset"; do
    say "Downloading $base/$asset"
    curl -fsSL --retry 3 -o "$tmp/$asset" "$base/$asset" || die "download failed: $base/$asset"
  done

  # Verify exactly the two assets we install against SHA256SUMS.
  (
    cd "$tmp"
    for asset in "$bin_asset" "$unit_asset"; do
      grep -E "^[0-9a-f]{64} [ *]${asset//./\\.}\$" SHA256SUMS >"$asset.sha256" ||
        die "no checksum for $asset in SHA256SUMS"
      sha256sum -c --quiet "$asset.sha256" || die "checksum mismatch for $asset"
    done
  )

  local bin_dir="$root/usr/local/bin" unit_dir="$root/etc/systemd/system" conf_dir="$root/etc/wg-agent"
  mkdir -p "$bin_dir" "$unit_dir"
  local enrolled=""
  if [ -f "$conf_dir/agent.json" ]; then
    enrolled=1
    # A running agent could update itself over the version installed here. The tunnel stays up without it.
    # shellcheck disable=SC2064 # expand $tmp now
    trap "rm -rf '$tmp'; systemctl start wg-agent.service" EXIT
    systemctl stop wg-agent.service || true
  fi
  install -m 0755 "$tmp/$bin_asset" "$bin_dir/wg-agent"
  # Kept by an unconfirmed automatic update; it must not replace the version installed here.
  rm -f "$bin_dir/wg-agent.prev"
  install -m 0644 "$tmp/$unit_asset" "$unit_dir/wg-agent.service"
  systemctl daemon-reload
  if [ -n "$enrolled" ]; then
    systemctl restart wg-agent.service
    # shellcheck disable=SC2064 # expand $tmp now
    trap "rm -rf '$tmp'" EXIT
  fi
  say "Installed wg-agent $("$bin_dir/wg-agent" version)"

  # The old path-watcher reloads wg-quick on file changes and would race the
  # agent's apply/rollback.
  local unit
  for unit in wireguard-reload.path wireguard-reload.service; do
    if systemctl cat "$unit" >/dev/null 2>&1; then
      systemctl disable --now "$unit" || true
      say "Disabled $unit"
    fi
  done

  if [ -n "$enrolled" ] && [ -z "$key_mode" ]; then
    say "Upgraded and restarted wg-agent.service; keys and configuration kept."
    say "Public key: $("$bin_dir/wg-agent" pubkey --config-dir "$conf_dir")"
    return 0
  fi

  local key_args=(key --interface "$iface" --config-dir "$conf_dir")
  [ -z "$key_mode" ] || key_args+=("$key_mode")
  local pub
  pub="$("$bin_dir/wg-agent" "${key_args[@]}")" || die "key setup failed: $pub"

  say ""
  say "Public key: $pub"
  say ""
  if [ -n "$enrolled" ]; then
    say "This site was already enrolled and its key changed: re-enroll it in WireGuard Manager"
    say "with the public key above, then run the 'wg-agent enroll <bundle>' command it shows."
  else
    say "Next: in WireGuard Manager open this site, choose \"Enroll agent\", paste the public key above,"
    say "then run the 'sudo wg-agent enroll <bundle>' command it shows on this machine."
  fi
}

main "$@"
