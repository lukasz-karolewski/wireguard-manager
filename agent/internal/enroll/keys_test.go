package enroll_test

import (
	"encoding/base64"
	"strings"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/enroll"
)

// RFC 7748 §6.1 test vector (Alice).
const (
	rfcPrivate = "dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo="
	rfcPublic  = "hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo="
	// Fixture key protocol/fixtures/site-private-key.txt and its `wg pubkey`.
	fixturePrivate = "cHJpdmF0ZUtleUZvclRlc3RzT25seUFBQUFBQUFBQUE="
	fixturePublic  = "n+Ar3IXpEI4XDnfp7DQUi28mo4094T6kYfBTkpFJlAc="

	dir     = "/etc/wg-agent"
	keyPath = "/etc/wg-agent/private.key"
	wg0     = "/etc/wireguard/wg0.conf"
)

func TestPublicKey(t *testing.T) {
	for priv, want := range map[string]string{rfcPrivate: rfcPublic, fixturePrivate: fixturePublic, " " + rfcPrivate + "\n": rfcPublic} {
		got, err := enroll.PublicKey(priv)
		if err != nil || got != want {
			t.Errorf("PublicKey(%q) = %q, %v; want %q", priv, got, err, want)
		}
	}
	for _, bad := range []string{"", "not base64!", base64.StdEncoding.EncodeToString([]byte("short"))} {
		if _, err := enroll.PublicKey(bad); err == nil {
			t.Errorf("PublicKey(%q): expected error", bad)
		}
	}
}

func TestEnsureKeyGeneratesWhenMissing(t *testing.T) {
	sys := newFakeSystem()
	pub, err := enroll.EnsureKey(sys, dir, "wg0", enroll.KeyDefault)
	if err != nil {
		t.Fatal(err)
	}
	priv := strings.TrimSpace(sys.mustFile(t, keyPath))
	raw, err := base64.StdEncoding.DecodeString(priv)
	if err != nil || len(raw) != 32 {
		t.Fatalf("generated key %q is not 32 bytes of base64", priv)
	}
	if raw[0]&7 != 0 || raw[31]&0x80 != 0 || raw[31]&0x40 == 0 {
		t.Fatalf("generated key is not clamped like wg genkey")
	}
	if want, _ := enroll.PublicKey(priv); pub != want {
		t.Fatalf("returned public key %q does not match stored private key (%q)", pub, want)
	}
	if len(sys.dirs) == 0 || sys.dirs[0] != dir {
		t.Fatalf("config dir not created: %v", sys.dirs)
	}
}

func TestEnsureKeyKeepsExistingKeyByDefault(t *testing.T) {
	sys := newFakeSystem()
	sys.files[keyPath] = rfcPrivate + "\n"
	pub, err := enroll.EnsureKey(sys, dir, "wg0", enroll.KeyDefault)
	if err != nil || pub != rfcPublic {
		t.Fatalf("got %q, %v; want %q", pub, err, rfcPublic)
	}
	if _, rewritten := sys.perms[keyPath]; rewritten {
		t.Fatal("existing key must not be rewritten")
	}
}

func TestEnsureKeyFreshReplacesExistingKey(t *testing.T) {
	sys := newFakeSystem()
	sys.files[keyPath] = rfcPrivate + "\n"
	pub, err := enroll.EnsureKey(sys, dir, "wg0", enroll.KeyFresh)
	if err != nil {
		t.Fatal(err)
	}
	if pub == rfcPublic || strings.TrimSpace(sys.mustFile(t, keyPath)) == rfcPrivate {
		t.Fatal("--fresh-key must generate a new key")
	}
}

func TestEnsureKeyAdoptsFromInterfaceConfig(t *testing.T) {
	sys := newFakeSystem()
	sys.files[keyPath] = rfcPrivate + "\n" // adopt wins over an existing key
	sys.files["/etc/wireguard/wg1.conf"] = "# hub\n[Interface]\nAddress = 10.13.1.1/16\nprivatekey=" + fixturePrivate + "  \nListenPort = 51820\n\n[Peer]\nPublicKey = x\n"
	pub, err := enroll.EnsureKey(sys, dir, "wg1", enroll.KeyAdopt)
	if err != nil || pub != fixturePublic {
		t.Fatalf("got %q, %v; want %q", pub, err, fixturePublic)
	}
	if got := sys.mustFile(t, keyPath); got != fixturePrivate+"\n" {
		t.Fatalf("private.key = %q", got)
	}
}

func TestEnsureKeyAdoptErrors(t *testing.T) {
	cases := map[string]string{
		"missing config":      "",
		"no PrivateKey":       "[Interface]\nAddress = 10.0.0.1/24\n",
		"key only under peer": "[Interface]\nAddress = 10.0.0.1/24\n[Peer]\nPrivateKey = " + fixturePrivate + "\n",
		"invalid key":         "[Interface]\nPrivateKey = nope\n",
	}
	for name, conf := range cases {
		sys := newFakeSystem()
		if conf != "" {
			sys.files[wg0] = conf
		}
		if _, err := enroll.EnsureKey(sys, dir, "wg0", enroll.KeyAdopt); err == nil {
			t.Errorf("%s: expected error", name)
		}
		if _, written := sys.files[keyPath]; written {
			t.Errorf("%s: private.key must not be written on error", name)
		}
	}
}

func TestEnsureKeyRejectsCorruptExistingKey(t *testing.T) {
	sys := newFakeSystem()
	sys.files[keyPath] = "garbage\n"
	if _, err := enroll.EnsureKey(sys, dir, "wg0", enroll.KeyDefault); err == nil {
		t.Fatal("expected error for corrupt private.key")
	}
}

func TestEnsureKeyRejectsBadInterfaceName(t *testing.T) {
	if _, err := enroll.EnsureKey(newFakeSystem(), dir, "-wg0", enroll.KeyAdopt); err == nil {
		t.Fatal("expected error")
	}
}
