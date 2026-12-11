package enroll_test

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/enroll"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
)

func fixtureBundle(t *testing.T) (string, protocol.Bundle) {
	t.Helper()
	var b protocol.Bundle
	if err := json.Unmarshal(fixtures.Read(t, "bootstrap-bundle.json"), &b); err != nil {
		t.Fatal(err)
	}
	return string(fixtures.Read(t, "bootstrap-bundle.txt")), b
}

// enrollSetup returns a fake system holding a site key in a temp config dir.
// agent.json/credential are written to the real temp dir by config.Save.
func enrollSetup(t *testing.T) (*fakeSystem, string) {
	dir := t.TempDir()
	sys := newFakeSystem()
	sys.files[filepath.Join(dir, "private.key")] = fixturePrivate + "\n"
	return sys, dir
}

func TestEnrollWritesConfigAndStartsServices(t *testing.T) {
	sys, dir := enrollSetup(t)
	encoded, b := fixtureBundle(t)

	res, err := enroll.Enroll(context.Background(), sys, dir, encoded)
	if err != nil {
		t.Fatal(err)
	}
	if res.InterfaceName != "wg0" || res.PublicKey != fixturePublic {
		t.Fatalf("result %+v", res)
	}
	want := strings.Replace(b.Config, "[Interface]\n", "[Interface]\nPrivateKey = "+fixturePrivate+"\n", 1)
	if got := sys.mustFile(t, wg0); got != want {
		t.Fatalf("wg0.conf:\n%s\nwant:\n%s", got, want)
	}
	if _, ok := sys.files[wg0+".bak"]; ok {
		t.Fatal("no .bak expected when there was no previous config")
	}
	if want := []string{"wg-quick@wg0", "wg-agent.service"}; !slices.Equal(sys.units, want) {
		t.Fatalf("units %v, want %v", sys.units, want)
	}
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AgentEndpoint != b.AgentEndpoint || cfg.Credential != b.Credential || cfg.InterfaceName != "wg0" ||
		cfg.RollbackTimeoutSeconds != b.RollbackTimeoutSeconds {
		t.Fatalf("saved config %+v", cfg)
	}
}

func TestEnrollBacksUpExistingInterfaceConfig(t *testing.T) {
	sys, dir := enrollSetup(t)
	encoded, _ := fixtureBundle(t)
	old := "[Interface]\nPrivateKey = " + fixturePrivate + "\nAddress = 10.0.0.1/24\n"
	sys.files[wg0] = old
	if _, err := enroll.Enroll(context.Background(), sys, dir, encoded); err != nil {
		t.Fatal(err)
	}
	if got := sys.mustFile(t, wg0+".bak"); got != old {
		t.Fatalf(".bak = %q", got)
	}
}

func TestEnrollTakesRollbackTimeoutFromBundle(t *testing.T) {
	sys, dir := enrollSetup(t)
	prev := config.Config{Dir: dir, AgentEndpoint: "http://10.0.0.1:8888", Credential: "wga_old", InterfaceName: "wg0", RollbackTimeoutSeconds: 300}
	if err := prev.Save(); err != nil {
		t.Fatal(err)
	}
	// The master owns the timeout: the bundle's value replaces the previously configured one.
	encoded, b := fixtureBundle(t)
	if _, err := enroll.Enroll(context.Background(), sys, dir, encoded); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.RollbackTimeoutSeconds != b.RollbackTimeoutSeconds || cfg.Credential != b.Credential {
		t.Fatalf("config %+v", cfg)
	}
}

func TestEnrollFailures(t *testing.T) {
	encoded, _ := fixtureBundle(t)
	cases := map[string]struct {
		setup     func(sys *fakeSystem, dir string)
		bundle    string
		wantUnits []string
	}{
		"invalid bundle": {bundle: "nope"},
		"no private key": {setup: func(sys *fakeSystem, dir string) { delete(sys.files, filepath.Join(dir, "private.key")) }},
		"corrupt key":    {setup: func(sys *fakeSystem, dir string) { sys.files[filepath.Join(dir, "private.key")] = "x\n" }},
		"write fails":    {setup: func(sys *fakeSystem, _ string) { sys.writeErr = errBoom }},
		"tunnel fails": {
			setup:     func(sys *fakeSystem, _ string) { sys.unitErr["wg-quick@wg0"] = errBoom },
			wantUnits: []string{"wg-quick@wg0"},
		},
	}
	for name, c := range cases {
		sys, dir := enrollSetup(t)
		if c.setup != nil {
			c.setup(sys, dir)
		}
		in := encoded
		if c.bundle != "" {
			in = c.bundle
		}
		if _, err := enroll.Enroll(context.Background(), sys, dir, in); err == nil {
			t.Errorf("%s: expected error", name)
		}
		if !slices.Equal(sys.units, c.wantUnits) {
			t.Errorf("%s: units %v, want %v", name, sys.units, c.wantUnits)
		}
	}
}
