package system_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/agent"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/enroll"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/system"
)

var (
	_ agent.System  = system.OS{}
	_ enroll.System = system.OS{}
)

// fakeBins puts shell-script stand-ins for wg, wg-quick and systemctl first
// on PATH; each appends its argv to log.
func fakeBins(t *testing.T) (log string) {
	dir := t.TempDir()
	log = filepath.Join(dir, "calls.log")
	scripts := map[string]string{
		"wg-quick": `echo "wg-quick $*" >> ` + log + `; printf '[Interface]\nListenPort = 51820\n[Peer]\nPublicKey = a\n'`,
		"wg": `echo "wg $*" >> ` + log + `
case "$1" in
  syncconf) cat "$3" >> ` + log + ` ;;
  show) printf 'priv\tpub\t51820\toff\n' ;;
esac`,
		"systemctl": `echo "systemctl $*" >> ` + log + `
[ "$1" = restart ] || exit 0
echo "Job for wg-quick@wg0.service failed." >&2; exit 1`,
	}
	for name, body := range scripts {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return log
}

func TestSyncConfFeedsStrippedConfigToWgSyncconf(t *testing.T) {
	log := fakeBins(t)
	if err := (system.OS{TempDir: t.TempDir()}).SyncConf(context.Background(), "wg0"); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(log)
	lines := strings.Split(string(got), "\n")
	if lines[0] != "wg-quick strip wg0" || !strings.HasPrefix(lines[1], "wg syncconf wg0 ") ||
		lines[2] != "[Interface]" || lines[3] != "ListenPort = 51820" ||
		// wg syncconf keeps a dropped preshared key unless told otherwise.
		lines[6] != "PresharedKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" {
		t.Fatalf("unexpected calls:\n%s", got)
	}
}

// Ubuntu's AppArmor profile for wg only lets it read files under
// /etc/wireguard, so the stripped config must be written there, not to /tmp.
func TestSyncConfWritesStrippedConfigInsideTheWireGuardDir(t *testing.T) {
	log := fakeBins(t)
	wgDir := t.TempDir()
	if err := (system.OS{TempDir: wgDir}).SyncConf(context.Background(), "wg0"); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(log)
	var path string
	for _, line := range strings.Split(string(got), "\n") {
		if rest, ok := strings.CutPrefix(line, "wg syncconf wg0 "); ok {
			path = rest
		}
	}
	if filepath.Dir(path) != wgDir {
		t.Fatalf("wg syncconf got %q, want a file directly in %s", path, wgDir)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("temp file %s was not removed (stat err: %v)", path, err)
	}
}

func TestRestartInterfaceReportsStderr(t *testing.T) {
	log := fakeBins(t)
	err := (system.OS{}).RestartInterface(context.Background(), "wg0")
	if err == nil || !strings.Contains(err.Error(), "Job for wg-quick@wg0.service failed.") {
		t.Fatalf("err = %v", err)
	}
	got, _ := os.ReadFile(log)
	if strings.TrimSpace(string(got)) != "systemctl restart wg-quick@wg0" {
		t.Fatalf("calls = %s", got)
	}
}

func TestPeerDumpAndFiles(t *testing.T) {
	fakeBins(t)
	out, err := (system.OS{}).PeerDump(context.Background(), "wg0")
	if err != nil || out != "priv\tpub\t51820\toff\n" {
		t.Fatalf("dump = %q, err = %v", out, err)
	}
	p := filepath.Join(t.TempDir(), "wg0.conf")
	if err := (system.OS{}).WriteFile(p, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	b, err := (system.OS{}).ReadFile(p)
	st, _ := os.Stat(p)
	if err != nil || string(b) != "x" || st.Mode().Perm() != 0o600 {
		t.Fatalf("read back %q, perm %v, err %v", b, st.Mode().Perm(), err)
	}
}

func TestEnableAndRestartEnablesThenRestarts(t *testing.T) {
	log := fakeBins(t)
	err := (system.OS{}).EnableAndRestart(context.Background(), "wg-quick@wg0")
	if err == nil || !strings.Contains(err.Error(), "failed.") {
		t.Fatalf("err = %v", err)
	}
	got, _ := os.ReadFile(log)
	if string(got) != "systemctl enable wg-quick@wg0\nsystemctl restart wg-quick@wg0\n" {
		t.Fatalf("calls = %q", got)
	}
	d := filepath.Join(t.TempDir(), "a", "b")
	if err := (system.OS{}).MkdirAll(d, 0o700); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Stat(d); err != nil || st.Mode().Perm() != 0o700 {
		t.Fatalf("stat %v, %v", st, err)
	}
}
