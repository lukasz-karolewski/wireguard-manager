package protocol

import (
	"bufio"
	"encoding/json"
	"io"
	"strings"
)

// SSEReader extracts `release`, `settings` and `update` events from a text/event-stream
// body. Comments (heartbeats) and events with other names are skipped.
type SSEReader struct {
	sc *bufio.Scanner
}

func NewSSEReader(r io.Reader) *SSEReader {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	return &SSEReader{sc: sc}
}

// Next blocks until the next event. It returns io.EOF when the stream
// ends cleanly, or the underlying read error.
func (r *SSEReader) Next() (Event, error) {
	event, data := "", []string{}
	for r.sc.Scan() {
		line := strings.TrimSuffix(r.sc.Text(), "\r")
		switch {
		case line == "":
			name := event
			if name == "" {
				name = "message"
			}
			payload := strings.Join(data, "\n")
			event, data = "", data[:0]
			if payload == "" {
				continue
			}
			// Malformed data is ignored: the next connect sends the release and settings again.
			switch name {
			case "release":
				var ev ReleaseEvent
				if err := json.Unmarshal([]byte(payload), &ev); err == nil && ev.ReleaseID > 0 {
					return Event{Release: &ev}, nil
				}
			case "settings":
				var ev SettingsEvent
				if err := json.Unmarshal([]byte(payload), &ev); err == nil {
					return Event{Settings: &ev}, nil
				}
			case "update":
				return Event{Update: true}, nil
			}
		case strings.HasPrefix(line, ":"):
			// comment / heartbeat
		default:
			field, value, _ := strings.Cut(line, ":")
			value = strings.TrimPrefix(value, " ")
			switch field {
			case "event":
				event = value
			case "data":
				data = append(data, value)
			}
		}
	}
	if err := r.sc.Err(); err != nil {
		return Event{}, err
	}
	return Event{}, io.EOF
}
