// Package update replaces the running wg-agent binary with the newest GitHub
// release, and puts the previous binary back if the new one doesn't work.
//
// An update goes through these steps:
//
//  1. Check downloads the release binary next to the installed one, verifies it
//     against SHA256SUMS and runs its `version` command.
//  2. Install keeps the running binary as wg-agent.prev, records the update as
//     pending in update.json and moves the new binary into place. The agent then
//     exits and systemd starts the new version.
//  3. The new version calls Confirm once it has proven it can work with the
//     master, or Rollback when it can't in time.
//  4. A new version too broken to do either is caught by Guard, which the
//     systemd unit runs from wg-agent.prev before every start.
package update

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/config"
)

// PreviousSuffix is appended to the binary's path for the copy an update keeps.
const PreviousSuffix = ".prev"

const (
	repo = "lukasz-karolewski/wireguard-manager"

	defaultLatestURL   = "https://api.github.com/repos/" + repo + "/releases/latest"
	defaultDownloadURL = "https://github.com/" + repo + "/releases/download"

	checkTimeout  = 15 * time.Minute
	smokeTimeout  = 10 * time.Second
	maxBinarySize = 128 << 20

	// maxStarts is how often an unconfirmed version may be started before Guard
	// restores the previous one.
	maxStarts = 3
	// retryAfter is how long a version that was rolled back is left alone. It is
	// retried because the cause may have been the master being down, not the version.
	retryAfter = 24 * time.Hour
)

// Options configures an Updater. The URLs default to this repository's GitHub releases.
type Options struct {
	Exe     string // installed binary, e.g. /usr/local/bin/wg-agent
	Dir     string // holds update.json, e.g. /etc/wg-agent
	Version string // running version, e.g. agent-v0.1.2
	Logger  *slog.Logger

	LatestURL   string
	DownloadURL string
}

// Updater is safe for concurrent use.
type Updater struct {
	exe, dir, version      string
	latestURL, downloadURL string
	log                    *slog.Logger
	http                   *http.Client

	mu    sync.Mutex
	state state
}

// state is persisted to update.json.
type state struct {
	Pending *pending `json:"pending,omitempty"`
	Failed  *failed  `json:"failed,omitempty"`
}

// pending is an installed version that has not been confirmed yet.
type pending struct {
	From   string `json:"from"`
	To     string `json:"to"`
	Starts int    `json:"starts"`
}

// failed is the last version that was rolled back.
type failed struct {
	Version string    `json:"version"`
	At      time.Time `json:"at"`
}

// New loads the update state. A pending update to another version than the
// running one never took effect (or was replaced by hand) and is forgotten.
func New(o Options) *Updater {
	u, err := open(o)
	if err != nil {
		u.log.Warn("ignoring unreadable update state", "err", err)
	}
	if p := u.state.Pending; p != nil && p.To != u.version {
		u.log.Warn("discarding unfinished agent update", "to", p.To, "running", u.version)
		u.state.Pending = nil
		if err := u.save(); err != nil {
			u.log.Error("write update state", "err", err)
		}
		u.removePrevious()
	}
	return u
}

// open returns a usable Updater with empty state along with any error reading the state.
func open(o Options) (*Updater, error) {
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	if o.LatestURL == "" {
		o.LatestURL = defaultLatestURL
	}
	if o.DownloadURL == "" {
		o.DownloadURL = defaultDownloadURL
	}
	u := &Updater{
		exe: o.Exe, dir: o.Dir, version: o.Version,
		latestURL: o.LatestURL, downloadURL: o.DownloadURL,
		log: o.Logger,
		http: &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("too many redirects")
			}
			if via[0].URL.Scheme == "https" && req.URL.Scheme != "https" {
				return errors.New("refusing redirect from https to " + req.URL.Scheme)
			}
			return nil
		}},
	}
	raw, err := os.ReadFile(u.statePath())
	if err == nil {
		err = json.Unmarshal(raw, &u.state)
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		u.state = state{}
		return u, err
	}
	return u, nil
}

func (u *Updater) statePath() string    { return filepath.Join(u.dir, "update.json") }
func (u *Updater) previousPath() string { return u.exe + PreviousSuffix }

// stagedPath is on the same filesystem as the installed binary, so moving it into place is atomic.
func (u *Updater) stagedPath() string {
	return filepath.Join(filepath.Dir(u.exe), "."+filepath.Base(u.exe)+".new")
}

func (u *Updater) save() error {
	raw, err := json.MarshalIndent(u.state, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(u.statePath(), append(raw, '\n'), 0o600)
}

func (u *Updater) removePrevious() {
	if err := os.Remove(u.previousPath()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		u.log.Warn("remove previous agent binary", "err", err)
	}
}

// Pending reports whether the running version was installed by an update that
// has not been confirmed yet.
func (u *Updater) Pending() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.state.Pending != nil
}

// Check looks for a newer release and stages its verified binary for Install.
// It returns the staged version, or "" when there is nothing to update to. A
// recently rolled back version is skipped unless retryFailed is set.
func (u *Updater) Check(ctx context.Context, retryFailed bool) (string, error) {
	current, ok := parseVersion(u.version)
	if !ok || u.Pending() {
		return "", nil
	}
	ctx, cancel := context.WithTimeout(ctx, checkTimeout)
	defer cancel()

	tag, err := u.latestTag(ctx)
	if err != nil {
		return "", fmt.Errorf("find latest release: %w", err)
	}
	latest, ok := parseVersion(tag)
	if !ok {
		return "", fmt.Errorf("latest release %q is not an agent release", tag)
	}
	if !isUpgrade(current, latest) {
		if latest.major > current.major {
			u.log.Warn("a new major agent version is available; re-run install.sh to upgrade", "version", tag)
		}
		return "", nil
	}
	if !retryFailed && u.recentlyFailed(tag) {
		u.log.Info("not retrying an agent version that was rolled back recently", "version", tag)
		return "", nil
	}
	u.log.Info("downloading agent update", "version", tag)
	if err := u.stage(ctx, tag); err != nil {
		os.Remove(u.stagedPath())
		return "", fmt.Errorf("download %s: %w", tag, err)
	}
	return tag, nil
}

func (u *Updater) recentlyFailed(tag string) bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	f := u.state.Failed
	if f == nil || f.Version != tag {
		return false
	}
	// A negative age means the clock was wrong (no RTC on a Raspberry Pi): don't let it block retries.
	age := time.Since(f.At)
	return age >= 0 && age < retryAfter
}

func (u *Updater) get(ctx context.Context, url string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "wg-agent")
	resp, err := u.http.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("%s: unexpected HTTP status %d", url, resp.StatusCode)
	}
	return resp.Body, nil
}

func (u *Updater) latestTag(ctx context.Context) (string, error) {
	body, err := u.get(ctx, u.latestURL)
	if err != nil {
		return "", err
	}
	defer body.Close()
	var release struct {
		TagName string `json:"tag_name"`
	}
	if err := json.NewDecoder(io.LimitReader(body, 4<<20)).Decode(&release); err != nil {
		return "", err
	}
	return release.TagName, nil
}

// stage downloads, verifies and test-runs the binary of a release.
func (u *Updater) stage(ctx context.Context, tag string) error {
	asset := "wg-agent-linux-" + runtime.GOARCH // the release asset contract, see .github/workflows/agent.yaml
	base := u.downloadURL + "/" + tag + "/"
	want, err := u.checksum(ctx, base+"SHA256SUMS", asset)
	if err != nil {
		return err
	}
	body, err := u.get(ctx, base+asset)
	if err != nil {
		return err
	}
	defer body.Close()
	hash := sha256.New()
	if err := writeExecutable(u.stagedPath(), io.TeeReader(io.LimitReader(body, maxBinarySize), hash)); err != nil {
		return err
	}
	if got := hex.EncodeToString(hash.Sum(nil)); got != want {
		return fmt.Errorf("checksum mismatch for %s: got %s, want %s", asset, got, want)
	}
	// Catches a binary that can't run on this machine while the working one is still in place.
	ctx, cancel := context.WithTimeout(ctx, smokeTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, u.stagedPath(), "version").Output()
	if err != nil {
		return fmt.Errorf("test run: %w", err)
	}
	if got := string(bytes.TrimSpace(out)); got != tag {
		return fmt.Errorf("test run: binary reports version %q", got)
	}
	return nil
}

// checksum finds the entry for asset in a sha256sum-format file.
func (u *Updater) checksum(ctx context.Context, url, asset string) (string, error) {
	body, err := u.get(ctx, url)
	if err != nil {
		return "", err
	}
	defer body.Close()
	lines := bufio.NewScanner(io.LimitReader(body, 1<<20))
	for lines.Scan() {
		if f := strings.Fields(lines.Text()); len(f) == 2 && strings.TrimPrefix(f[1], "*") == asset {
			return f[0], nil
		}
	}
	if err := lines.Err(); err != nil {
		return "", err
	}
	return "", fmt.Errorf("no checksum for %s", asset)
}

func writeExecutable(path string, r io.Reader) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o755)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := io.Copy(f, r); err != nil {
		return err
	}
	if err := f.Chmod(0o755); err != nil { // regardless of umask
		return err
	}
	if err := f.Sync(); err != nil {
		return err
	}
	return f.Close()
}

// Install puts the binary staged by Check in place. The caller must then exit
// so that systemd starts the new version.
func (u *Updater) Install(tag string) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	current, err := os.ReadFile(u.exe)
	if err != nil {
		return err
	}
	if err := config.WriteFileAtomic(u.previousPath(), current, 0o755); err != nil {
		return fmt.Errorf("keep previous binary: %w", err)
	}
	// Recorded before the swap: a new version must never run without a way back.
	u.state.Pending = &pending{From: u.version, To: tag}
	err = u.save()
	if err == nil {
		err = os.Rename(u.stagedPath(), u.exe)
	}
	if err != nil {
		u.state.Pending = nil
		return errors.Join(err, u.save(), os.Remove(u.previousPath()))
	}
	return nil
}

// Confirm accepts the running version and discards the previous binary.
func (u *Updater) Confirm() error {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.state.Pending == nil {
		return nil
	}
	before := u.state
	u.state = state{}
	if err := u.save(); err != nil {
		u.state = before // still pending on disk, so the caller has to try again
		return err
	}
	u.log.Info("agent update confirmed", "from", before.Pending.From, "to", before.Pending.To)
	u.removePrevious()
	return nil
}

// Rollback puts the previous binary back. The caller must then exit so that
// systemd starts it.
func (u *Updater) Rollback() error {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.rollback()
}

func (u *Updater) rollback() error {
	p := u.state.Pending
	if p == nil {
		return errors.New("no update to roll back")
	}
	u.state = state{Failed: &failed{Version: p.To, At: time.Now()}}
	if err := os.Rename(u.previousPath(), u.exe); err != nil {
		// Without a previous binary there is nothing left to try; keep running this one.
		return errors.Join(fmt.Errorf("restore previous agent: %w", err), u.save())
	}
	u.log.Error("agent update rolled back", "from", p.To, "to", p.From)
	if err := u.save(); err != nil {
		// The previous binary is back, which is what counts; it discards the stale state when it starts.
		u.log.Error("write update state", "err", err)
	}
	return nil
}

// Guard runs from the previous binary before every start of the service. It
// restores that binary when the new version was started maxStarts times
// without being confirmed, i.e. when it crashes before it can roll back itself.
func Guard(o Options) error {
	u, err := open(o)
	if err != nil {
		// There may be an unconfirmed update that can't be tracked; this binary is known to work.
		u.log.Error("unreadable update state; restoring the previous agent", "err", err)
		if err := os.Rename(u.previousPath(), u.exe); err != nil {
			return err
		}
		return u.save()
	}
	p := u.state.Pending
	if p == nil {
		u.removePrevious() // left behind by a confirm that was cut short
		return nil
	}
	p.Starts++
	if p.Starts <= maxStarts {
		err := u.save()
		if err == nil {
			return nil
		}
		// Starts can't be counted, so a crashing version would never be caught.
		u.log.Error("write update state", "err", err)
	}
	u.log.Error("new agent version was never confirmed", "version", p.To)
	return u.rollback()
}
