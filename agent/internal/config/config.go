// Package config loads and saves the agent's configuration under
// /etc/wg-agent:
//
//	agent.json   {"agentEndpoint", "interfaceName", "rollbackTimeoutSeconds"}
//	credential   bearer credential (wga_…), one line, 0600
//	private.key  site WireGuard private key (base64), 0600 — read by the agent, written by enroll/installer
//	state.json   last applied release etc., owned by the running agent
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	DefaultDir                    = "/etc/wg-agent"
	DefaultInterfaceName          = "wg0"
	DefaultRollbackTimeoutSeconds = 90
	WireGuardDir                  = "/etc/wireguard"
)

var interfaceNameRE = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.=+-]{0,14}$`)

// ValidInterfaceName reports whether name is a safe WireGuard interface name
// (no leading "-", so it can't be read as an option by wg/wg-quick/systemctl).
func ValidInterfaceName(name string) bool { return interfaceNameRE.MatchString(name) }

// Config is the agent configuration. Dir and Credential are not part of
// agent.json; the credential lives in its own file.
type Config struct {
	Dir                    string `json:"-"`
	Credential             string `json:"-"`
	AgentEndpoint          string `json:"agentEndpoint"`
	InterfaceName          string `json:"interfaceName"`
	RollbackTimeoutSeconds int    `json:"rollbackTimeoutSeconds"`
}

func (c Config) path(name string) string { return filepath.Join(c.Dir, name) }

func (c Config) PrivateKeyPath() string { return c.path("private.key") }
func (c Config) StatePath() string      { return c.path("state.json") }

// WireGuardConfigPath is /etc/wireguard/<interfaceName>.conf.
func (c Config) WireGuardConfigPath() string {
	return filepath.Join(WireGuardDir, c.InterfaceName+".conf")
}

func (c Config) RollbackTimeout() time.Duration {
	return time.Duration(c.RollbackTimeoutSeconds) * time.Second
}

// Load reads and validates the configuration in dir, applying defaults.
func Load(dir string) (Config, error) {
	c := Config{Dir: dir}
	raw, err := os.ReadFile(c.path("agent.json"))
	if err != nil {
		return c, fmt.Errorf("read agent.json: %w", err)
	}
	if err := json.Unmarshal(raw, &c); err != nil {
		return c, fmt.Errorf("parse agent.json: %w", err)
	}
	cred, err := os.ReadFile(c.path("credential"))
	if err != nil {
		return c, fmt.Errorf("read credential: %w", err)
	}
	c.Credential = strings.TrimSpace(string(cred))
	if c.InterfaceName == "" {
		c.InterfaceName = DefaultInterfaceName
	}
	if c.RollbackTimeoutSeconds == 0 {
		c.RollbackTimeoutSeconds = DefaultRollbackTimeoutSeconds
	}
	return c, c.Validate()
}

// Validate checks all fields.
func (c Config) Validate() error {
	u, err := url.Parse(c.AgentEndpoint)
	if c.AgentEndpoint == "" || err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("agentEndpoint must be an http(s) URL, got %q", c.AgentEndpoint)
	}
	if !ValidInterfaceName(c.InterfaceName) {
		return fmt.Errorf("invalid interfaceName %q", c.InterfaceName)
	}
	if c.RollbackTimeoutSeconds <= 0 {
		return errors.New("rollbackTimeoutSeconds must be positive")
	}
	if c.Credential == "" {
		return errors.New("credential is empty")
	}
	return nil
}

// Save validates and writes agent.json and credential (0600), creating Dir
// (0700) if needed. Used by `wg-agent enroll`.
func (c Config) Save() error {
	if err := c.Validate(); err != nil {
		return err
	}
	if err := os.MkdirAll(c.Dir, 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	if err := WriteFileAtomic(c.path("agent.json"), append(raw, '\n'), 0o600); err != nil {
		return err
	}
	return WriteFileAtomic(c.path("credential"), []byte(c.Credential+"\n"), 0o600)
}

// WriteFileAtomic writes via a temp file in the same directory + rename.
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
