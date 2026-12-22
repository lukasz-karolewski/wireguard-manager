package agent_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/agent"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/wgconf"
)

const (
	testCredential = "wga_3q2-7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
	confPath       = "/etc/wireguard/wg0.conf"
	bakPath        = "/etc/wireguard/wg0.conf.bak"
	keyPath        = "/etc/wg-agent/private.key"
)

// ---- fake master: an in-process HTTP server speaking docs/agent-protocol.md ----

type fakeMaster struct {
	t   *testing.T
	srv *httptest.Server

	mu           sync.Mutex
	releases     map[int]protocol.Release
	desired      int
	reachable    bool
	unauthorized bool
	rejectStatus bool // respond 400 to status posts
	failConnects int  // respond 503 to this many upcoming SSE connects
	silent       bool
	autoUpdate   bool // sent as the site's settings on connect
	connects     int
	streams      map[int]chan protocol.Event
	nextStream   int
	kill         chan struct{} // closed to drop all open streams
	statuses     []protocol.Status
	statusCh     chan protocol.Status
}

func newFakeMaster(t *testing.T) *fakeMaster {
	m := &fakeMaster{
		t:         t,
		releases:  map[int]protocol.Release{},
		reachable: true,
		streams:   map[int]chan protocol.Event{},
		kill:      make(chan struct{}),
		statusCh:  make(chan protocol.Status, 10000),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/agent/events", m.events)
	mux.HandleFunc("GET /api/agent/releases/{id}", m.release)
	mux.HandleFunc("POST /api/agent/status", m.status)
	m.srv = httptest.NewServer(m.guard(mux))
	t.Cleanup(func() {
		m.SetReachable(true) // release streams so Close doesn't block
		m.DropStreams()
		m.srv.Close()
	})
	return m
}

// guard simulates the tunnel being down (connection dropped without a
// response) and checks the bearer credential.
func (m *fakeMaster) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.mu.Lock()
		if r.URL.Path == "/api/agent/events" {
			m.connects++ // every attempt that reaches the master, whatever the outcome
		}
		reachable, unauthorized := m.reachable, m.unauthorized
		m.mu.Unlock()
		if !reachable {
			if hj, ok := w.(http.Hijacker); ok {
				if c, _, err := hj.Hijack(); err == nil {
					c.Close()
					return
				}
			}
			panic(http.ErrAbortHandler)
		}
		if unauthorized || r.Header.Get("Authorization") != "Bearer "+testCredential {
			w.WriteHeader(http.StatusUnauthorized)
			w.Write(fixtures.Read(m.t, "error.response.json"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (m *fakeMaster) events(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	if m.failConnects > 0 {
		m.failConnects--
		m.mu.Unlock()
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	id := m.nextStream
	m.nextStream++
	ch := make(chan protocol.Event, 10)
	m.streams[id] = ch
	kill := m.kill
	silent, autoUpdate := m.silent, m.autoUpdate
	var initial *protocol.ReleaseEvent
	if rel, ok := m.releases[m.desired]; ok {
		initial = &protocol.ReleaseEvent{ReleaseID: rel.ReleaseID, Hash: rel.Hash}
	}
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		delete(m.streams, id)
		m.mu.Unlock()
	}()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	flush := func() { w.(http.Flusher).Flush() }
	if silent {
		flush()
		select {
		case <-r.Context().Done():
		case <-kill:
		}
		return
	}
	fmt.Fprint(w, ": connected\n\n")
	sendSettings := func(s protocol.SettingsEvent) {
		b, _ := json.Marshal(s)
		fmt.Fprintf(w, "event: settings\ndata: %s\n\n", b)
	}
	sendSettings(protocol.SettingsEvent{AutoUpdate: autoUpdate})
	send := func(ev protocol.ReleaseEvent) {
		b, _ := json.Marshal(ev)
		fmt.Fprintf(w, "event: release\ndata: %s\n\n", b)
	}
	if initial != nil {
		send(*initial)
	}
	flush()
	heartbeat := time.NewTicker(20 * time.Millisecond)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-kill:
			return
		case ev := <-ch:
			if ev.Settings != nil {
				sendSettings(*ev.Settings)
			} else if ev.Update {
				fmt.Fprintf(w, "event: update\ndata: %s\n", fixtures.Read(m.t, "event.update.json"))
			} else {
				send(*ev.Release)
			}
			flush()
		case <-heartbeat.C:
			fmt.Fprint(w, ": heartbeat\n\n")
			flush()
		}
	}
}

func (m *fakeMaster) release(w http.ResponseWriter, r *http.Request) {
	var id int
	fmt.Sscan(r.PathValue("id"), &id)
	m.mu.Lock()
	rel, ok := m.releases[id]
	m.mu.Unlock()
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		w.Write(fixtures.Read(m.t, "error.response.json"))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(rel)
}

func (m *fakeMaster) status(w http.ResponseWriter, r *http.Request) {
	var s protocol.Status
	if err := json.NewDecoder(r.Body).Decode(&s); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	m.mu.Lock()
	reject := m.rejectStatus
	if !reject {
		m.statuses = append(m.statuses, s)
	}
	m.mu.Unlock()
	if reject {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	select {
	case m.statusCh <- s:
	default:
	}
	w.WriteHeader(http.StatusNoContent)
}

// AddRelease registers a release without notifying (the agent sees it on its next connect).
func (m *fakeMaster) AddRelease(rel protocol.Release) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.releases[rel.ReleaseID] = rel
	m.desired = rel.ReleaseID
}

// Deploy registers a release and pushes it to every open stream.
func (m *fakeMaster) Deploy(rel protocol.Release) {
	m.AddRelease(rel)
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, ch := range m.streams {
		ch <- protocol.Event{Release: &protocol.ReleaseEvent{ReleaseID: rel.ReleaseID, Hash: rel.Hash}}
	}
}

// SetAutoUpdate changes the site's setting and pushes it to every open stream.
func (m *fakeMaster) SetAutoUpdate(on bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.autoUpdate = on
	for _, ch := range m.streams {
		ch <- protocol.Event{Settings: &protocol.SettingsEvent{AutoUpdate: on}}
	}
}

// RequestUpdate asks every connected agent to update.
func (m *fakeMaster) RequestUpdate() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, ch := range m.streams {
		ch <- protocol.Event{Update: true}
	}
}

func (m *fakeMaster) SetReachable(v bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.reachable = v
}

func (m *fakeMaster) DropStreams() {
	m.mu.Lock()
	defer m.mu.Unlock()
	close(m.kill)
	m.kill = make(chan struct{})
}

func (m *fakeMaster) Connects() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.connects
}

// WaitStatus returns the next status POST matching pred, failing after a timeout.
func (m *fakeMaster) WaitStatus(pred func(protocol.Status) bool) protocol.Status {
	m.t.Helper()
	timeout := time.After(5 * time.Second)
	for {
		select {
		case s := <-m.statusCh:
			if pred(s) {
				return s
			}
		case <-timeout:
			m.t.Fatalf("timed out waiting for status; got %s", m.statusLog())
			return protocol.Status{}
		}
	}
}

func (m *fakeMaster) statusLog() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, _ := json.Marshal(m.statuses)
	return string(b)
}

// ---- fake system: in-memory files + recorded wg/systemctl calls ----

type fakeSystem struct {
	mu      sync.Mutex
	files   map[string][]byte
	calls   []string // "syncconf wg0" / "restart wg0"
	applied []string // config content at the time of each apply call
	dump    string
	// onApply runs on every syncconf/restart with the on-disk config; a
	// returned error is the command failing.
	onApply func(conf string) error
}

func newFakeSystem() *fakeSystem {
	return &fakeSystem{files: map[string][]byte{}}
}

func (s *fakeSystem) ReadFile(path string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, ok := s.files[path]
	if !ok {
		return nil, fmt.Errorf("open %s: %w", path, fs.ErrNotExist)
	}
	return append([]byte(nil), b...), nil
}

func (s *fakeSystem) WriteFile(path string, data []byte, _ fs.FileMode) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.files[path] = append([]byte(nil), data...)
	return nil
}

func (s *fakeSystem) apply(kind, iface string) error {
	s.mu.Lock()
	conf := string(s.files["/etc/wireguard/"+iface+".conf"])
	s.calls = append(s.calls, kind+" "+iface)
	s.applied = append(s.applied, conf)
	hook := s.onApply
	s.mu.Unlock()
	if hook != nil {
		return hook(conf)
	}
	return nil
}

func (s *fakeSystem) SyncConf(_ context.Context, iface string) error {
	return s.apply("syncconf", iface)
}
func (s *fakeSystem) RestartInterface(_ context.Context, iface string) error {
	return s.apply("restart", iface)
}

func (s *fakeSystem) PeerDump(_ context.Context, iface string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dump == "" {
		return "", errors.New("wg: no such device")
	}
	return s.dump, nil
}

func (s *fakeSystem) File(path string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return string(s.files[path])
}

func (s *fakeSystem) SetFile(path, content string) {
	s.WriteFile(path, []byte(content), 0o600)
}

func (s *fakeSystem) Calls() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.calls...)
}

// ---- helpers ----

type testEnv struct {
	master *fakeMaster
	sys    *fakeSystem
	cancel context.CancelFunc
	done   chan error // receives Run's result once
}

type envOptions struct {
	rollbackTimeout time.Duration
	idleTimeout     time.Duration

	updater              agent.Updater
	updateConfirmTimeout time.Duration
	exit                 func(int)
}

// newEnv prepares a site as `wg-agent enroll` leaves it: private key in
// /etc/wg-agent, the fixture config (key injected) on disk, no applied state.
func newEnv(t *testing.T) (*fakeMaster, *fakeSystem) {
	m := newFakeMaster(t)
	sys := newFakeSystem()
	sys.SetFile(keyPath, string(fixtures.Read(t, "site-private-key.txt")))
	sys.SetFile(confPath, string(fixtures.Read(t, "site-config.injected.conf")))
	sys.dump = "priv\tpub\t51820\toff\n" +
		"Y2FiaW5QdWJsaWNLZXlBQUFBQUFBQUFBQUFBQUFBQUE=\t(none)\t203.0.113.7:51820\t10.13.2.0/24\t1797016000\t1048576\t524288\t3600\n"
	return m, sys
}

func startAgent(t *testing.T, m *fakeMaster, sys *fakeSystem, o envOptions) *testEnv {
	t.Helper()
	if o.rollbackTimeout == 0 {
		o.rollbackTimeout = 5 * time.Second
	}
	if o.idleTimeout == 0 {
		o.idleTimeout = 2 * time.Second
	}
	cfg := config.Config{
		Dir: config.DefaultDir, AgentEndpoint: m.srv.URL, Credential: testCredential,
		InterfaceName: "wg0", RollbackTimeoutSeconds: 90,
	}
	a := agent.New(agent.Options{
		Config:          cfg,
		System:          sys,
		Version:         "0.1.0",
		Logger:          slog.New(slog.NewTextHandler(testWriter{t}, nil)),
		BackoffMin:      5 * time.Millisecond,
		BackoffMax:      50 * time.Millisecond,
		IdleTimeout:     o.idleTimeout,
		StatusInterval:  100 * time.Millisecond,
		RollbackTimeout: o.rollbackTimeout,

		Updater:              o.updater,
		UpdateInterval:       20 * time.Millisecond,
		UpdateConfirmTimeout: o.updateConfirmTimeout,
		Exit:                 o.exit,
	})
	ctx, cancel := context.WithCancel(context.Background())
	env := &testEnv{master: m, sys: sys, cancel: cancel, done: make(chan error, 1)}
	go func() { env.done <- a.Run(ctx) }()
	t.Cleanup(env.stop)
	return env
}

func (e *testEnv) stop() {
	e.cancel()
	select {
	case <-e.done:
	case <-time.After(5 * time.Second):
		panic("agent did not stop")
	}
}

// waitExit returns what Run returned by itself.
func (e *testEnv) waitExit(t *testing.T) error {
	t.Helper()
	select {
	case err := <-e.done:
		e.done <- err // for stop
		return err
	case <-time.After(5 * time.Second):
		t.Fatal("agent did not exit")
		return nil
	}
}

type testWriter struct{ t *testing.T }

func (w testWriter) Write(p []byte) (int, error) {
	w.t.Log(strings.TrimRight(string(p), "\n"))
	return len(p), nil
}

// fixtureRelease is release 42 from release.response.json.
func fixtureRelease(t *testing.T) protocol.Release {
	var rel protocol.Release
	if err := json.Unmarshal(fixtures.Read(t, "release.response.json"), &rel); err != nil {
		t.Fatal(err)
	}
	return rel
}

// makeRelease builds a release with a correct hash.
func makeRelease(id int, conf string) protocol.Release {
	return protocol.Release{ReleaseID: id, Hash: wgconf.Hash([]byte(conf)), InterfaceName: "wg0", Config: conf}
}

func intp(v int) *int { return &v }

func appliedRelease(id int) func(protocol.Status) bool {
	return func(s protocol.Status) bool {
		return s.ApplyResult != nil && *s.ApplyResult == protocol.ResultApplied &&
			s.AppliedReleaseID != nil && *s.AppliedReleaseID == id
	}
}

func resultFor(result string, attempted int) func(protocol.Status) bool {
	return func(s protocol.Status) bool {
		return s.ApplyResult != nil && *s.ApplyResult == result &&
			s.AttemptedReleaseID != nil && *s.AttemptedReleaseID == attempted
	}
}

func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}
