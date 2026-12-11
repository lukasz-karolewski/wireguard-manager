package agent

import (
	"context"
	"io/fs"
)

// System is everything the agent does to the host. The production
// implementation is system.OS; tests use an in-memory fake.
type System interface {
	ReadFile(path string) ([]byte, error)
	// WriteFile replaces path atomically with the given permissions.
	WriteFile(path string, data []byte, perm fs.FileMode) error
	// SyncConf applies /etc/wireguard/<iface>.conf peers without tearing the
	// interface down (wg syncconf <iface> <(wg-quick strip <iface>)).
	SyncConf(ctx context.Context, iface string) error
	// RestartInterface runs systemctl restart wg-quick@<iface>.
	RestartInterface(ctx context.Context, iface string) error
	// PeerDump returns the output of wg show <iface> dump.
	PeerDump(ctx context.Context, iface string) (string, error)
}
