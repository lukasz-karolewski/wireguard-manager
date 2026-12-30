package agent_test

import (
	"errors"
	"strings"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
	"reflect"
	"testing"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
)

func TestFreshAgentReportsThenAppliesDesiredReleaseWithInjectedKey(t *testing.T) {
	m, sys := newEnv(t)
	sys.SetFile(confPath, "[Interface]\nPrivateKey = old\nAddress = 10.13.1.1/16\nListenPort = 51820\n")
	before := sys.File(confPath)
	m.AddRelease(fixtureRelease(t))
	startAgent(t, m, sys, envOptions{})

	first := m.WaitStatus(func(protocol.Status) bool { return true })
	// Nothing applied yet: the pre-existing config is not drift (there is no release to drift from).
	if first.AppliedReleaseID != nil || first.ApplyResult != nil || first.Drift || first.AgentVersion != "0.1.0" {
		t.Fatalf("first status should be never-applied without drift, got %+v", first)
	}

	s := m.WaitStatus(appliedRelease(42))
	want := string(fixtures.Read(t, "site-config.sha256"))
	if *s.AppliedHash != want || s.Drift || *s.AttemptedReleaseID != 42 || s.Error != "" {
		t.Fatalf("unexpected applied status %+v", s)
	}
	if len(s.Peers) != 1 || s.Peers[0].RxBytes != 1048576 || *s.Peers[0].Endpoint != "203.0.113.7:51820" {
		t.Fatalf("unexpected peers %+v", s.Peers)
	}
	if got := sys.File(confPath); got != string(fixtures.Read(t, "site-config.injected.conf")) {
		t.Fatalf("on-disk config is not the injected fixture:\n%s", got)
	}
	if sys.File(bakPath) != before {
		t.Fatalf(".bak should hold the previous config, got:\n%s", sys.File(bakPath))
	}
	// [Interface] gained PostUp/PostDown lines -> full restart.
	if calls := sys.Calls(); !reflect.DeepEqual(calls, []string{"restart wg0"}) {
		t.Fatalf("calls = %v", calls)
	}
}

// startApplied runs an agent that has applied fixture release 42 (on-disk
// config already equal, so it is a syncconf) and returns once 42 is confirmed.
func startApplied(t *testing.T, o envOptions) (*fakeMaster, *fakeSystem) {
	t.Helper()
	m, sys := newEnv(t)
	m.AddRelease(fixtureRelease(t))
	startAgent(t, m, sys, o)
	m.WaitStatus(appliedRelease(42))
	return m, sys
}

func base(t *testing.T) string { return string(fixtures.Read(t, "site-config.conf")) }

func TestUnchangedInterfaceUsesSyncconf(t *testing.T) {
	_, sys := startApplied(t, envOptions{})
	if calls := sys.Calls(); !reflect.DeepEqual(calls, []string{"syncconf wg0"}) {
		t.Fatalf("calls = %v", calls)
	}
}

func TestPeerOnlyChangeUsesSyncconfAndInterfaceChangeRestarts(t *testing.T) {
	m, sys := startApplied(t, envOptions{})

	peerChange := base(t) + "\n[Peer]\n# phone\nPublicKey = cGhvbmU=\nAllowedIPs = 10.13.1.5/32\n"
	m.Deploy(makeRelease(43, peerChange))
	m.WaitStatus(appliedRelease(43))

	ifaceChange := strings.Replace(peerChange, "ListenPort = 51820", "ListenPort = 51821", 1)
	m.Deploy(makeRelease(44, ifaceChange))
	s := m.WaitStatus(appliedRelease(44))

	want := []string{"syncconf wg0", "syncconf wg0", "restart wg0"}
	if calls := sys.Calls(); !reflect.DeepEqual(calls, want) {
		t.Fatalf("calls = %v, want %v", calls, want)
	}
	if s.Drift || *s.AppliedHash != wgconf.Hash([]byte(ifaceChange)) {
		t.Fatalf("unexpected status %+v", s)
	}
	injected, _ := wgconf.InjectKey([]byte(ifaceChange), string(fixtures.Read(t, "site-private-key.txt")))
	if sys.File(confPath) != string(injected) {
		t.Fatalf("on-disk config:\n%s", sys.File(confPath))
	}
	prev, _ := wgconf.InjectKey([]byte(peerChange), string(fixtures.Read(t, "site-private-key.txt")))
	if sys.File(bakPath) != string(prev) {
		t.Fatalf(".bak should be release 43, got:\n%s", sys.File(bakPath))
	}
}

func TestRejectedReleasesAreReportedFailedAndNeverWritten(t *testing.T) {
	cases := map[string]protocol.Release{
		"hash mismatch": {ReleaseID: 43, Hash: wgconf.Hash([]byte("other")), InterfaceName: "wg0",
			Config: base(t) + "\n[Peer]\nPublicKey = x\n"},
		"config contains PrivateKey": makeRelease(43, string(fixtures.Read(t, "site-config.injected.conf"))),
		"no [Interface]":             makeRelease(43, "[Peer]\nPublicKey = x\n"),
		"other interface": {ReleaseID: 43, Hash: wgconf.Hash([]byte(base(t))), InterfaceName: "wg1",
			Config: base(t)},
	}
	for name, rel := range cases {
		t.Run(name, func(t *testing.T) {
			m, sys := startApplied(t, envOptions{})
			before := sys.File(confPath)
			m.Deploy(rel)
			s := m.WaitStatus(resultFor(protocol.ResultFailed, 43))
			if *s.AppliedReleaseID != 42 || s.Error == "" {
				t.Fatalf("failed status should keep applied=42 and carry an error: %+v", s)
			}
			if sys.File(confPath) != before || len(sys.Calls()) != 1 {
				t.Fatalf("config must not be touched; calls = %v", sys.Calls())
			}
			// Not retried on reconnect: the next connect re-sends 43.
			connects := m.Connects()
			m.DropStreams()
			eventually(t, "reconnect", func() bool { return m.Connects() > connects })
			m.WaitStatus(resultFor(protocol.ResultFailed, 43))
			if len(sys.Calls()) != 1 {
				t.Fatalf("failed release was retried: %v", sys.Calls())
			}
		})
	}
}

func TestFailedApplyCommandRestoresBackupAndReportsStderr(t *testing.T) {
	m, sys := startApplied(t, envOptions{})
	good := sys.File(confPath)
	sys.onApply = func(conf string) error {
		if strings.Contains(conf, "Addres=") {
			return errors.New("Line unrecognized: `Addres=10.13.1.1/16'")
		}
		return nil
	}
	m.Deploy(makeRelease(43, strings.Replace(base(t), "Address = ", "Addres=", 1)))

	s := m.WaitStatus(resultFor(protocol.ResultFailed, 43))
	if !strings.Contains(s.Error, "Line unrecognized") || *s.AppliedReleaseID != 42 {
		t.Fatalf("unexpected status %+v", s)
	}
	if sys.File(confPath) != good {
		t.Fatalf("previous config not restored:\n%s", sys.File(confPath))
	}
	if calls := sys.Calls(); !reflect.DeepEqual(calls, []string{"syncconf wg0", "restart wg0", "restart wg0"}) {
		t.Fatalf("calls = %v", calls)
	}
}

func TestWatchdogRollsBackWhenMasterUnreachableAfterApply(t *testing.T) {
	m, sys := startApplied(t, envOptions{rollbackTimeout: 300 * time.Millisecond})
	good := sys.File(confPath)
	// Simulate the tunnel: the master is reachable only while the on-disk
	// config is not the broken one.
	sys.onApply = func(conf string) error {
		m.SetReachable(!strings.Contains(conf, "10.99.0.0"))
		return nil
	}
	broken := strings.Replace(base(t), "AllowedIPs = 10.13.2.0/24", "AllowedIPs = 10.99.0.0/24", 1)
	start := time.Now()
	m.Deploy(makeRelease(43, broken))

	s := m.WaitStatus(resultFor(protocol.ResultRolledBack, 43))
	if elapsed := time.Since(start); elapsed < 300*time.Millisecond {
		t.Fatalf("rolled back after %s, before the watchdog timeout", elapsed)
	}
	if *s.AppliedReleaseID != 42 || *s.AppliedHash != string(fixtures.Read(t, "site-config.sha256")) ||
		!strings.Contains(s.Error, "restored previous config") || s.Drift {
		t.Fatalf("unexpected rolled_back status %+v", s)
	}
	if sys.File(confPath) != good {
		t.Fatalf("config not restored:\n%s", sys.File(confPath))
	}
	if calls := sys.Calls(); !reflect.DeepEqual(calls, []string{"syncconf wg0", "syncconf wg0", "syncconf wg0"}) {
		t.Fatalf("calls = %v", calls)
	}

	// The rolled-back release is not re-applied on later reconnects, but a new deploy is.
	m.DropStreams()
	m.WaitStatus(resultFor(protocol.ResultRolledBack, 43))
	if len(sys.Calls()) != 3 {
		t.Fatalf("rolled-back release retried: %v", sys.Calls())
	}
	m.Deploy(makeRelease(44, base(t)+"\n[Peer]\nPublicKey = bmV3\n"))
	m.WaitStatus(appliedRelease(44))
}

// The master picks the hub's preshared key from what the site reported, so an
// apply it never heard of must not stick.
func TestWatchdogRollsBackWhenMasterNeverAcceptsTheReport(t *testing.T) {
	m, sys := startApplied(t, envOptions{rollbackTimeout: 300 * time.Millisecond})
	good := sys.File(confPath)
	setReject := func(v bool) {
		m.mu.Lock()
		m.rejectStatus = v
		m.mu.Unlock()
	}
	applies := 0
	sys.onApply = func(string) error {
		applies++
		setReject(applies == 1) // accept again once rolled back
		return nil
	}
	m.Deploy(makeRelease(43, base(t)+"\n[Peer]\nPublicKey = bmV3\n"))

	s := m.WaitStatus(resultFor(protocol.ResultRolledBack, 43))
	if *s.AppliedReleaseID != 42 || sys.File(confPath) != good {
		t.Fatalf("status %+v, config:\n%s", s, sys.File(confPath))
	}
}

func TestApplyIsConfirmedByReconnectWithinTimeout(t *testing.T) {
	m, sys := startApplied(t, envOptions{rollbackTimeout: 2 * time.Second})
	// Tunnel flaps briefly after the apply but comes back before the timeout.
	sys.onApply = func(string) error {
		m.SetReachable(false)
		time.AfterFunc(100*time.Millisecond, func() { m.SetReachable(true) })
		return nil
	}
	m.Deploy(makeRelease(43, base(t)+"\n[Peer]\nPublicKey = bmV3\n"))
	m.WaitStatus(appliedRelease(43))
	if len(sys.Calls()) != 2 {
		t.Fatalf("calls = %v", sys.Calls())
	}
}

func TestDriftIsReportedButNeverOverwritten(t *testing.T) {
	m, sys := startApplied(t, envOptions{})
	edited := strings.Replace(sys.File(confPath), "PersistentKeepalive = 3600", "PersistentKeepalive = 25", 1)
	sys.SetFile(confPath, edited)

	// Periodic report picks it up.
	s := m.WaitStatus(func(s protocol.Status) bool { return s.Drift })
	if *s.AppliedReleaseID != 42 || *s.ApplyResult != protocol.ResultApplied {
		t.Fatalf("unexpected status %+v", s)
	}
	// Reconnect re-sends release 42: still not overwritten.
	m.DropStreams()
	m.WaitStatus(func(s protocol.Status) bool { return s.Drift })
	if sys.File(confPath) != edited || len(sys.Calls()) != 1 {
		t.Fatalf("drifted config was touched; calls = %v", sys.Calls())
	}

	// Missing file also counts as drift.
	sys.mu.Lock()
	delete(sys.files, confPath)
	sys.mu.Unlock()
	m.WaitStatus(func(s protocol.Status) bool { return s.Drift })
}

func TestReconnectsWithBackoffAndPicksUpReleaseMissedWhileOffline(t *testing.T) {
	m, sys := startApplied(t, envOptions{})
	m.mu.Lock()
	m.failConnects = 3
	m.mu.Unlock()
	connects := m.Connects()
	m.DropStreams()
	// Deployed while the agent can't connect: no live stream receives it.
	m.AddRelease(makeRelease(43, base(t)+"\n[Peer]\nPublicKey = bWlzc2Vk\n"))

	m.WaitStatus(appliedRelease(43))
	// 3 refused + 1 that got 43 + 1 confirming reconnect.
	if got := m.Connects() - connects; got != 5 {
		t.Fatalf("connect attempts = %d, want 5", got)
	}
	if len(sys.Calls()) != 2 {
		t.Fatalf("calls = %v", sys.Calls())
	}
}

func TestSilentStreamIsTreatedAsDead(t *testing.T) {
	m, _ := startApplied(t, envOptions{idleTimeout: 150 * time.Millisecond})
	m.mu.Lock()
	m.silent = true
	m.mu.Unlock()
	m.DropStreams()
	connects := m.Connects()
	eventually(t, "reconnect after idle timeout", func() bool { return m.Connects() >= connects+3 })
}

func TestUnauthorizedKeepsRetryingWithBackoff(t *testing.T) {
	m, sys := newEnv(t)
	m.mu.Lock()
	m.unauthorized = true
	m.mu.Unlock()
	m.AddRelease(fixtureRelease(t))
	startAgent(t, m, sys, envOptions{})
	eventually(t, "several attempts", func() bool { return m.Connects() >= 3 })
	m.mu.Lock()
	m.unauthorized = false
	m.mu.Unlock()
	m.WaitStatus(appliedRelease(42))
}

func TestStatePersistsAcrossRestarts(t *testing.T) {
	m, sys := startApplied(t, envOptions{})
	// A second agent process on the same host does not re-apply 42.
	startAgent(t, m, sys, envOptions{})
	m.WaitStatus(appliedRelease(42))
	m.WaitStatus(appliedRelease(42))
	if len(sys.Calls()) != 1 {
		t.Fatalf("calls = %v", sys.Calls())
	}
}
