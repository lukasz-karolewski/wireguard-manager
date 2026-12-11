package enroll

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"strings"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
)

// KeyMode selects how EnsureKey obtains the site private key.
type KeyMode int

const (
	// KeyDefault keeps an existing /etc/wg-agent/private.key, else generates one.
	KeyDefault KeyMode = iota
	// KeyAdopt takes PrivateKey from /etc/wireguard/<iface>.conf (keeps the
	// site's identity, so no other peer needs redeploying).
	KeyAdopt
	// KeyFresh always generates a new key (re-keys the site).
	KeyFresh
)

// EnsureKey makes sure <dir>/private.key holds a valid WireGuard private key
// according to mode and returns the matching public key.
func EnsureKey(sys System, dir, iface string, mode KeyMode) (string, error) {
	if !config.ValidInterfaceName(iface) {
		return "", fmt.Errorf("invalid interface name %q", iface)
	}
	cfg := config.Config{Dir: dir, InterfaceName: iface}
	var priv string
	switch mode {
	case KeyAdopt:
		k, err := adoptKey(sys, cfg.WireGuardConfigPath())
		if err != nil {
			return "", err
		}
		priv = k
	case KeyDefault:
		existing, err := sys.ReadFile(cfg.PrivateKeyPath())
		if err == nil {
			pub, err := PublicKey(string(existing))
			if err != nil {
				return "", fmt.Errorf("%s: %w (use --fresh-key or --adopt to replace it)", cfg.PrivateKeyPath(), err)
			}
			return pub, nil
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		fallthrough
	case KeyFresh:
		k, err := GenerateKey()
		if err != nil {
			return "", err
		}
		priv = k
	default:
		return "", fmt.Errorf("unknown key mode %d", mode)
	}
	pub, err := PublicKey(priv)
	if err != nil {
		return "", err
	}
	if err := sys.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if err := sys.WriteFile(cfg.PrivateKeyPath(), []byte(priv+"\n"), 0o600); err != nil {
		return "", err
	}
	return pub, nil
}

// adoptKey reads the PrivateKey of the [Interface] section of a wg-quick config.
func adoptKey(sys System, path string) (string, error) {
	raw, err := sys.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("--adopt: %w", err)
	}
	inInterface := false
	for line := range strings.Lines(string(raw)) {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			inInterface = strings.EqualFold(line, "[Interface]")
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if inInterface && ok && strings.EqualFold(strings.TrimSpace(k), "PrivateKey") {
			v = strings.TrimSpace(v)
			if _, err := PublicKey(v); err != nil {
				return "", fmt.Errorf("--adopt: %s: %w", path, err)
			}
			return v, nil
		}
	}
	return "", fmt.Errorf("--adopt: %s has no PrivateKey in [Interface]", path)
}

// GenerateKey returns a new base64 private key, clamped like `wg genkey`.
func GenerateKey() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[0] &= 248
	b[31] = (b[31] & 127) | 64
	return base64.StdEncoding.EncodeToString(b[:]), nil
}

// PublicKey derives the base64 public key from a base64 private key, like
// `wg pubkey`. Surrounding whitespace is ignored.
func PublicKey(private string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(private))
	if err != nil || len(raw) != 32 {
		return "", errors.New("private key must be 32 bytes of base64")
	}
	k, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(k.PublicKey().Bytes()), nil
}
