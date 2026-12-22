#!/usr/bin/env bash
# Test harness for install.sh. Runs it against a fake release directory and
# stubbed curl/systemctl/uname/wg-quick, with WG_AGENT_ROOT as a fake /.
# Usage: bash agent/install_test.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
installer="$here/install.sh"
failures=0
sandboxes=()
trap 'rm -rf "${sandboxes[@]}"' EXIT

fail() {
  echo "FAIL: $*" >&2
  failures=$((failures + 1))
}

# setup creates a sandbox and sets: sb, root, release, log, out.
setup() {
  sb="$(mktemp -d)"
  sandboxes+=("$sb")
  root="$sb/root"
  release="$sb/release"
  log="$sb/calls.log"
  out="$sb/out.txt"
  mkdir -p "$root" "$release" "$sb/bin"
  : >"$log"

  # Fake release assets.
  cat >"$release/wg-agent-linux-arm64" <<EOF
#!/usr/bin/env bash
echo "wg-agent \$*" >>"$log"
case "\$1" in
  key) echo "PUBKEY-from-key" ;;
  pubkey) echo "PUBKEY-existing" ;;
  version) echo "v9.9.9" ;;
esac
EOF
  printf '[Unit]\nDescription=fake\n' >"$release/wg-agent.service"
  printf 'unused\n' >"$release/wg-agent-linux-amd64"
  cp "$release/wg-agent-linux-arm64" "$release/wg-agent-linux-arm"
  (cd "$release" && sha256sum wg-agent-linux-amd64 wg-agent-linux-arm64 wg-agent-linux-arm wg-agent.service >SHA256SUMS)

  # Stubs.
  cat >"$sb/bin/curl" <<EOF
#!/usr/bin/env bash
url="\${*: -1}"; dest=""
while [ \$# -gt 0 ]; do [ "\$1" = -o ] && dest="\$2"; shift; done
echo "curl \$url" >>"$log"
src="$release/\$(basename "\$url")"
[ -f "\$src" ] || exit 22
cp "\$src" "\$dest"
EOF
  cat >"$sb/bin/systemctl" <<EOF
#!/usr/bin/env bash
echo "systemctl \$*" >>"$log"
if [ "\$1" = cat ]; then [ -f "$sb/has-\$2" ]; exit; fi
exit 0
EOF
  printf '#!/usr/bin/env bash\necho aarch64\n' >"$sb/bin/uname"
  printf '#!/usr/bin/env bash\nexit 0\n' >"$sb/bin/wg-quick"
  chmod +x "$sb/bin/"* "$release/wg-agent-linux-arm64" "$release/wg-agent-linux-arm"
}

run_installer() {
  PATH="$sb/bin:$PATH" WG_AGENT_ROOT="$root" WG_AGENT_BASE_URL="https://example.test/dl" \
    bash "$installer" "$@" >"$out" 2>&1
}

assert_log() { grep -qxF -- "$1" "$log" || fail "$name: expected call '$1' in:$(printf '\n%s' "$(cat "$log")")"; }
refute_log() { ! grep -qF -- "$1" "$log" || fail "$name: unexpected call '$1'"; }
assert_out() { grep -qF -- "$1" "$out" || fail "$name: expected output '$1' in:$(printf '\n%s' "$(cat "$out")")"; }

name="fresh install generates a key and prints next step"
setup
touch "$sb/has-wireguard-reload.path"
if run_installer; then
  [ -x "$root/usr/local/bin/wg-agent" ] || fail "$name: binary not installed"
  [ -f "$root/etc/systemd/system/wg-agent.service" ] || fail "$name: unit not installed"
  assert_log "curl https://example.test/dl/wg-agent-linux-arm64"
  assert_log "systemctl daemon-reload"
  assert_log "systemctl disable --now wireguard-reload.path"
  refute_log "disable --now wireguard-reload.service"
  assert_log "wg-agent key --interface wg0 --config-dir $root/etc/wg-agent"
  refute_log "systemctl restart wg-agent.service"
  assert_out "PUBKEY-from-key"
  assert_out "wg-agent enroll"
else
  fail "$name: exit $?: $(cat "$out")"
fi

name="--adopt and --interface are passed to wg-agent key"
setup
run_installer --adopt --interface wg1 || fail "$name: exit $?: $(cat "$out")"
assert_log "wg-agent key --interface wg1 --config-dir $root/etc/wg-agent --adopt"

name="--fresh-key is passed to wg-agent key"
setup
run_installer --fresh-key || fail "$name: exit $?: $(cat "$out")"
assert_log "wg-agent key --interface wg0 --config-dir $root/etc/wg-agent --fresh-key"

name="--adopt with --fresh-key is rejected"
setup
if run_installer --adopt --fresh-key; then fail "$name: expected failure"; fi
refute_log "curl"

name="re-run on an enrolled site upgrades without touching keys"
setup
mkdir -p "$root/etc/wg-agent" "$root/usr/local/bin"
echo '{}' >"$root/etc/wg-agent/agent.json"
touch "$root/usr/local/bin/wg-agent.prev"
run_installer || fail "$name: exit $?: $(cat "$out")"
refute_log "wg-agent key"
assert_log "systemctl restart wg-agent.service"
assert_out "PUBKEY-existing"
[ ! -e "$root/usr/local/bin/wg-agent.prev" ] || fail "$name: leftover of an automatic update kept"
assert_out "v9.9.9"

[ "$(grep -E '^systemctl (stop|daemon-reload|restart)' "$log" | cut -d' ' -f2 | tr '\n' ' ')" = "stop daemon-reload restart " ] ||
  fail "$name: the agent must be stopped while it is replaced: $(cat "$log")"

name="a failed install on an enrolled site starts the agent again"
setup
mkdir -p "$root/etc/wg-agent"
echo '{}' >"$root/etc/wg-agent/agent.json"
printf '#!/usr/bin/env bash\nexit 1\n' >"$sb/bin/install"
chmod +x "$sb/bin/install"
if run_installer; then fail "$name: expected failure"; fi
assert_log "systemctl start wg-agent.service"

name="WG_AGENT_VERSION pins a release tag"
setup
PATH="$sb/bin:$PATH" WG_AGENT_ROOT="$root" WG_AGENT_VERSION=v1.2.3 bash "$installer" >"$out" 2>&1 ||
  fail "$name: exit $?: $(cat "$out")"
assert_log "curl https://github.com/lukasz-karolewski/wireguard-manager/releases/download/v1.2.3/wg-agent-linux-arm64"

name="default downloads from the latest release"
setup
PATH="$sb/bin:$PATH" WG_AGENT_ROOT="$root" bash "$installer" >"$out" 2>&1 || fail "$name: exit $?: $(cat "$out")"
assert_log "curl https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/SHA256SUMS"

name="checksum mismatch aborts before installing"
setup
echo tampered >>"$release/wg-agent-linux-arm64"
if run_installer; then fail "$name: expected failure"; fi
[ ! -e "$root/usr/local/bin/wg-agent" ] || fail "$name: binary installed despite bad checksum"

name="missing checksum entry aborts"
setup
(cd "$release" && sha256sum wg-agent.service >SHA256SUMS)
if run_installer; then fail "$name: expected failure"; fi
[ ! -e "$root/usr/local/bin/wg-agent" ] || fail "$name: binary installed without checksum"

for machine in armv7l armv6l; do
  name="32-bit ARM ($machine) installs the arm binary"
  setup
  printf '#!/usr/bin/env bash\necho %s\n' "$machine" >"$sb/bin/uname"
  run_installer || fail "$name: installer failed: $(cat "$out")"
  assert_log "curl https://example.test/dl/wg-agent-linux-arm"
  refute_log "wg-agent-linux-arm64"
  [ -x "$root/usr/local/bin/wg-agent" ] || fail "$name: binary not installed"
done

name="unsupported architecture aborts"
setup
printf '#!/usr/bin/env bash\necho mips\n' >"$sb/bin/uname"
if run_installer; then fail "$name: expected failure"; fi
assert_out "unsupported architecture"

if [ "$failures" -gt 0 ]; then
  echo "$failures failure(s)" >&2
  exit 1
fi
echo "install.sh: all tests passed"
