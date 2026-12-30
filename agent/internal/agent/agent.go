// Package agent is the wg-agent core: it keeps an SSE stream to the master
// open, reconciles the desired release with what is applied on the site,
// applies configs (syncconf vs restart), rolls back when the master becomes
// unreachable after an apply, and reports status, drift and peers.
//
// Behaviour follows docs/agent-protocol.md.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"sync/atomic"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
)

// Options configures an Agent. Zero durations take production defaults.
type Options struct {
	Config  config.Config
	System  System
	Version string
	Logger  *slog.Logger

	BackoffMin time.Duration // default 1s
	BackoffMax time.Duration // default 60s
	// IdleTimeout: a stream with no bytes for this long is considered dead (default 60s).
	IdleTimeout time.Duration
	// StatusInterval: periodic status/drift/peer report while connected (default 60s).
	StatusInterval time.Duration
	// RollbackTimeout overrides Config.RollbackTimeoutSeconds (tests).
	RollbackTimeout time.Duration
	// ConnectTimeout bounds dialing + waiting for SSE response headers (default 15s).
	ConnectTimeout time.Duration

	// Updater replaces the agent binary (nil: no update support).
	Updater Updater
	// UpdateInterval: time between update checks (default 6h). The first check comes within an hour of
	// automatic updates being turned on, or within UpdateInterval if that is shorter.
	UpdateInterval time.Duration
	// UpdateConfirmTimeout: how long a newly installed version has to prove itself (default 5m).
	UpdateConfirmTimeout time.Duration
	// Exit ends the process when a new version hangs (default os.Exit).
	Exit func(code int)
}

// Agent runs the reconcile loop. Create with New, start with Run.
type Agent struct {
	cfg     config.Config
	sys     System
	client  *protocol.Client
	log     *slog.Logger
	version string

	backoff         backoff
	idleTimeout     time.Duration
	statusInterval  time.Duration
	rollbackTimeout time.Duration

	// Only touched from the Run goroutine.
	state            state
	watchdogDeadline time.Time
	updateDeadline   time.Time // zero unless an update is waiting to be confirmed

	updater              Updater
	autoUpdate           bool      // the site's setting, as last sent by the master
	nextUpdateCheck      time.Time // zero while not scheduled; only touched by checkForUpdates
	updateInterval       time.Duration
	updateConfirmTimeout time.Duration
	exit                 func(code int)
}

// state is persisted to /etc/wg-agent/state.json.
type state struct {
	AppliedReleaseID   *int    `json:"appliedReleaseId"`
	AppliedHash        *string `json:"appliedHash"`
	ApplyResult        *string `json:"applyResult"`
	AttemptedReleaseID *int    `json:"attemptedReleaseId"`
	Error              string  `json:"error,omitempty"`
	// Pending is an apply that has not yet been confirmed by reconnecting to
	// the master; the watchdog rolls it back if confirmation doesn't come.
	Pending *pendingApply `json:"pending,omitempty"`
}

type pendingApply struct {
	ReleaseID int    `json:"releaseId"`
	Hash      string `json:"hash"`
	Restarted bool   `json:"restarted"`
	HasBackup bool   `json:"hasBackup"`
}

func New(o Options) *Agent {
	def := func(d *time.Duration, v time.Duration) {
		if *d <= 0 {
			*d = v
		}
	}
	def(&o.BackoffMin, time.Second)
	def(&o.BackoffMax, 60*time.Second)
	def(&o.IdleTimeout, 60*time.Second)
	def(&o.StatusInterval, 60*time.Second)
	def(&o.RollbackTimeout, o.Config.RollbackTimeout())
	def(&o.ConnectTimeout, 15*time.Second)
	def(&o.UpdateInterval, 6*time.Hour)
	def(&o.UpdateConfirmTimeout, 5*time.Minute)
	if o.Exit == nil {
		o.Exit = os.Exit
	}
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	client := protocol.NewClient(o.Config.AgentEndpoint, o.Config.Credential)
	client.HTTP = &http.Client{Transport: &http.Transport{
		Proxy:                 nil, // never proxy: the master is only reachable through the tunnel
		DialContext:           (&net.Dialer{Timeout: o.ConnectTimeout, KeepAlive: 30 * time.Second}).DialContext,
		ResponseHeaderTimeout: o.ConnectTimeout,
		MaxIdleConns:          4,
		IdleConnTimeout:       90 * time.Second,
	}}
	return &Agent{
		cfg:             o.Config,
		sys:             o.System,
		client:          client,
		log:             o.Logger,
		version:         o.Version,
		backoff:         backoff{min: o.BackoffMin, max: o.BackoffMax},
		idleTimeout:     o.IdleTimeout,
		statusInterval:  o.StatusInterval,
		rollbackTimeout: o.RollbackTimeout,

		updater:              o.Updater,
		updateInterval:       o.UpdateInterval,
		updateConfirmTimeout: o.UpdateConfirmTimeout,
		exit:                 o.Exit,
	}
}

func (a *Agent) confPath() string { return a.cfg.WireGuardConfigPath() }
func (a *Agent) bakPath() string  { return a.cfg.WireGuardConfigPath() + ".bak" }

// errReconnect ends a session after an apply so the stream must be
// re-established through the new config, which confirms the apply.
var errReconnect = errors.New("reconnecting to confirm apply")

// Run blocks until ctx is cancelled, or returns ErrRestart when the agent
// binary was replaced and the process must be restarted.
func (a *Agent) Run(ctx context.Context) error {
	a.loadState()
	if a.state.Pending != nil {
		a.log.Warn("resuming unconfirmed apply; watchdog restarted", "releaseId", a.state.Pending.ReleaseID)
		a.watchdogDeadline = time.Now().Add(a.rollbackTimeout)
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	a.resumeUpdate(ctx)
	for {
		err := a.session(ctx)
		if errors.Is(err, ErrRestart) {
			return err
		}
		if ctx.Err() != nil {
			return nil
		}
		if a.updateExpired() {
			return ErrRestart
		}
		delay := time.Duration(0)
		switch {
		case errors.Is(err, errReconnect):
		case protocol.IsUnauthorized(err):
			a.log.Error("master rejected the agent credential; re-enroll with `wg-agent enroll`", "err", err)
			delay = a.backoff.next()
		default:
			a.log.Warn("disconnected from master", "err", err)
			delay = a.backoff.next()
		}
		if !a.sleep(ctx, delay) {
			return nil
		}
	}
}

// sleep waits for d, but wakes early to fire the rollback watchdog.
func (a *Agent) sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	var wd <-chan time.Time
	if a.state.Pending != nil {
		wt := time.NewTimer(time.Until(a.watchdogDeadline))
		defer wt.Stop()
		wd = wt.C
	}
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
	case <-wd:
	}
	a.checkWatchdog(ctx)
	return true
}

func (a *Agent) checkWatchdog(ctx context.Context) {
	if a.state.Pending != nil && !time.Now().Before(a.watchdogDeadline) {
		a.rollback(ctx)
	}
}

// session opens one SSE stream and serves it until it ends.
func (a *Agent) session(ctx context.Context) error {
	a.checkWatchdog(ctx)
	sctx, cancel := context.WithCancel(ctx)
	defer cancel()

	// While an apply is unconfirmed, a connect attempt must not outlive the watchdog.
	var wdTimer *time.Timer
	if a.state.Pending != nil {
		wdTimer = time.AfterFunc(time.Until(a.watchdogDeadline), cancel)
	}
	body, err := a.client.OpenEvents(sctx)
	if wdTimer != nil && !wdTimer.Stop() {
		if body != nil {
			body.Close()
		}
		return errors.New("watchdog expired while connecting")
	}
	if err != nil {
		return err
	}
	defer body.Close()
	a.backoff.reset()
	a.log.Info("connected to master", "endpoint", a.cfg.AgentEndpoint)

	previous := a.state
	if p := previous.Pending; p != nil {
		a.state.AppliedReleaseID, a.state.AppliedHash = intPtr(p.ReleaseID), strPtr(p.Hash)
		a.state.AttemptedReleaseID, a.state.ApplyResult = intPtr(p.ReleaseID), strPtr(protocol.ResultApplied)
		a.state.Error = ""
		a.state.Pending = nil
	}
	reported := a.reportStatus(sctx)
	if p := previous.Pending; p != nil {
		if !reported {
			// The master must know what the site runs: it derives the hub's preshared key from that.
			a.state = previous
			return errors.New("apply not confirmed: the master did not accept the status report")
		}
		a.log.Info("apply confirmed by reconnect", "releaseId", p.ReleaseID)
		a.saveState()
	}
	if reported {
		a.extendUpdateDeadline(2 * a.statusInterval) // it works so far: let it reach the periodic report that confirms it
	}

	updates := a.startUpdateChecks(sctx)
	defer func() {
		cancel()
		<-updates.done
	}()

	activity := &activityReader{r: body}
	activity.touch()
	events := make(chan protocol.Event)
	readErr := make(chan error, 1)
	go func() {
		r := protocol.NewSSEReader(activity)
		for {
			ev, err := r.Next()
			if err != nil {
				readErr <- err
				return
			}
			select {
			case events <- ev:
			case <-sctx.Done():
				return
			}
		}
	}()

	statusTick := time.NewTicker(a.statusInterval)
	defer statusTick.Stop()
	idleCheck := time.NewTicker(min(a.idleTimeout/4, time.Second))
	defer idleCheck.Stop()
	for {
		select {
		case <-sctx.Done():
			return sctx.Err()
		case err := <-readErr:
			if err == io.EOF {
				err = errors.New("stream closed by master")
			}
			return err
		case <-idleCheck.C:
			if a.updateExpired() {
				return ErrRestart
			}
			if activity.idleFor() > a.idleTimeout {
				return fmt.Errorf("no data from master for %s", a.idleTimeout)
			}
		case <-statusTick.C:
			if a.reportStatus(sctx) {
				a.confirmUpdate()
			}
		case staged := <-updates.staged:
			if a.installUpdate(staged) {
				return ErrRestart
			}
		case ev := <-events:
			switch {
			case ev.Settings != nil:
				a.setAutoUpdate(updates, ev.Settings.AutoUpdate)
			case ev.Update:
				a.requestUpdate(updates)
			case ev.Release != nil:
				if err := a.reconcile(sctx, *ev.Release); err != nil {
					return err
				}
			}
		}
	}
}

// reconcile brings the site to the desired release ev.
func (a *Agent) reconcile(ctx context.Context, ev protocol.ReleaseEvent) error {
	st := &a.state
	if st.AppliedReleaseID != nil && *st.AppliedReleaseID == ev.ReleaseID &&
		st.AppliedHash != nil && *st.AppliedHash == ev.Hash {
		return nil
	}
	if st.AttemptedReleaseID != nil && *st.AttemptedReleaseID == ev.ReleaseID && st.ApplyResult != nil &&
		*st.ApplyResult != protocol.ResultApplied {
		a.log.Info("not retrying release whose last attempt did not succeed; deploy again to retry",
			"releaseId", ev.ReleaseID, "result", *st.ApplyResult)
		return nil
	}
	log := a.log.With("releaseId", ev.ReleaseID)
	log.Info("applying release")

	rel, err := a.client.FetchRelease(ctx, ev.ReleaseID)
	if err != nil {
		var se *protocol.StatusError
		if errors.As(err, &se) && se.Code >= 400 && se.Code < 500 && se.Code != http.StatusUnauthorized ||
			errors.Is(err, protocol.ErrUnsealable) {
			return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("fetch release: %v", err))
		}
		return fmt.Errorf("fetch release %d: %w", ev.ReleaseID, err) // transient: retried on reconnect
	}
	keyless := []byte(rel.Config)
	switch {
	case rel.ReleaseID != ev.ReleaseID:
		return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("master returned release %d", rel.ReleaseID))
	case rel.Hash != ev.Hash:
		return a.fail(ctx, ev.ReleaseID, "release hash differs from the hash in the release event")
	case wgconf.Hash(keyless) != rel.Hash:
		return a.fail(ctx, ev.ReleaseID, "config hash mismatch: sha256(config) != hash")
	case rel.InterfaceName != a.cfg.InterfaceName:
		return a.fail(ctx, ev.ReleaseID,
			fmt.Sprintf("release is for interface %q but agent manages %q", rel.InterfaceName, a.cfg.InterfaceName))
	}
	key, err := a.sys.ReadFile(a.cfg.PrivateKeyPath())
	if err != nil {
		return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("read private key: %v", err))
	}
	next, err := wgconf.InjectKey(keyless, string(key))
	if err != nil {
		return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("inject private key: %v", err))
	}

	current, readErr := a.sys.ReadFile(a.confPath())
	hasBackup := readErr == nil
	if hasBackup {
		if err := a.sys.WriteFile(a.bakPath(), current, 0o600); err != nil {
			return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("write backup: %v", err))
		}
	} else if !errors.Is(readErr, fs.ErrNotExist) {
		return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("read current config: %v", readErr))
	}
	restart := wgconf.InterfaceChanged(current, next)
	if err := a.sys.WriteFile(a.confPath(), next, 0o600); err != nil {
		return a.fail(ctx, ev.ReleaseID, fmt.Sprintf("write config: %v", err))
	}
	if err := a.apply(ctx, restart); err != nil {
		msg := err.Error()
		if hasBackup {
			if rerr := a.restore(ctx, restart); rerr != nil {
				msg += "\nrestoring previous config also failed: " + rerr.Error()
			} else {
				msg += "\nrestored previous config"
			}
		}
		return a.fail(ctx, ev.ReleaseID, msg)
	}

	log.Info("release applied; reconnecting to confirm", "restart", restart, "rollbackTimeout", a.rollbackTimeout)
	a.state.Pending = &pendingApply{ReleaseID: rel.ReleaseID, Hash: rel.Hash, Restarted: restart, HasBackup: hasBackup}
	a.watchdogDeadline = time.Now().Add(a.rollbackTimeout)
	a.saveState()
	return errReconnect
}

func (a *Agent) apply(ctx context.Context, restart bool) error {
	if restart {
		return a.sys.RestartInterface(ctx, a.cfg.InterfaceName)
	}
	return a.sys.SyncConf(ctx, a.cfg.InterfaceName)
}

// restore puts the .bak back and re-applies it the same way the failed config
// was applied (the [Interface] difference is symmetric).
func (a *Agent) restore(ctx context.Context, restart bool) error {
	bak, err := a.sys.ReadFile(a.bakPath())
	if err != nil {
		return err
	}
	if err := a.sys.WriteFile(a.confPath(), bak, 0o600); err != nil {
		return err
	}
	return a.apply(ctx, restart)
}

// fail records a failed attempt (keeping the applied release) and reports it.
func (a *Agent) fail(ctx context.Context, releaseID int, msg string) error {
	a.log.Error("apply failed", "releaseId", releaseID, "err", msg)
	a.state.AttemptedReleaseID = intPtr(releaseID)
	a.state.ApplyResult = strPtr(protocol.ResultFailed)
	a.state.Error = msg
	a.saveState()
	a.reportStatus(ctx)
	return nil
}

// rollback restores the previous config after the watchdog expired. The
// result is reported on the next successful connect.
func (a *Agent) rollback(ctx context.Context) {
	p := a.state.Pending
	msg := fmt.Sprintf("master unreachable %ds after applying release %d; restored previous config",
		int(a.rollbackTimeout.Seconds()), p.ReleaseID)
	if !p.HasBackup {
		msg = fmt.Sprintf("master unreachable %ds after applying release %d; no previous config to restore",
			int(a.rollbackTimeout.Seconds()), p.ReleaseID)
	} else if err := a.restore(ctx, p.Restarted); err != nil {
		msg += fmt.Sprintf("; re-applying it failed: %v", err)
	}
	a.log.Error("rollback", "releaseId", p.ReleaseID, "err", msg)
	a.state.AttemptedReleaseID = intPtr(p.ReleaseID)
	a.state.ApplyResult = strPtr(protocol.ResultRolledBack)
	a.state.Error = msg
	a.state.Pending = nil
	a.saveState()
	a.extendUpdateDeadline(a.updateConfirmTimeout) // the config cut the master off, not the agent version
}

// reportStatus posts the current status, including fresh drift and peers, and
// reports whether the master accepted it.
func (a *Agent) reportStatus(ctx context.Context) bool {
	s := protocol.Status{
		AgentVersion:       a.version,
		AppliedReleaseID:   a.state.AppliedReleaseID,
		AppliedHash:        a.state.AppliedHash,
		ApplyResult:        a.state.ApplyResult,
		AttemptedReleaseID: a.state.AttemptedReleaseID,
		Error:              a.state.Error,
		Drift:              a.drift(),
		Peers:              a.peers(ctx),
	}
	if err := a.client.PostStatus(ctx, s); err != nil {
		a.log.Warn("status report failed", "err", err)
		return false
	}
	return true
}

// drift compares the on-disk config (key stripped) with the applied hash.
// Before any release was applied there is nothing to drift from, so it is
// false. It never modifies anything.
func (a *Agent) drift() bool {
	if a.state.AppliedHash == nil {
		return false
	}
	onDisk, err := a.sys.ReadFile(a.confPath())
	drift := err != nil || wgconf.DiskHash(onDisk) != *a.state.AppliedHash
	if drift {
		a.log.Warn("drift: on-disk config differs from the applied release; not overwriting", "path", a.confPath())
	}
	return drift
}

func (a *Agent) peers(ctx context.Context) []protocol.Peer {
	dump, err := a.sys.PeerDump(ctx, a.cfg.InterfaceName)
	if err != nil {
		a.log.Warn("wg show dump failed", "err", err)
		return []protocol.Peer{}
	}
	peers, err := protocol.ParsePeers(dump)
	if err != nil {
		a.log.Warn("parse wg dump", "err", err)
		return []protocol.Peer{}
	}
	return peers
}

func (a *Agent) loadState() {
	raw, err := a.sys.ReadFile(a.cfg.StatePath())
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			a.log.Warn("read state", "err", err)
		}
		return
	}
	if err := json.Unmarshal(raw, &a.state); err != nil {
		a.log.Warn("corrupt state file; starting fresh", "err", err)
		a.state = state{}
	}
}

func (a *Agent) saveState() {
	raw, _ := json.MarshalIndent(a.state, "", "  ")
	if err := a.sys.WriteFile(a.cfg.StatePath(), append(raw, '\n'), 0o600); err != nil {
		a.log.Error("write state", "err", err)
	}
}

// activityReader records the time of the last successful read.
type activityReader struct {
	r    io.Reader
	last atomic.Int64
}

func (r *activityReader) touch() { r.last.Store(time.Now().UnixNano()) }

func (r *activityReader) idleFor() time.Duration {
	return time.Since(time.Unix(0, r.last.Load()))
}

func (r *activityReader) Read(p []byte) (int, error) {
	n, err := r.r.Read(p)
	if n > 0 {
		r.touch()
	}
	return n, err
}

func intPtr(v int) *int       { return &v }
func strPtr(v string) *string { return &v }
