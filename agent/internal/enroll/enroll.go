package enroll

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
)

// AgentUnit is the systemd unit installed by install.sh.
const AgentUnit = "wg-agent.service"

// Result describes a completed enrollment.
type Result struct {
	InterfaceName string
	PublicKey     string
}

// Enroll applies a bootstrap bundle: injects the local private key into the
// bundle's config, writes /etc/wireguard/<iface>.conf (keeping a .bak of any
// previous one), saves agent.json + credential in dir, then enables and
// (re)starts wg-quick@<iface> and wg-agent.service.
func Enroll(ctx context.Context, sys System, dir, encoded string) (Result, error) {
	b, err := protocol.DecodeBundle(encoded)
	if err != nil {
		return Result{}, err
	}
	cfg := config.Config{
		Dir:                    dir,
		AgentEndpoint:          b.AgentEndpoint,
		Credential:             b.Credential,
		InterfaceName:          b.InterfaceName,
		RollbackTimeoutSeconds: config.DefaultRollbackTimeoutSeconds,
	}
	if prev, err := config.Load(dir); err == nil {
		cfg.RollbackTimeoutSeconds = prev.RollbackTimeoutSeconds
	}

	key, err := sys.ReadFile(cfg.PrivateKeyPath())
	if errors.Is(err, fs.ErrNotExist) {
		return Result{}, fmt.Errorf("no private key at %s; run install.sh first", cfg.PrivateKeyPath())
	} else if err != nil {
		return Result{}, err
	}
	pub, err := PublicKey(string(key))
	if err != nil {
		return Result{}, fmt.Errorf("%s: %w", cfg.PrivateKeyPath(), err)
	}
	conf, err := wgconf.InjectKey([]byte(b.Config), string(key))
	if err != nil {
		return Result{}, err
	}

	if err := sys.MkdirAll(config.WireGuardDir, 0o700); err != nil {
		return Result{}, err
	}
	path := cfg.WireGuardConfigPath()
	if prev, err := sys.ReadFile(path); err == nil && !bytes.Equal(prev, conf) {
		if err := sys.WriteFile(path+".bak", prev, 0o600); err != nil {
			return Result{}, err
		}
	}
	if err := sys.WriteFile(path, conf, 0o600); err != nil {
		return Result{}, err
	}
	if err := cfg.Save(); err != nil {
		return Result{}, err
	}
	if err := sys.EnableAndRestart(ctx, "wg-quick@"+cfg.InterfaceName); err != nil {
		return Result{}, fmt.Errorf("bring up tunnel: %w", err)
	}
	if err := sys.EnableAndRestart(ctx, AgentUnit); err != nil {
		return Result{}, fmt.Errorf("start agent: %w", err)
	}
	return Result{InterfaceName: cfg.InterfaceName, PublicKey: pub}, nil
}
