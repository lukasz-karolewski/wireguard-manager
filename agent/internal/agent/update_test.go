package agent_test

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/agent"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
)

type fakeUpdater struct {
	mu         sync.Mutex
	available  string
	installErr error
	pending    bool
	calls      []string
}

func (u *fakeUpdater) record(call string) { u.calls = append(u.calls, call) }

func (u *fakeUpdater) Check(_ context.Context, retryFailed bool) (string, error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if retryFailed {
		u.record("requested check")
	} else {
		u.record("check")
	}
	return u.available, nil
}

func (u *fakeUpdater) Install(version string) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.record("install " + version)
	return u.installErr
}

func (u *fakeUpdater) Pending() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.pending
}

func (u *fakeUpdater) Confirm() error {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.record("confirm")
	u.pending = false
	return nil
}

func (u *fakeUpdater) Rollback() error {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.record("rollback")
	u.pending = false
	return nil
}

func (u *fakeUpdater) called(call string) bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	return slices.Contains(u.calls, call)
}

func anyStatus(protocol.Status) bool { return true }

func TestInstallsAvailableUpdateAndAsksForRestart(t *testing.T) {
	m, sys := newEnv(t)
	u := &fakeUpdater{available: "agent-v0.2.0"}
	env := startAgent(t, m, sys, envOptions{updater: u, autoUpdate: true})

	if err := env.waitExit(t); !errors.Is(err, agent.ErrRestart) {
		t.Fatalf("Run returned %v, want ErrRestart", err)
	}
	if !u.called("install agent-v0.2.0") {
		t.Fatalf("calls = %v", u.calls)
	}
}

func TestUpdateWaitsUntilConnected(t *testing.T) {
	m, sys := newEnv(t)
	m.SetReachable(false)
	u := &fakeUpdater{available: "agent-v0.2.0"}
	env := startAgent(t, m, sys, envOptions{updater: u, autoUpdate: true})

	eventually(t, "an update check", func() bool { return u.called("check") })
	eventually(t, "more connection attempts", func() bool { return m.Connects() > 3 })
	if u.called("install agent-v0.2.0") {
		t.Fatal("installed an update while the master was unreachable")
	}
	m.SetReachable(true)
	if err := env.waitExit(t); !errors.Is(err, agent.ErrRestart) {
		t.Fatalf("Run returned %v, want ErrRestart", err)
	}
}

func TestKeepsRunningWhenInstallFails(t *testing.T) {
	m, sys := newEnv(t)
	u := &fakeUpdater{available: "agent-v0.2.0", installErr: errors.New("read-only file system")}
	startAgent(t, m, sys, envOptions{updater: u, autoUpdate: true})

	eventually(t, "an install attempt", func() bool { return u.called("install agent-v0.2.0") })
	m.Deploy(fixtureRelease(t))
	m.WaitStatus(appliedRelease(42))
}

func TestNoUpdateChecksWhenAutoUpdateIsOff(t *testing.T) {
	m, sys := newEnv(t)
	u := &fakeUpdater{available: "agent-v0.2.0"}
	startAgent(t, m, sys, envOptions{updater: u})

	for range 3 { // 100ms apart; checks would come every 20ms
		m.WaitStatus(anyStatus)
	}
	if u.called("check") {
		t.Fatal("checked for updates with auto-update off")
	}
}

func TestUpdatesWhenTheMasterAsksEvenWithAutoUpdateOff(t *testing.T) {
	m, sys := newEnv(t)
	u := &fakeUpdater{available: "agent-v0.2.0"}
	env := startAgent(t, m, sys, envOptions{updater: u})
	m.WaitStatus(anyStatus)
	m.RequestUpdate()

	if err := env.waitExit(t); !errors.Is(err, agent.ErrRestart) {
		t.Fatalf("Run returned %v, want ErrRestart", err)
	}
	if !u.called("requested check") || !u.called("install agent-v0.2.0") {
		t.Fatalf("calls = %v", u.calls)
	}
}

func TestUpdateRequestWithNothingNewKeepsRunning(t *testing.T) {
	m, sys := newEnv(t)
	u := &fakeUpdater{}
	startAgent(t, m, sys, envOptions{updater: u})
	m.WaitStatus(anyStatus)
	m.RequestUpdate()

	eventually(t, "the requested check", func() bool { return u.called("requested check") })
	m.Deploy(fixtureRelease(t))
	m.WaitStatus(appliedRelease(42))
}

// Auto-update is off here: switching it off must not strand an installed update.
func TestConfirmsNewVersionOnceTheMasterAcceptsPeriodicStatus(t *testing.T) {
	m, sys := newEnv(t)
	u := &fakeUpdater{pending: true}
	startAgent(t, m, sys, envOptions{updater: u, updateConfirmTimeout: 5 * time.Second})

	m.WaitStatus(anyStatus)
	if u.called("confirm") {
		t.Fatal("confirmed right after connecting, before the version proved stable")
	}
	eventually(t, "confirmation", func() bool { return u.called("confirm") })
	if u.called("rollback") {
		t.Fatal("rolled back a working version")
	}
}

func TestRollsBackNewVersionThatCannotReachTheMaster(t *testing.T) {
	m, sys := newEnv(t)
	m.SetReachable(false)
	u := &fakeUpdater{pending: true}
	env := startAgent(t, m, sys, envOptions{updater: u, updateConfirmTimeout: 200 * time.Millisecond})

	if err := env.waitExit(t); !errors.Is(err, agent.ErrRestart) {
		t.Fatalf("Run returned %v, want ErrRestart", err)
	}
	if !u.called("rollback") || u.called("confirm") {
		t.Fatalf("calls = %v", u.calls)
	}
}

func TestRollsBackNewVersionWhoseStatusTheMasterRejects(t *testing.T) {
	m, sys := newEnv(t)
	m.rejectStatus = true
	u := &fakeUpdater{pending: true}
	env := startAgent(t, m, sys, envOptions{updater: u, updateConfirmTimeout: 300 * time.Millisecond})

	if err := env.waitExit(t); !errors.Is(err, agent.ErrRestart) {
		t.Fatalf("Run returned %v, want ErrRestart", err)
	}
	if !u.called("rollback") || u.called("confirm") {
		t.Fatalf("calls = %v", u.calls)
	}
}

func TestMasterReturningJustBeforeTheDeadlineDoesNotCauseARollback(t *testing.T) {
	m, sys := newEnv(t)
	m.SetReachable(false)
	u := &fakeUpdater{pending: true}
	startAgent(t, m, sys, envOptions{updater: u, updateConfirmTimeout: 400 * time.Millisecond})

	time.Sleep(330 * time.Millisecond) // less than one 100ms status interval before the deadline
	m.SetReachable(true)
	eventually(t, "confirmation", func() bool { return u.called("confirm") })
	if u.called("rollback") {
		t.Fatal("rolled back a working version")
	}
}

func TestBadConfigDoesNotRollBackTheAgentVersion(t *testing.T) {
	m, sys := newEnv(t)
	m.AddRelease(fixtureRelease(t))
	good := sys.File(confPath)
	sys.onApply = func(conf string) error {
		m.SetReachable(conf == good) // release 43 cuts the master off
		return nil
	}
	m.AddRelease(makeRelease(43, base(t)+"\n[Peer]\nPublicKey = cGhvbmU=\nAllowedIPs = 10.13.1.5/32\n"))
	u := &fakeUpdater{pending: true}
	startAgent(t, m, sys, envOptions{
		updater: u, updateConfirmTimeout: 300 * time.Millisecond, rollbackTimeout: 600 * time.Millisecond,
	})

	m.WaitStatus(resultFor(protocol.ResultRolledBack, 43))
	eventually(t, "confirmation", func() bool { return u.called("confirm") })
	if u.called("rollback") {
		t.Fatal("rolled back a working agent version because of a bad config")
	}
}

func TestRollsBackNewVersionThatHangs(t *testing.T) {
	m, sys := newEnv(t)
	m.AddRelease(fixtureRelease(t))
	unblock := make(chan struct{})
	sys.onApply = func(string) error {
		<-unblock
		return nil
	}
	u := &fakeUpdater{pending: true}
	exited := make(chan int, 1)
	startAgent(t, m, sys, envOptions{
		updater: u, updateConfirmTimeout: 50 * time.Millisecond, rollbackTimeout: 50 * time.Millisecond,
		exit: func(code int) { exited <- code },
	})
	t.Cleanup(func() { close(unblock) }) // before the agent is stopped

	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		t.Fatal("a hanging version was not rolled back")
	}
	if !u.called("rollback") {
		t.Fatalf("calls = %v", u.calls)
	}
}
