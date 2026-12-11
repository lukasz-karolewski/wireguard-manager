package protocol_test

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
)

func TestDecodeBundleMatchesFixture(t *testing.T) {
	var want protocol.Bundle
	if err := json.Unmarshal(fixtures.Read(t, "bootstrap-bundle.json"), &want); err != nil {
		t.Fatal(err)
	}
	got, err := protocol.DecodeBundle(string(fixtures.Read(t, "bootstrap-bundle.txt")))
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
	if got.InterfaceName != "wg0" || got.AgentEndpoint != "http://10.13.1.1:8888" || !strings.Contains(got.Config, "[Interface]") {
		t.Fatalf("unexpected bundle %+v", got)
	}
}

func encode(t *testing.T, m map[string]any) string {
	t.Helper()
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(raw)
}

func TestDecodeBundleRejectsInvalid(t *testing.T) {
	valid := func() map[string]any {
		return map[string]any{
			"version": 1, "agentEndpoint": "http://10.13.1.1:8888", "credential": "wga_x",
			"interfaceName": "wg0", "config": "[Interface]\nAddress = 10.13.1.1/16\n",
		}
	}
	cases := map[string]string{
		"not base64": "!!!not-base64!!!",
		"not json":   base64.StdEncoding.EncodeToString([]byte("nope")),
	}
	for name, mutate := range map[string]func(m map[string]any){
		"version 2":          func(m map[string]any) { m["version"] = 2 },
		"missing version":    func(m map[string]any) { delete(m, "version") },
		"bad endpoint":       func(m map[string]any) { m["agentEndpoint"] = "ftp://x" },
		"empty credential":   func(m map[string]any) { m["credential"] = "" },
		"leading dash iface": func(m map[string]any) { m["interfaceName"] = "-wg0" },
		"empty config":       func(m map[string]any) { m["config"] = "" },
		"config with key":    func(m map[string]any) { m["config"] = "[Interface]\nPrivateKey = abc\n" },
		"negative timeout":   func(m map[string]any) { m["rollbackTimeoutSeconds"] = -1 },
	} {
		m := valid()
		mutate(m)
		cases[name] = encode(t, m)
	}
	for name, in := range cases {
		if _, err := protocol.DecodeBundle(in); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
	if _, err := protocol.DecodeBundle("  " + encode(t, valid()) + "\n"); err != nil {
		t.Errorf("valid bundle with surrounding whitespace: %v", err)
	}
}

func TestDecodeBundleCarriesRollbackTimeout(t *testing.T) {
	b, err := protocol.DecodeBundle(string(fixtures.Read(t, "bootstrap-bundle.txt")))
	if err != nil {
		t.Fatal(err)
	}
	if b.RollbackTimeoutSeconds != 120 {
		t.Fatalf("rollbackTimeoutSeconds = %d, want the fixture's 120", b.RollbackTimeoutSeconds)
	}

	// A bundle without the field (older master) falls back to the default.
	legacy := encode(t, map[string]any{
		"version": 1, "agentEndpoint": "http://10.13.1.1:8888", "credential": "wga_x",
		"interfaceName": "wg0", "config": "[Interface]\nAddress = 10.13.1.1/16\n",
	})
	b, err = protocol.DecodeBundle(legacy)
	if err != nil {
		t.Fatal(err)
	}
	if b.RollbackTimeoutSeconds != 90 {
		t.Fatalf("rollbackTimeoutSeconds = %d, want default 90", b.RollbackTimeoutSeconds)
	}
}
