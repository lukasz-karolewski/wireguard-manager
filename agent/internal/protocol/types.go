// Package protocol is the agent side of docs/agent-protocol.md: wire types,
// the SSE reader, `wg show dump` parsing and the HTTP client.
package protocol

// ReleaseEvent is the data of an SSE `release` event.
type ReleaseEvent struct {
	ReleaseID int    `json:"releaseId"`
	Hash      string `json:"hash"`
}

// Event is one SSE event the agent acts on; exactly one field is set.
type Event struct {
	Release  *ReleaseEvent
	Settings *SettingsEvent
	// Update: look for a new agent version now.
	Update bool
}

// SettingsEvent is the data of an SSE `settings` event.
type SettingsEvent struct {
	// AutoUpdate: install new agent versions without being asked.
	AutoUpdate bool `json:"autoUpdate"`
}

// Release is the body of GET /api/agent/releases/:id.
type Release struct {
	ReleaseID     int    `json:"releaseId"`
	Hash          string `json:"hash"`
	InterfaceName string `json:"interfaceName"`
	Config        string `json:"config"`
}

// Apply results.
const (
	ResultApplied    = "applied"
	ResultFailed     = "failed"
	ResultRolledBack = "rolled_back"
)

// Peer is one entry of Status.Peers.
type Peer struct {
	PublicKey       string  `json:"publicKey"`
	Endpoint        *string `json:"endpoint"`
	LatestHandshake int64   `json:"latestHandshake"`
	RxBytes         int64   `json:"rxBytes"`
	TxBytes         int64   `json:"txBytes"`
}

// Status is the body of POST /api/agent/status.
type Status struct {
	AgentVersion       string  `json:"agentVersion"`
	AppliedReleaseID   *int    `json:"appliedReleaseId"`
	AppliedHash        *string `json:"appliedHash"`
	ApplyResult        *string `json:"applyResult"`
	AttemptedReleaseID *int    `json:"attemptedReleaseId"`
	Error              string  `json:"error,omitempty"`
	Drift              bool    `json:"drift"`
	Peers              []Peer  `json:"peers"`
}
