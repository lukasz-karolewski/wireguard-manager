package protocol

import (
	"fmt"
	"strconv"
	"strings"
)

// ParsePeers parses the output of `wg show <iface> dump`. The first line
// describes the interface and is skipped; each following line is a peer:
// public-key, preshared-key, endpoint, allowed-ips, latest-handshake,
// transfer-rx, transfer-tx, persistent-keepalive (tab separated).
func ParsePeers(dump string) ([]Peer, error) {
	peers := []Peer{}
	lines := strings.Split(strings.TrimRight(dump, "\n"), "\n")
	for i, line := range lines {
		if i == 0 || strings.TrimSpace(line) == "" {
			continue
		}
		f := strings.Split(line, "\t")
		if len(f) < 8 {
			return nil, fmt.Errorf("wg dump line %d: expected 8 fields, got %d", i+1, len(f))
		}
		var nums [3]int64
		for j, s := range f[4:7] {
			n, err := strconv.ParseInt(s, 10, 64)
			if err != nil || n < 0 {
				return nil, fmt.Errorf("wg dump line %d: bad number %q", i+1, s)
			}
			nums[j] = n
		}
		p := Peer{PublicKey: f[0], LatestHandshake: nums[0], RxBytes: nums[1], TxBytes: nums[2]}
		if f[2] != "(none)" && f[2] != "" {
			ep := f[2]
			p.Endpoint = &ep
		}
		peers = append(peers, p)
	}
	return peers, nil
}
