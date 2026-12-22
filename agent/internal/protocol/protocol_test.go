package protocol_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/fixtures"
	"github.com/lukasz-karolewski/wireguard-manager/agent/internal/protocol"
)

const cred = "wga_3q2-7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"

func TestSSEReaderYieldsKnownEventsFromFixtureStream(t *testing.T) {
	stream := string(fixtures.Read(t, "events.stream.txt")) +
		"event: something-new\ndata: {\"x\":1}\n\n" +
		"event: settings\ndata: {\"autoUpdate\":" + "\n\n" + // malformed
		sseEvent("settings", fixtures.Read(t, "event.settings.json")) +
		sseEvent("update", fixtures.Read(t, "event.update.json"))
	r := protocol.NewSSEReader(strings.NewReader(stream))

	var want protocol.ReleaseEvent
	if err := json.Unmarshal(fixtures.Read(t, "event.release.json"), &want); err != nil {
		t.Fatal(err)
	}
	ev, err := r.Next()
	if err != nil {
		t.Fatal(err)
	}
	if ev.Release == nil || *ev.Release != want || ev.Update {
		t.Fatalf("event = %+v, want %+v", ev, want)
	}
	if ev, err := r.Next(); err != nil || ev.Settings == nil || !ev.Settings.AutoUpdate {
		t.Fatalf("event = %+v, err = %v; want settings (after a heartbeat, an unknown and a malformed event)", ev, err)
	}
	if ev, err := r.Next(); err != nil || !ev.Update || ev.Release != nil {
		t.Fatalf("event = %+v, err = %v; want update", ev, err)
	}
	if _, err := r.Next(); !errors.Is(err, io.EOF) {
		t.Fatalf("expected EOF at the end, got %v", err)
	}
}

// sseEvent frames a (possibly multi-line) JSON fixture as an SSE event.
func sseEvent(name string, data []byte) string {
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	return "event: " + name + "\ndata: " + strings.Join(lines, "\ndata: ") + "\n\n"
}

func TestStatusMarshalsLikeFixtures(t *testing.T) {
	for _, name := range []string{
		"status.request.applied.json",
		"status.request.failed.json",
		"status.request.rolled-back.json",
		"status.request.never-applied.json",
	} {
		t.Run(name, func(t *testing.T) {
			raw := fixtures.Read(t, name)
			var s protocol.Status
			if err := json.Unmarshal(raw, &s); err != nil {
				t.Fatal(err)
			}
			out, err := json.Marshal(s)
			if err != nil {
				t.Fatal(err)
			}
			assertSameJSON(t, out, raw)
		})
	}
}

func TestParsePeersFromWgDump(t *testing.T) {
	dump := "cHJpdmF0ZQ==\taHViUHVi\t51820\toff\n" +
		"Y2FiaW5QdWJsaWNLZXlBQUFBQUFBQUFBQUFBQUFBQUE=\t(none)\t203.0.113.7:51820\t10.13.2.0/24,192.168.2.0/24\t1797016000\t1048576\t524288\t3600\n" +
		"bGFwdG9wUHVibGljS2V5QUFBQUFBQUFBQUFBQUFBQUE=\t(none)\t(none)\t10.13.1.4/32\t0\t0\t0\toff\n"
	peers, err := protocol.ParsePeers(dump)
	if err != nil {
		t.Fatal(err)
	}
	var fixture protocol.Status
	if err := json.Unmarshal(fixtures.Read(t, "status.request.applied.json"), &fixture); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(peers, fixture.Peers) {
		t.Fatalf("peers = %+v, want %+v", peers, fixture.Peers)
	}
}

func TestParsePeersEmptyDumpGivesEmptySlice(t *testing.T) {
	peers, err := protocol.ParsePeers("")
	if err != nil || peers == nil || len(peers) != 0 {
		t.Fatalf("peers = %#v, err = %v; want empty non-nil slice", peers, err)
	}
}

func TestClientTalksToMaster(t *testing.T) {
	var posted []byte
	mux := http.NewServeMux()
	auth := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer "+cred {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write(fixtures.Read(t, "error.response.json"))
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("GET /api/agent/releases/42", auth(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(fixtures.Read(t, "release.response.json"))
	}))
	mux.HandleFunc("POST /api/agent/status", auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("status content-type = %q", r.Header.Get("Content-Type"))
		}
		posted, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("GET /api/agent/events", auth(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Write(fixtures.Read(t, "events.stream.txt"))
	}))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	c := protocol.NewClient(srv.URL+"/", cred)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	rel, err := c.FetchRelease(ctx, 42)
	if err != nil {
		t.Fatal(err)
	}
	if rel.ReleaseID != 42 || rel.InterfaceName != "wg0" || rel.Config != string(fixtures.Read(t, "site-config.conf")) {
		t.Fatalf("unexpected release %+v", rel)
	}

	var st protocol.Status
	json.Unmarshal(fixtures.Read(t, "status.request.applied.json"), &st)
	if err := c.PostStatus(ctx, st); err != nil {
		t.Fatal(err)
	}
	assertSameJSON(t, posted, fixtures.Read(t, "status.request.applied.json"))

	stream, err := c.OpenEvents(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	ev, err := protocol.NewSSEReader(stream).Next()
	if err != nil || ev.Release == nil || ev.Release.ReleaseID != 42 {
		t.Fatalf("event = %+v, err = %v", ev, err)
	}

	_, err = protocol.NewClient(srv.URL, "wga_wrong").FetchRelease(ctx, 42)
	if !protocol.IsUnauthorized(err) {
		t.Fatalf("expected unauthorized error, got %v", err)
	}
	_, err = c.FetchRelease(ctx, 7)
	var se *protocol.StatusError
	if !errors.As(err, &se) || se.Code != http.StatusNotFound {
		t.Fatalf("expected 404 StatusError, got %v", err)
	}
}

func assertSameJSON(t *testing.T, got, want []byte) {
	t.Helper()
	var g, w any
	if err := json.Unmarshal(got, &g); err != nil {
		t.Fatalf("got invalid JSON %s: %v", got, err)
	}
	json.Unmarshal(want, &w)
	if !reflect.DeepEqual(g, w) {
		var gb, wb bytes.Buffer
		json.Indent(&gb, got, "", " ")
		json.Indent(&wb, want, "", " ")
		t.Fatalf("JSON mismatch:\n%s\nwant:\n%s", gb.String(), wb.String())
	}
}
