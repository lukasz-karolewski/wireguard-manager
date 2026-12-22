package agent

import (
	"context"
	"errors"
	"math/rand/v2"
	"time"
)

// Updater replaces the agent's own binary. The production implementation is
// update.Updater; tests use a fake.
type Updater interface {
	// Check looks for a newer version and downloads it; "" means there is none. It may take minutes.
	Check(ctx context.Context) (string, error)
	// Install puts the downloaded version in place, to run after a restart.
	Install(version string) error
	// Pending reports whether the running version still has to be confirmed.
	Pending() bool
	Confirm() error
	// Rollback puts the previous version back, to run after a restart.
	Rollback() error
}

// ErrRestart is returned by Run when another agent binary was put in place.
var ErrRestart = errors.New("agent binary replaced; restart required")

// startUpdates arms the deadline of an update that just started running and
// begins looking for the next one.
func (a *Agent) startUpdates(ctx context.Context) {
	if a.updater == nil {
		return
	}
	if a.updater.Pending() {
		a.log.Info("running a new agent version; waiting to confirm it", "version", a.version)
		a.updateDeadline = time.Now().Add(a.updateConfirmTimeout)
		go a.superviseUpdate(ctx)
	}
	if a.autoUpdate {
		go a.checkForUpdates(ctx)
	}
}

// superviseUpdate rolls an unconfirmed version back when the run loop doesn't,
// because it hangs or keeps extending the deadline. It leaves room for one
// config apply and its rollback.
func (a *Agent) superviseUpdate(ctx context.Context) {
	select {
	case <-ctx.Done():
		return
	case <-time.After(3*a.updateConfirmTimeout + a.rollbackTimeout):
	}
	if !a.updater.Pending() {
		return
	}
	a.log.Error("new agent version is stuck; giving up on it")
	if err := a.updater.Rollback(); err != nil {
		a.log.Error("roll back agent update", "err", err)
		return
	}
	a.exit(1) // the run loop may be blocked, so it can't be asked to stop
}

// extendUpdateDeadline gives an unconfirmed version at least d from now.
func (a *Agent) extendUpdateDeadline(d time.Duration) {
	if t := time.Now().Add(d); !a.updateDeadline.IsZero() && t.After(a.updateDeadline) {
		a.updateDeadline = t
	}
}

// checkForUpdates hands every downloaded version to the session loop, so it is
// only installed while the agent is connected and not in the middle of an apply.
func (a *Agent) checkForUpdates(ctx context.Context) {
	// Random, so that sites don't all update (or hit GitHub) at the same moment.
	delay := rand.N(min(time.Hour, a.updateInterval))
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		version, err := a.updater.Check(ctx)
		if err != nil {
			a.log.Warn("agent update check failed", "err", err)
		}
		if version != "" {
			select {
			case <-ctx.Done():
				return
			case a.stagedUpdates <- version:
			}
		}
		delay = a.updateInterval + rand.N(a.updateInterval/4+1)
	}
}

func (a *Agent) installUpdate(version string) bool {
	if err := a.updater.Install(version); err != nil {
		a.log.Error("install agent update", "version", version, "err", err)
		return false
	}
	a.log.Info("agent update installed", "from", a.version, "to", version)
	return true
}

// confirmUpdate accepts a new version once the master has taken a periodic
// status report from it: by then it has held the stream for a while and dealt
// with the current release, not merely started.
func (a *Agent) confirmUpdate() {
	if a.updateDeadline.IsZero() {
		return
	}
	if err := a.updater.Confirm(); err != nil {
		a.log.Error("confirm agent update", "err", err)
		return // retried with the next report
	}
	a.updateDeadline = time.Time{}
}

// updateExpired rolls an unconfirmed version back when its time is up, and
// reports whether the agent must restart into the previous one. An unconfirmed
// config apply is settled first, by its own watchdog.
func (a *Agent) updateExpired() bool {
	if a.updateDeadline.IsZero() || a.state.Pending != nil || time.Now().Before(a.updateDeadline) {
		return false
	}
	a.log.Error("new agent version could not work with the master in time", "timeout", a.updateConfirmTimeout)
	a.updateDeadline = time.Time{}
	if err := a.updater.Rollback(); err != nil {
		a.log.Error("roll back agent update", "err", err)
		return false
	}
	return true
}
