// Package fixtures loads the shared protocol fixtures from protocol/fixtures at
// the repository root, so the agent is tested against the same payloads as the
// master. Test-only helper.
package fixtures

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// Dir returns the absolute path of protocol/fixtures.
func Dir() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..", "..", "protocol", "fixtures")
}

// Read returns the raw bytes of a fixture file, failing the test if missing.
func Read(t testing.TB, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(Dir(), name))
	if err != nil {
		t.Fatalf("read fixture %s: %v", name, err)
	}
	return b
}
