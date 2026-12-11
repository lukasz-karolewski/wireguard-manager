package config_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
)

func write(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestLoadAppliesDefaults(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "agent.json", `{"agentEndpoint":"http://10.13.1.1:8888","futureField":true}`)
	write(t, dir, "credential", "wga_abc\n")

	c, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if c.AgentEndpoint != "http://10.13.1.1:8888" || c.Credential != "wga_abc" ||
		c.InterfaceName != "wg0" || c.RollbackTimeout() != 90*time.Second {
		t.Fatalf("unexpected config %+v", c)
	}
	if c.PrivateKeyPath() != filepath.Join(dir, "private.key") || c.StatePath() != filepath.Join(dir, "state.json") {
		t.Fatalf("unexpected paths %s %s", c.PrivateKeyPath(), c.StatePath())
	}
	if c.WireGuardConfigPath() != "/etc/wireguard/wg0.conf" {
		t.Fatalf("WireGuardConfigPath = %s", c.WireGuardConfigPath())
	}
}

func TestLoadRejectsInvalidConfig(t *testing.T) {
	cases := map[string]struct{ agentJSON, credential string }{
		"missing endpoint":   {`{}`, "wga_abc"},
		"non-http endpoint":  {`{"agentEndpoint":"ftp://x"}`, "wga_abc"},
		"bad interface name": {`{"agentEndpoint":"http://x:8888","interfaceName":"wg0; rm -rf /"}`, "wga_abc"},
		"leading dash iface": {`{"agentEndpoint":"http://x:8888","interfaceName":"-wg0"}`, "wga_abc"},
		"negative timeout":   {`{"agentEndpoint":"http://x:8888","rollbackTimeoutSeconds":-1}`, "wga_abc"},
		"empty credential":   {`{"agentEndpoint":"http://x:8888"}`, "  \n"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			write(t, dir, "agent.json", c.agentJSON)
			write(t, dir, "credential", c.credential)
			if _, err := config.Load(dir); err == nil {
				t.Fatal("expected error")
			}
		})
	}
	if _, err := config.Load(t.TempDir()); err == nil || !strings.Contains(err.Error(), "agent.json") {
		t.Fatalf("expected missing agent.json error, got %v", err)
	}
}

func TestSaveRoundTripsWithPrivatePermissions(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "wg-agent")
	in := config.Config{Dir: dir, AgentEndpoint: "http://10.13.1.1:8888", Credential: "wga_x",
		InterfaceName: "wg1", RollbackTimeoutSeconds: 120}
	if err := in.Save(); err != nil {
		t.Fatal(err)
	}
	out, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if out != in {
		t.Fatalf("round trip: %+v != %+v", out, in)
	}
	for _, f := range []string{"agent.json", "credential"} {
		st, err := os.Stat(filepath.Join(dir, f))
		if err != nil || st.Mode().Perm() != 0o600 {
			t.Fatalf("%s perms = %v, err = %v", f, st.Mode().Perm(), err)
		}
	}
}
