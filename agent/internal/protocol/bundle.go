package protocol

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
)

// BundleVersion is the only bootstrap bundle version this agent understands.
const BundleVersion = 1

// Bundle is the decoded argument of `wg-agent enroll <bundle>`.
type Bundle struct {
	Version       int    `json:"version"`
	AgentEndpoint string `json:"agentEndpoint"`
	Credential    string `json:"credential"`
	InterfaceName string `json:"interfaceName"`
	Config        string `json:"config"`
}

// DecodeBundle decodes and validates a base64 bootstrap bundle. Surrounding
// whitespace (e.g. from copy/paste) is ignored.
func DecodeBundle(encoded string) (Bundle, error) {
	var b Bundle
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(encoded))
	if err != nil {
		return b, fmt.Errorf("bundle is not valid base64: %w", err)
	}
	if err := json.Unmarshal(raw, &b); err != nil {
		return b, fmt.Errorf("bundle is not valid JSON: %w", err)
	}
	if b.Version != BundleVersion {
		return b, fmt.Errorf("unsupported bundle version %d (want %d)", b.Version, BundleVersion)
	}
	cfg := config.Config{
		AgentEndpoint:          b.AgentEndpoint,
		Credential:             b.Credential,
		InterfaceName:          b.InterfaceName,
		RollbackTimeoutSeconds: config.DefaultRollbackTimeoutSeconds,
	}
	if err := cfg.Validate(); err != nil {
		return b, fmt.Errorf("invalid bundle: %w", err)
	}
	// The config must be key-less and injectable.
	if _, err := wgconf.InjectKey([]byte(b.Config), "probe"); err != nil {
		return b, fmt.Errorf("invalid bundle config: %w", err)
	}
	return b, nil
}
