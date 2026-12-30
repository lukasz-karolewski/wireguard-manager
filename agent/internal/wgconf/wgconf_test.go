package wgconf_test

import (
	"strings"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
)

func TestHashOfKeylessConfigMatchesFixture(t *testing.T) {
	conf := fixtures.Read(t, "site-config.conf")
	want := string(fixtures.Read(t, "site-config.sha256"))
	if got := wgconf.Hash(conf); got != want {
		t.Fatalf("Hash = %s, want %s", got, want)
	}
}

func TestInjectKeyProducesFixture(t *testing.T) {
	conf := fixtures.Read(t, "site-config.conf")
	key := fixtures.Read(t, "site-private-key.txt") // has trailing newline; must be trimmed
	want := string(fixtures.Read(t, "site-config.injected.conf"))
	got, err := wgconf.InjectKey(conf, string(key))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != want {
		t.Fatalf("InjectKey mismatch:\n%s\nwant:\n%s", got, want)
	}
}

func TestInjectKeyRejectsConfigWithKeyOrWithoutInterface(t *testing.T) {
	injected := fixtures.Read(t, "site-config.injected.conf")
	if _, err := wgconf.InjectKey(injected, "k"); err == nil {
		t.Fatal("expected error for config that already has PrivateKey")
	}
	if _, err := wgconf.InjectKey([]byte("[Peer]\nPublicKey = x\n"), "k"); err == nil {
		t.Fatal("expected error for config without [Interface]")
	}
	if _, err := wgconf.InjectKey(fixtures.Read(t, "site-config.conf"), "  \n"); err == nil {
		t.Fatal("expected error for empty key")
	}
}

func TestDiskHashReversesInjection(t *testing.T) {
	injected := fixtures.Read(t, "site-config.injected.conf")
	want := string(fixtures.Read(t, "site-config.sha256"))
	if got := wgconf.DiskHash(injected); got != want {
		t.Fatalf("DiskHash = %s, want %s", got, want)
	}
	edited := strings.Replace(string(injected), "ListenPort = 51820", "ListenPort = 51821", 1)
	if wgconf.DiskHash([]byte(edited)) == want {
		t.Fatal("edited config must hash differently")
	}
}

func TestInterfaceChanged(t *testing.T) {
	base := string(fixtures.Read(t, "site-config.conf"))
	injected := string(fixtures.Read(t, "site-config.injected.conf"))
	cases := []struct {
		name    string
		old     string
		next    string
		changed bool
	}{
		{"identical", base, base, false},
		{"old has private key injected", injected, base, false},
		{"peer added", base, base + "\n[Peer]\nPublicKey = new\nAllowedIPs = 10.13.1.9/32\n", false},
		{"comment in preamble changed", base, strings.Replace(base, "# Site: hub", "# Site: hub2", 1), false},
		{"listen port changed", base, strings.Replace(base, "ListenPort = 51820", "ListenPort = 51821", 1), true},
		{"postup removed", base, strings.Replace(base, "PostUp = iptables -A FORWARD -i %i -j ACCEPT\n", "", 1), true},
		{"no previous config", "", base, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := wgconf.InterfaceChanged([]byte(c.old), []byte(c.next)); got != c.changed {
				t.Fatalf("InterfaceChanged = %v, want %v", got, c.changed)
			}
		})
	}
}

func TestClearAbsentPresharedKeys(t *testing.T) {
	const none = "PresharedKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n"
	cases := []struct{ name, conf, want string }{
		{"no peers", "[Interface]\nListenPort = 1\n", "[Interface]\nListenPort = 1\n"},
		{
			"only peers without a key get the empty one",
			"[Interface]\nListenPort = 1\n[Peer]\nPublicKey = a\n[Peer]\nPublicKey = b\npresharedkey=k\n[Peer]\nPublicKey = c\n",
			"[Interface]\nListenPort = 1\n[Peer]\nPublicKey = a\n" + none +
				"[Peer]\nPublicKey = b\npresharedkey=k\n[Peer]\nPublicKey = c\n" + none,
		},
		{"no trailing newline", "[Peer]\nPublicKey = a", "[Peer]\nPublicKey = a\n" + none},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := wgconf.ClearAbsentPresharedKeys(c.conf); got != c.want {
				t.Fatalf("got:\n%s\nwant:\n%s", got, c.want)
			}
		})
	}
}
