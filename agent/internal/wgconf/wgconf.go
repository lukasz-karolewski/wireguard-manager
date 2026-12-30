// Package wgconf implements the agent side of the config contract in
// docs/agent-protocol.md: hashing, private-key injection and the
// syncconf-vs-restart decision.
package wgconf

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"slices"
	"strings"
)

const interfaceHeader = "[Interface]"

// Hash is lowercase hex sha256 over the exact key-less config bytes.
func Hash(keyless []byte) string {
	sum := sha256.Sum256(keyless)
	return hex.EncodeToString(sum[:])
}

func isPrivateKeyLine(line string) bool {
	k, _, ok := strings.Cut(strings.TrimSpace(line), "=")
	return ok && strings.EqualFold(strings.TrimSpace(k), "PrivateKey")
}

// InjectKey inserts "PrivateKey = <key>" right after the first line that is
// exactly "[Interface]". It rejects configs that already carry a PrivateKey or
// have no [Interface] section.
func InjectKey(keyless []byte, key string) ([]byte, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return nil, errors.New("private key is empty")
	}
	lines := strings.SplitAfter(string(keyless), "\n")
	idx := -1
	for i, l := range lines {
		if isPrivateKeyLine(l) {
			return nil, errors.New("config already contains a PrivateKey line")
		}
		if idx < 0 && strings.TrimRight(l, "\r\n") == interfaceHeader {
			idx = i
		}
	}
	if idx < 0 {
		return nil, errors.New("config has no [Interface] line")
	}
	var b bytes.Buffer
	for i, l := range lines {
		b.WriteString(l)
		if i == idx {
			if !strings.HasSuffix(l, "\n") {
				b.WriteString("\n")
			}
			b.WriteString("PrivateKey = " + key + "\n")
		}
	}
	return b.Bytes(), nil
}

// StripKey reverses InjectKey: it removes the line immediately following the
// first "[Interface]" line if it starts with PrivateKey.
func StripKey(onDisk []byte) []byte {
	lines := strings.SplitAfter(string(onDisk), "\n")
	for i, l := range lines {
		if strings.TrimRight(l, "\r\n") == interfaceHeader {
			if i+1 < len(lines) && strings.HasPrefix(lines[i+1], "PrivateKey") {
				lines = slices.Delete(lines, i+1, i+2)
			}
			break
		}
	}
	return []byte(strings.Join(lines, ""))
}

// DiskHash hashes an on-disk (key-injected) config so it can be compared with
// a release hash.
func DiskHash(onDisk []byte) string {
	return Hash(StripKey(onDisk))
}

// noPresharedKey is how wg spells "no preshared key": 32 zero bytes.
const noPresharedKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

func isPresharedKeyLine(line string) bool {
	k, _, ok := strings.Cut(strings.TrimSpace(line), "=")
	return ok && strings.EqualFold(strings.TrimSpace(k), "PresharedKey")
}

// ClearAbsentPresharedKeys adds an explicit empty PresharedKey to every [Peer]
// that has none. `wg syncconf` leaves a running peer's preshared key in place
// when the config just doesn't mention one, so without this a removed (or rolled
// back) key would stay in use. Only for feeding `wg syncconf`; the config on
// disk stays as the master rendered it.
func ClearAbsentPresharedKeys(conf string) string {
	var out strings.Builder
	inPeer, hasKey := false, false
	endSection := func() {
		if inPeer && !hasKey {
			out.WriteString("PresharedKey = " + noPresharedKey + "\n")
		}
	}
	for _, l := range strings.Split(strings.TrimRight(conf, "\n"), "\n") {
		if t := strings.TrimSpace(l); strings.HasPrefix(t, "[") {
			endSection()
			inPeer, hasKey = strings.EqualFold(t, "[Peer]"), false
		}
		hasKey = hasKey || isPresharedKeyLine(l)
		out.WriteString(l + "\n")
	}
	endSection()
	return out.String()
}

// interfaceSettings returns the meaningful lines of the [Interface] section,
// ignoring blanks, comments and PrivateKey. ok is false if there is no section.
func interfaceSettings(conf []byte) (settings []string, ok bool) {
	in := false
	for _, raw := range strings.Split(string(conf), "\n") {
		l := strings.TrimSpace(raw)
		if strings.HasPrefix(l, "[") {
			if in {
				break
			}
			in = strings.EqualFold(l, interfaceHeader)
			ok = ok || in
			continue
		}
		if !in || l == "" || strings.HasPrefix(l, "#") || isPrivateKeyLine(l) {
			continue
		}
		settings = append(settings, l)
	}
	return settings, ok
}

// InterfaceChanged reports whether the [Interface] section differs between the
// currently applied config and the next one, i.e. whether `wg syncconf` is
// insufficient and wg-quick must be restarted. A missing/unparseable previous
// config counts as changed.
func InterfaceChanged(current, next []byte) bool {
	a, okA := interfaceSettings(current)
	b, okB := interfaceSettings(next)
	if !okA || !okB {
		return true
	}
	return !slices.Equal(a, b)
}
