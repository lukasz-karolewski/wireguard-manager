package protocol

import (
	"bytes"
	"context"
	"crypto/mlkem"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// StatusError is returned for any non-2xx response.
type StatusError struct {
	Code int
	Path string
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("%s: unexpected HTTP status %d", e.Path, e.Code)
}

// IsUnauthorized reports whether err is a 401 from the master, meaning the
// credential is unknown or revoked and the agent needs re-enrollment.
func IsUnauthorized(err error) bool {
	var se *StatusError
	return errors.As(err, &se) && se.Code == http.StatusUnauthorized
}

// Client talks to the master's agent API.
type Client struct {
	base       string
	credential string
	// HTTP is used for the long-lived SSE stream (no overall timeout).
	HTTP *http.Client
	// RequestTimeout bounds release fetches and status posts.
	RequestTimeout time.Duration
}

func NewClient(baseURL, credential string) *Client {
	return &Client{
		base:           strings.TrimRight(baseURL, "/"),
		credential:     credential,
		HTTP:           &http.Client{},
		RequestTimeout: 30 * time.Second,
	}
}

func (c *Client) do(ctx context.Context, method, path string, body []byte) (*http.Response, error) {
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.credential)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		io.Copy(io.Discard, io.LimitReader(resp.Body, 64*1024))
		resp.Body.Close()
		return nil, &StatusError{Code: resp.StatusCode, Path: path}
	}
	return resp, nil
}

// OpenEvents opens the SSE stream. The caller must close the returned body.
func (c *Client) OpenEvents(ctx context.Context) (io.ReadCloser, error) {
	resp, err := c.do(ctx, http.MethodGet, "/api/agent/events", nil)
	if err != nil {
		return nil, err
	}
	return resp.Body, nil
}

// FetchRelease fetches the rendered key-less config for a release, sealed to a
// one-time key (docs/adr/0004-sealed-releases.md). A master from before sealed
// releases answers 405 and is asked for a plain one, as it always served them.
func (c *Client) FetchRelease(ctx context.Context, id int) (Release, error) {
	ctx, cancel := context.WithTimeout(ctx, c.RequestTimeout)
	defer cancel()
	rel, err := c.fetchSealed(ctx, id)
	var se *StatusError
	if errors.As(err, &se) && se.Code == http.StatusMethodNotAllowed {
		return c.fetchPlain(ctx, id)
	}
	return rel, err
}

func (c *Client) fetchSealed(ctx context.Context, id int) (Release, error) {
	key, err := mlkem.GenerateKey1024()
	if err != nil {
		return Release{}, fmt.Errorf("generate one-time key: %w", err)
	}
	body, err := json.Marshal(SealedReleaseRequest{EncapsulationKey: key.EncapsulationKey().Bytes()})
	if err != nil {
		return Release{}, err
	}
	resp, err := c.do(ctx, http.MethodPost, fmt.Sprintf("/api/agent/releases/%d", id), body)
	if err != nil {
		return Release{}, err
	}
	defer resp.Body.Close()
	var sealed SealedRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&sealed); err != nil {
		return Release{}, fmt.Errorf("decode sealed release %d: %w", id, err)
	}
	return sealed.Open(key, id)
}

func (c *Client) fetchPlain(ctx context.Context, id int) (Release, error) {
	resp, err := c.do(ctx, http.MethodGet, fmt.Sprintf("/api/agent/releases/%d", id), nil)
	if err != nil {
		return Release{}, err
	}
	defer resp.Body.Close()
	var rel Release
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&rel); err != nil {
		return Release{}, fmt.Errorf("decode release %d: %w", id, err)
	}
	return rel, nil
}

// PostStatus reports agent status to the master.
func (c *Client) PostStatus(ctx context.Context, s Status) error {
	if s.Peers == nil {
		s.Peers = []Peer{}
	}
	body, err := json.Marshal(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, c.RequestTimeout)
	defer cancel()
	resp, err := c.do(ctx, http.MethodPost, "/api/agent/status", body)
	if err != nil {
		return err
	}
	resp.Body.Close()
	return nil
}
