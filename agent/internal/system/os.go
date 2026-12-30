// Package system is the production agent.System: real files, wg, wg-quick
// and systemctl.
package system

import (
	"bytes"
	"context"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"strings"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
)

// OS implements agent.System and enroll.System on the host.
type OS struct {
	// TempDir holds SyncConf's short-lived stripped config. Empty means
	// config.WireGuardDir: Ubuntu's AppArmor profile for wg only allows reads
	// under /etc/wireguard, so a file in /tmp fails with "fopen: Permission denied".
	TempDir string
}

func (OS) ReadFile(path string) ([]byte, error) { return os.ReadFile(path) }

func (OS) WriteFile(path string, data []byte, perm fs.FileMode) error {
	return config.WriteFileAtomic(path, data, perm)
}

func (OS) MkdirAll(path string, perm fs.FileMode) error { return os.MkdirAll(path, perm) }

// EnableAndRestart runs `systemctl enable <unit>` then `systemctl restart <unit>`.
func (OS) EnableAndRestart(ctx context.Context, unit string) error {
	if _, err := run(ctx, "systemctl", "enable", unit); err != nil {
		return err
	}
	_, err := run(ctx, "systemctl", "restart", unit)
	return err
}

// SyncConf runs `wg syncconf <iface> <(wg-quick strip <iface>)`, with preshared
// keys that are no longer in the config cleared explicitly.
func (o OS) SyncConf(ctx context.Context, iface string) error {
	stripped, err := run(ctx, "wg-quick", "strip", iface)
	if err != nil {
		return err
	}
	dir := o.TempDir
	if dir == "" {
		dir = config.WireGuardDir
	}
	// Dot-prefixed and not *.conf, so wg-quick never mistakes it for an interface.
	tmp, err := os.CreateTemp(dir, ".wg-agent-strip-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.WriteString(wgconf.ClearAbsentPresharedKeys(stripped)); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	_, err = run(ctx, "wg", "syncconf", iface, tmp.Name())
	return err
}

// RestartInterface runs `systemctl restart wg-quick@<iface>`.
func (OS) RestartInterface(ctx context.Context, iface string) error {
	_, err := run(ctx, "systemctl", "restart", "wg-quick@"+iface)
	return err
}

// PeerDump runs `wg show <iface> dump`.
func (OS) PeerDump(ctx context.Context, iface string) (string, error) {
	return run(ctx, "wg", "show", iface, "dump")
}

// run returns stdout; on failure the error carries the command and stderr.
func run(ctx context.Context, name string, args ...string) (string, error) {
	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return "", fmt.Errorf("%s %s: %s", name, strings.Join(args, " "), msg)
	}
	return stdout.String(), nil
}
