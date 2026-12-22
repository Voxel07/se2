package store

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"time"

	"se2planner/internal/catalog"
)

const (
	maxOpenPerSession = 30
	maxOpenRequests   = 2000
	// How long visitors can see what became of their request.
	keepDecided = 90 * 24 * time.Hour
)

const (
	RequestOpen     = "open"
	RequestAccepted = "accepted"
	RequestDeclined = "declined"
)

// ChangeRequest is a visitor's wish to change the catalog.
type ChangeRequest struct {
	ID        string          `json:"id"`
	Slug      string          `json:"slug"` // empty for a new entry
	Kind      string          `json:"kind"`
	Name      string          `json:"name"` // of the entry when it was asked for
	Changes   catalog.Changes `json:"changes"`
	Note      string          `json:"note"`
	State     string          `json:"state"`
	CreatedAt time.Time       `json:"createdAt"`
	Browser   string          `json:"browser"` // tells sessions apart, cannot be used to get into one
}

const requestCols = `SELECT id, slug, kind, name, changes, note, state, created_at, owner FROM change_requests `

func (s *Store) requests(ctx context.Context, query string, args ...any) ([]ChangeRequest, error) {
	rows, err := s.db.QueryContext(ctx, requestCols+query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChangeRequest{}
	for rows.Next() {
		var q ChangeRequest
		var changes, owner []byte
		if err := rows.Scan(&q.ID, &q.Slug, &q.Kind, &q.Name, &changes, &q.Note, &q.State, &q.CreatedAt, &owner); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(changes, &q.Changes); err != nil {
			return nil, err
		}
		q.Browser = hex.EncodeToString(owner[:4])
		out = append(out, q)
	}
	return out, rows.Err()
}

// RequestsOf lists a session's own requests, the latest first.
func (s *Store) RequestsOf(ctx context.Context, owner Owner) ([]ChangeRequest, error) {
	return s.requests(ctx, `WHERE owner = ? ORDER BY created_at DESC LIMIT 50`, owner[:])
}

// OpenRequests lists what administrators have to decide, the oldest first.
func (s *Store) OpenRequests(ctx context.Context) ([]ChangeRequest, error) {
	return s.requests(ctx, `WHERE state = 'open' ORDER BY created_at LIMIT 100`)
}

func (s *Store) CountOpenRequests(ctx context.Context) (n int, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM change_requests WHERE state = 'open'`).Scan(&n)
	return n, err
}

// OpenRequest returns one that is not decided yet.
func (s *Store) OpenRequest(ctx context.Context, id string) (*ChangeRequest, error) {
	q, err := s.requests(ctx, `WHERE id = ? AND state = 'open'`, id)
	if err == nil && len(q) == 0 {
		err = ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &q[0], nil
}

func (s *Store) CreateRequest(ctx context.Context, owner Owner, q *ChangeRequest) error {
	changes, err := json.Marshal(q.Changes)
	if err != nil {
		return err
	}
	var own, all int
	if err := s.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(owner = ?), 0), COUNT(*) FROM change_requests WHERE state = 'open'`, owner[:]).Scan(&own, &all); err != nil {
		return err
	}
	if own >= maxOpenPerSession || all >= maxOpenRequests {
		return ErrRequests
	}
	if err := s.reserve(ctx, len(changes)+len(q.Note)+rowSize); err != nil {
		return err
	}
	q.ID, q.State = NewUUID(), RequestOpen
	q.CreatedAt = time.Now().UTC().Truncate(time.Millisecond)
	_, err = s.db.ExecContext(ctx, `INSERT INTO change_requests (id, owner, slug, kind, name, changes, note, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		q.ID, owner[:], q.Slug, q.Kind, q.Name, changes, q.Note, q.CreatedAt)
	return err
}

// DecideRequest moves a request from one state to another. It fails with
// ErrNotFound if someone else was faster.
func (s *Store) DecideRequest(ctx context.Context, id, from, to string) error {
	return affected(s.db.ExecContext(ctx, `UPDATE change_requests SET state = ?, decided_at = IF(? = 'open', NULL, UTC_TIMESTAMP(3)) WHERE id = ? AND state = ?`, to, to, id, from))
}

// ForgetRequests deletes those that were decided long ago.
func (s *Store) ForgetRequests(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM change_requests WHERE decided_at < ?`, time.Now().Add(-keepDecided))
	return err
}
