package protocol

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/mlkem"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
)

const sealedReleaseInfo = "wireguard-manager sealed release v1"

// ErrUnsealable means the master's answer can't be decrypted. Asking again
// won't help.
var ErrUnsealable = errors.New("cannot open sealed release")

// SealedReleaseRequest is the body of POST /api/agent/releases/:id.
type SealedReleaseRequest struct {
	EncapsulationKey []byte `json:"encapsulationKey"` // ML-KEM-1024, one-time
}

// SealedRelease is its response: a Release encrypted with AES-256-GCM under a
// key derived from the ML-KEM shared secret.
type SealedRelease struct {
	KEMCiphertext []byte `json:"kemCiphertext"`
	Nonce         []byte `json:"nonce"`
	Sealed        []byte `json:"sealed"`
}

// Open decrypts the release, which must be the one with the given id.
func (s SealedRelease) Open(key *mlkem.DecapsulationKey1024, id int) (Release, error) {
	fail := func(err error) (Release, error) {
		return Release{}, fmt.Errorf("%w %d: %w", ErrUnsealable, id, err)
	}
	secret, err := key.Decapsulate(s.KEMCiphertext)
	if err != nil {
		return fail(err)
	}
	aesKey, err := hkdf.Key(sha256.New, secret, nil, sealedReleaseInfo, 32)
	if err != nil {
		return fail(err)
	}
	block, err := aes.NewCipher(aesKey)
	if err != nil {
		return fail(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return fail(err)
	}
	if len(s.Nonce) != gcm.NonceSize() {
		return fail(errors.New("bad nonce size"))
	}
	plain, err := gcm.Open(nil, s.Nonce, s.Sealed, []byte(strconv.Itoa(id)))
	if err != nil {
		return fail(err)
	}
	var rel Release
	if err := json.Unmarshal(plain, &rel); err != nil {
		return fail(err)
	}
	return rel, nil
}
