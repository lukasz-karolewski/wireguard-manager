// Package enroll implements `wg-agent enroll` and the key handling used by
// install.sh (`wg-agent key`). See docs/agent-protocol.md (bootstrap bundle).
package enroll

import (
	"context"
	"io/fs"
)

// System is what enrollment does to the host. The production implementation
// is system.OS; tests use an in-memory fake.
type System interface {
	ReadFile(path string) ([]byte, error)
	// WriteFile replaces path atomically with the given permissions.
	WriteFile(path string, data []byte, perm fs.FileMode) error
	MkdirAll(path string, perm fs.FileMode) error
	// EnableAndRestart runs systemctl enable <unit> and systemctl restart <unit>.
	EnableAndRestart(ctx context.Context, unit string) error
}
