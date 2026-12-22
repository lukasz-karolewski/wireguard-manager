package update

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

const (
	oldVersion = "agent-v0.1.2"
	newVersion = "agent-v0.2.0"
)

// binary is a stand-in for wg-agent that only knows `version`.
func binary(version string) string { return "#!/bin/sh\necho " + version + "\n" }

// site is an installed agent plus a fake GitHub publishing one release.
type site struct {
	t        *testing.T
	exe, dir string
	srv      *httptest.Server
	latest   string // newest release tag
	asset    string // content of its binary
	sums     string // SHA256SUMS; derived from asset when empty
}

func newSite(t *testing.T) *site {
	s := &site{t: t, exe: filepath.Join(t.TempDir(), "wg-agent"), dir: t.TempDir(), latest: newVersion, asset: binary(newVersion)}
	s.write(s.exe, binary(oldVersion))
	name := "wg-agent-linux-" + runtime.GOARCH
	mux := http.NewServeMux()
	mux.HandleFunc("GET /latest", func(w http.ResponseWriter, _ *http.Request) {
		json.NewEncoder(w).Encode(map[string]string{"tag_name": s.latest})
	})
	mux.HandleFunc("GET /download/{tag}/{file}", func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.PathValue("tag") != s.latest:
			w.WriteHeader(http.StatusNotFound)
		case r.PathValue("file") == name:
			fmt.Fprint(w, s.asset)
		case r.PathValue("file") == "SHA256SUMS" && s.sums != "":
			fmt.Fprint(w, s.sums)
		case r.PathValue("file") == "SHA256SUMS":
			fmt.Fprintf(w, "%064d  wg-agent.service\n%x  %s\n", 0, sha256.Sum256([]byte(s.asset)), name)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	})
	s.srv = httptest.NewServer(mux)
	t.Cleanup(s.srv.Close)
	return s
}

func (s *site) options(version string) Options {
	return Options{
		Exe: s.exe, Dir: s.dir, Version: version,
		LatestURL: s.srv.URL + "/latest", DownloadURL: s.srv.URL + "/download",
	}
}

func (s *site) write(path, content string) {
	s.t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		s.t.Fatal(err)
	}
}

func (s *site) check(u *Updater, want string) {
	s.t.Helper()
	got, err := u.Check(s.t.Context(), false)
	if err != nil || got != want {
		s.t.Fatalf("Check() = %q, %v; want %q", got, err, want)
	}
}

// update installs newVersion and returns the updater of the new process.
func (s *site) update() *Updater {
	s.t.Helper()
	u := New(s.options(oldVersion))
	s.check(u, newVersion)
	if err := u.Install(newVersion); err != nil {
		s.t.Fatal(err)
	}
	return New(s.options(newVersion))
}

func (s *site) assertInstalled(version string) {
	s.t.Helper()
	got, err := os.ReadFile(s.exe)
	if err != nil || string(got) != binary(version) {
		s.t.Fatalf("installed binary = %q, %v; want %s", got, err, version)
	}
	if info, _ := os.Stat(s.exe); info.Mode().Perm() != 0o755 {
		s.t.Fatalf("mode = %v", info.Mode())
	}
}

func (s *site) assertNoPrevious() {
	s.t.Helper()
	if _, err := os.Stat(s.exe + PreviousSuffix); !os.IsNotExist(err) {
		s.t.Fatalf("previous binary still there (err %v)", err)
	}
}

func TestUpdateIsPendingUntilConfirmed(t *testing.T) {
	s := newSite(t)
	u := s.update()
	s.assertInstalled(newVersion)
	if !u.Pending() {
		t.Fatal("a fresh update must be pending")
	}
	if prev, _ := os.ReadFile(s.exe + PreviousSuffix); string(prev) != binary(oldVersion) {
		t.Fatalf("previous binary = %q", prev)
	}

	if err := u.Confirm(); err != nil {
		t.Fatal(err)
	}
	s.assertInstalled(newVersion)
	s.assertNoPrevious()
	if u.Pending() || New(s.options(newVersion)).Pending() {
		t.Fatal("still pending after Confirm")
	}
}

func TestCheckOnlyMovesForwardWithinTheMajorVersion(t *testing.T) {
	for _, tc := range []struct {
		running, latest string
		want            bool
	}{
		{"agent-v0.1.2", "agent-v0.1.3", true},
		{"agent-v0.1.9", "agent-v0.1.10", true},
		{"agent-v0.1.9", "agent-v0.2.0", true},
		{"agent-v0.1.2", "agent-v0.1.2", false},
		{"agent-v0.2.0", "agent-v0.1.9", false},
		{"agent-v0.9.0", "agent-v1.0.0", false},
		{"dev", "agent-v0.2.0", false},
	} {
		t.Run(tc.running+" to "+tc.latest, func(t *testing.T) {
			s := newSite(t)
			s.latest, s.asset = tc.latest, binary(tc.latest)
			want := ""
			if tc.want {
				want = tc.latest
			}
			s.check(New(s.options(tc.running)), want)
		})
	}
}

func TestCheckRejectsBadReleases(t *testing.T) {
	for name, tc := range map[string]struct {
		breakIt func(*site)
		want    string
	}{
		"checksum mismatch": {func(s *site) {
			s.sums = fmt.Sprintf("%064d  wg-agent-linux-%s\n", 0, runtime.GOARCH)
		}, "checksum mismatch"},
		"no checksum":   {func(s *site) { s.sums = "abc  something-else\n" }, "no checksum"},
		"does not run":  {func(s *site) { s.asset = "#!/bin/sh\nexit 1\n" }, "test run"},
		"wrong version": {func(s *site) { s.asset = binary("agent-v9.9.9") }, "reports version"},
		"not an agent":  {func(s *site) { s.latest = "v26.12.11" }, "not an agent release"},
	} {
		t.Run(name, func(t *testing.T) {
			s := newSite(t)
			tc.breakIt(s)
			u := New(s.options(oldVersion))
			got, err := u.Check(t.Context(), false)
			if got != "" || err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("Check() = %q, %v; want error containing %q", got, err, tc.want)
			}
			if _, err := os.Stat(u.stagedPath()); !os.IsNotExist(err) {
				t.Fatal("rejected download left behind")
			}
			s.assertInstalled(oldVersion)
		})
	}
}

func TestRolledBackVersionIsRetriedOnlyAfterAWhile(t *testing.T) {
	s := newSite(t)
	if err := s.update().Rollback(); err != nil {
		t.Fatal(err)
	}
	s.assertInstalled(oldVersion)
	s.assertNoPrevious()

	u := New(s.options(oldVersion))
	s.check(u, "")

	if got, err := u.Check(t.Context(), true); err != nil || got != newVersion {
		t.Fatalf("requested Check() = %q, %v; must not be held back", got, err)
	}

	u.state.Failed.At = time.Now().Add(-retryAfter - time.Minute)
	s.check(u, newVersion)
	u.state.Failed.At = time.Now().Add(time.Hour) // the clock was wrong back then
	s.check(u, newVersion)

	u.state.Failed.At = time.Now()
	s.latest, s.asset = "agent-v0.2.1", binary("agent-v0.2.1")
	s.check(u, "agent-v0.2.1") // a fixed release is not held back
}

func TestGuardRestoresAVersionThatKeepsCrashing(t *testing.T) {
	s := newSite(t)
	s.update()
	for range maxStarts {
		if err := Guard(s.options(oldVersion)); err != nil {
			t.Fatal(err)
		}
		s.assertInstalled(newVersion)
	}
	if err := Guard(s.options(oldVersion)); err != nil {
		t.Fatal(err)
	}
	s.assertInstalled(oldVersion)
	s.assertNoPrevious()

	u := New(s.options(oldVersion))
	if u.Pending() {
		t.Fatal("restored version must not be pending")
	}
	s.check(u, "")
}

func TestGuardCleansUpAfterAConfirmedUpdate(t *testing.T) {
	s := newSite(t)
	if err := s.update().Confirm(); err != nil {
		t.Fatal(err)
	}
	s.write(s.exe+PreviousSuffix, binary(oldVersion)) // as if Confirm was cut short
	if err := Guard(s.options(oldVersion)); err != nil {
		t.Fatal(err)
	}
	s.assertInstalled(newVersion)
	s.assertNoPrevious()
}

func TestUpdateThatNeverTookEffectIsForgotten(t *testing.T) {
	s := newSite(t)
	s.update()
	s.write(s.exe, binary(oldVersion))
	u := New(s.options(oldVersion))
	if u.Pending() {
		t.Fatal("pending although the old version is running")
	}
	s.assertNoPrevious()
	s.check(u, newVersion)
}

func TestFailedInstallLeavesTheAgentAlone(t *testing.T) {
	s := newSite(t)
	u := New(s.options(oldVersion))
	if err := u.Install(newVersion); err == nil { // nothing was staged
		t.Fatal("expected an error")
	}
	s.assertInstalled(oldVersion)
	s.assertNoPrevious()
	if u.Pending() || New(s.options(oldVersion)).Pending() {
		t.Fatal("a failed install must not be pending")
	}
}

func TestConfirmIsRetriedWhenTheStateCannotBeWritten(t *testing.T) {
	s := newSite(t)
	u := s.update()
	dir := u.dir
	u.dir = filepath.Join(dir, "missing")
	if err := u.Confirm(); err == nil {
		t.Fatal("expected an error")
	}
	if !u.Pending() {
		t.Fatal("must stay pending until the confirmation is stored")
	}
	if _, err := os.Stat(s.exe + PreviousSuffix); err != nil {
		t.Fatalf("previous binary removed too early: %v", err)
	}
	u.dir = dir
	if err := u.Confirm(); err != nil {
		t.Fatal(err)
	}
	s.assertNoPrevious()
}

func TestGuardRestoresPreviousWhenTheStateIsUnreadable(t *testing.T) {
	s := newSite(t)
	s.update()
	if err := os.WriteFile(filepath.Join(s.dir, "update.json"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Guard(s.options(oldVersion)); err != nil {
		t.Fatal(err)
	}
	s.assertInstalled(oldVersion)
	s.check(New(s.options(oldVersion)), newVersion)
}

func TestCorruptStateIsIgnored(t *testing.T) {
	s := newSite(t)
	if err := os.WriteFile(filepath.Join(s.dir, "update.json"), []byte("{"), fs.FileMode(0o600)); err != nil {
		t.Fatal(err)
	}
	s.check(New(s.options(oldVersion)), newVersion)
}
