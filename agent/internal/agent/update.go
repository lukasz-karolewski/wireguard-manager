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
	// retryFailed also accepts a version that was rolled back recently.
	Check(ctx context.Context, retryFailed bool) (string, error)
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

// stagedUpdate is a downloaded version that is ready to install.
type stagedUpdate struct {
	version   string
	requested bool // by an admin, rather than found on schedule
}

// updateChecks looks for updates during one session. Nothing it found outlives
// the session: by the next one the setting may have been turned off, or the
// release withdrawn.
type updateChecks struct {
	settings chan bool // latest value of the site's setting
	requests chan struct{}
	staged   chan stagedUpdate
	done     chan struct{} // closed when the checks have stopped
}

// resumeUpdate arms the deadline of an update that just started running.
func (a *Agent) resumeUpdate(ctx context.Context) {
	if a.updater == nil {
		return
	}
	if a.updater.Pending() {
		a.log.Info("running a new agent version; waiting to confirm it", "version", a.version)
		a.updateDeadline = time.Now().Add(a.updateConfirmTimeout)
		go a.superviseUpdate(ctx)
	}
}

// startUpdateChecks looks for updates until ctx ends. Wait for done before
// starting again: checks share the staged file.
func (a *Agent) startUpdateChecks(ctx context.Context) *updateChecks {
	c := &updateChecks{
		settings: make(chan bool, 1),
		requests: make(chan struct{}, 1),
		staged:   make(chan stagedUpdate),
		done:     make(chan struct{}),
	}
	if a.updater == nil {
		close(c.done)
		return c
	}
	go func() {
		defer close(c.done)
		a.checkForUpdates(ctx, c)
	}()
	return c
}

// setAutoUpdate applies the site's setting, which the master sends on every
// connect and change. An update that is already installed is confirmed or
// rolled back whatever the setting.
func (a *Agent) setAutoUpdate(c *updateChecks, on bool) {
	if a.updater == nil {
		return
	}
	if a.autoUpdate != on {
		a.log.Info("automatic agent updates", "on", on)
	}
	a.autoUpdate = on
	select {
	case <-c.settings: // replace a value that wasn't picked up yet
	default:
	}
	c.settings <- on
}

// requestUpdate looks for an update now, because the master asked for it.
func (a *Agent) requestUpdate(c *updateChecks) {
	if a.updater == nil {
		a.log.Warn("the master asked for an agent update, but this agent can't update itself")
		return
	}
	a.log.Info("the master asked for an agent update")
	select {
	case c.requests <- struct{}{}:
	default: // one is already waiting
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

// checkForUpdates looks for updates on schedule, once the master has said that
// the setting is on, and whenever the master asks. It hands every downloaded
// version to the session loop, so it is only installed while the agent is
// connected and not in the middle of an apply.
func (a *Agent) checkForUpdates(ctx context.Context, c *updateChecks) {
	autoUpdate := false
	for {
		var scheduled <-chan time.Time // never fires without autoUpdate
		if autoUpdate {
			if a.nextUpdateCheck.IsZero() {
				// Random, so that sites don't all update (or hit GitHub) at the same moment.
				a.nextUpdateCheck = time.Now().Add(rand.N(min(time.Hour, a.updateInterval)))
			}
			scheduled = time.After(time.Until(a.nextUpdateCheck))
		}
		requested := false
		select {
		case <-ctx.Done():
			return
		case autoUpdate = <-c.settings:
			if !autoUpdate {
				a.nextUpdateCheck = time.Time{}
			}
			continue
		case <-scheduled:
		case <-c.requests:
			requested = true
		}
		version, err := a.updater.Check(ctx, requested)
		if ctx.Err() != nil {
			return // still due, so a scheduled check runs again after reconnecting
		}
		if err != nil {
			a.log.Warn("agent update check failed", "err", err)
		}
		if requested && err == nil && version == "" {
			a.log.Info("no agent update to install", "version", a.version)
		}
		if version != "" {
			select {
			case <-ctx.Done():
				return
			case c.staged <- stagedUpdate{version, requested}:
			}
		}
		a.nextUpdateCheck = time.Now().Add(a.updateInterval + rand.N(a.updateInterval/4+1))
	}
}

func (a *Agent) installUpdate(staged stagedUpdate) bool {
	if !staged.requested && !a.autoUpdate {
		return false // turned off after the check started
	}
	if err := a.updater.Install(staged.version); err != nil {
		a.log.Error("install agent update", "version", staged.version, "err", err)
		return false
	}
	a.log.Info("agent update installed", "from", a.version, "to", staged.version)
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
