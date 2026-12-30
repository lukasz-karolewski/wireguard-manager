package protocol_test

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/mlkem"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
)

func sealedFixture(t *testing.T) (*mlkem.DecapsulationKey1024, protocol.SealedRelease) {
	t.Helper()
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(fixtures.Read(t, "sealed-release.seed.txt"))))
	if err != nil {
		t.Fatal(err)
	}
	key, err := mlkem.NewDecapsulationKey1024(seed)
	if err != nil {
		t.Fatal(err)
	}
	var sealed protocol.SealedRelease
	if err := json.Unmarshal(fixtures.Read(t, "sealed-release.response.json"), &sealed); err != nil {
		t.Fatal(err)
	}
	return key, sealed
}

func TestSealedReleaseFixture(t *testing.T) {
	key, sealed := sealedFixture(t)
	req, _ := json.Marshal(protocol.SealedReleaseRequest{EncapsulationKey: key.EncapsulationKey().Bytes()})
	assertSameJSON(t, req, fixtures.Read(t, "sealed-release.request.json"))

	got, err := sealed.Open(key, 42)
	if err != nil {
		t.Fatal(err)
	}
	var want protocol.Release
	json.Unmarshal(fixtures.Read(t, "release.response.json"), &want)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("opened %+v, want %+v", got, want)
	}
}

func TestSealedReleaseRejectsAnythingElse(t *testing.T) {
	other, _ := mlkem.GenerateKey1024()
	flip := func(b []byte) []byte { c := append([]byte(nil), b...); c[0] ^= 1; return c }
	key, ok := sealedFixture(t)
	cases := []struct {
		name   string
		key    *mlkem.DecapsulationKey1024
		sealed protocol.SealedRelease
		id     int
	}{
		{"another key", other, ok, 42},
		{"another release", key, ok, 43},
		{"changed KEM ciphertext", key, protocol.SealedRelease{KEMCiphertext: flip(ok.KEMCiphertext), Nonce: ok.Nonce, Sealed: ok.Sealed}, 42},
		{"changed content", key, protocol.SealedRelease{KEMCiphertext: ok.KEMCiphertext, Nonce: ok.Nonce, Sealed: flip(ok.Sealed)}, 42},
		{"empty response", key, protocol.SealedRelease{}, 42},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if rel, err := c.sealed.Open(c.key, c.id); !errors.Is(err, protocol.ErrUnsealable) {
				t.Fatalf("opened as %+v, err %v", rel, err)
			}
		})
	}
}

func TestFetchReleaseAsksForASealedOneWithAFreshKey(t *testing.T) {
	plain := fixtures.Read(t, "release.response.json")
	seen := map[string]bool{}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/agent/releases/42", func(http.ResponseWriter, *http.Request) {
		t.Error("fetched the plain release from a master that can seal it")
	})
	mux.HandleFunc("POST /api/agent/releases/42", func(w http.ResponseWriter, r *http.Request) {
		var req protocol.SealedReleaseRequest
		json.NewDecoder(r.Body).Decode(&req)
		seen[string(req.EncapsulationKey)] = true
		ek, err := mlkem.NewEncapsulationKey1024(req.EncapsulationKey)
		if err != nil {
			t.Error(err)
			return
		}
		secret, ct := ek.Encapsulate()
		aesKey, _ := hkdf.Key(sha256.New, secret, nil, "wireguard-manager sealed release v1", 32)
		block, _ := aes.NewCipher(aesKey)
		gcm, _ := cipher.NewGCM(block)
		nonce := make([]byte, 12)
		json.NewEncoder(w).Encode(protocol.SealedRelease{KEMCiphertext: ct, Nonce: nonce, Sealed: gcm.Seal(nil, nonce, plain, []byte("42"))})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	c := protocol.NewClient(srv.URL, cred)
	for range 2 {
		rel, err := c.FetchRelease(context.Background(), 42)
		if err != nil || rel.Config != string(fixtures.Read(t, "site-config.conf")) {
			t.Fatalf("release %+v, err %v", rel, err)
		}
	}
	if len(seen) != 2 {
		t.Fatalf("%d distinct keys in 2 fetches", len(seen))
	}
}
