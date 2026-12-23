package store

import (
	"context"
	"sync"
	"time"
)

const (
	// How long a measurement is used. What is saved meanwhile is added to it.
	measureEvery = 30 * time.Second
	// The traffic counts are kept apart. They get up to a tenth of the limit on top.
	trafficShare = 10
	// When old builds are deleted, a twentieth of the limit is made free at once.
	freeShare = 20
)

// usage is how much room things take.
type usage struct {
	mu             sync.Mutex
	total, traffic int64
	at             time.Time // when it was measured
}

// forget makes the next request measure again.
func (u *usage) forget() {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.at = time.Time{}
}

// Storage returns the bytes of everything visitors saved: builds and requests to
// change the catalog. The wiki's data, the traffic counts and the database's own
// files are not part of it.
func (s *Store) Storage(ctx context.Context) (int64, error) {
	s.usage.mu.Lock()
	defer s.usage.mu.Unlock()
	if err := s.measure(ctx); err != nil {
		return 0, err
	}
	return s.usage.total, nil
}

// measure needs usage.mu.
func (s *Store) measure(ctx context.Context) error {
	u := &s.usage
	if time.Since(u.at) < measureEvery {
		return nil
	}
	// The database updates the sizes of tables only after a tenth of them changed. This
	// looks at a few pages of each and takes milliseconds.
	rows, err := s.db.QueryContext(ctx, `ANALYZE NO_WRITE_TO_BINLOG TABLE visits, traffic`)
	if err != nil {
		return err
	}
	rows.Close()
	var total, traffic int64
	err = s.db.QueryRowContext(ctx, `SELECT (SELECT COALESCE(SUM(bytes + blueprint_bytes), 0) + COUNT(*) * ? FROM plans) + (SELECT COALESCE(SUM(bytes), 0) + COUNT(*) * ? FROM change_requests),
		(SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('traffic', 'visits'))`,
		rowSize, rowSize).Scan(&total, &traffic)
	if err != nil {
		return err
	}
	u.total, u.traffic, u.at = total, traffic, time.Now()
	return nil
}

// reserve has to be asked before a visitor's data is saved. At the limit it makes
// room by deleting builds nobody opened for MaxUnopened. If there are none, it
// fails with ErrFull.
func (s *Store) reserve(ctx context.Context, bytes int) error {
	if s.MaxBytes <= 0 {
		return nil
	}
	u := &s.usage
	u.mu.Lock()
	defer u.mu.Unlock()
	if err := s.measure(ctx); err != nil {
		return err
	}
	after := u.total + int64(bytes)
	if after > s.MaxBytes && s.MaxUnopened > 0 {
		freed, err := s.deleteUnopened(ctx, after-s.MaxBytes+s.MaxBytes/freeShare)
		if err != nil {
			u.at = time.Time{}
			return err
		}
		after -= freed
	}
	if after > s.MaxBytes {
		return ErrFull
	}
	u.total = after
	return nil
}

// deleteUnopened deletes the builds that were not opened for the longest time,
// until enough is free or none is left that is old enough.
func (s *Store) deleteUnopened(ctx context.Context, enough int64) (freed int64, err error) {
	before, builds := time.Now().Add(-s.MaxUnopened), 0
	defer func() {
		if builds > 0 {
			s.Log.Warn("the storage limit was reached, so builds nobody opened for long were deleted", "builds", builds, "bytes", freed, "not opened since", before.UTC())
		}
	}()
	batch := func() (n int, err error) {
		rows, err := s.db.QueryContext(ctx, `DELETE FROM plans WHERE opened_at < ? ORDER BY opened_at LIMIT 50 RETURNING bytes + blueprint_bytes`, before)
		if err != nil {
			return 0, err
		}
		defer rows.Close()
		for rows.Next() {
			var size int64
			if err := rows.Scan(&size); err != nil {
				return n, err
			}
			freed += size + rowSize
			n++
		}
		return n, rows.Err()
	}
	for freed < enough {
		n, err := batch()
		builds += n
		if err != nil || n == 0 {
			return freed, err
		}
	}
	return freed, nil
}

// reserveTraffic does the same for the traffic counts.
func (s *Store) reserveTraffic(ctx context.Context, bytes int) error {
	if s.MaxBytes <= 0 {
		return nil
	}
	u := &s.usage
	u.mu.Lock()
	defer u.mu.Unlock()
	if err := s.measure(ctx); err != nil {
		return err
	}
	if u.traffic+int64(bytes) > s.MaxBytes/trafficShare {
		return ErrFull
	}
	u.traffic += int64(bytes)
	return nil
}
