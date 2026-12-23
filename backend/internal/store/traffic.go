package store

import (
	"context"
	"math"
	"strings"
	"time"
)

// RouteLimited stands for requests that the rate limit turned away.
const RouteLimited = "Rate limited"

// TrafficKey is one route in one minute, counted in minutes since 1970.
type TrafficKey struct {
	Minute int64
	Route  string
}

type TrafficCount struct {
	Requests, ClientErrors, ServerErrors int
	Millis, Slowest, Bytes               int64
}

// Visit is a session that was active in a minute.
type Visit struct {
	Minute  int64
	Visitor Owner
}

// SaveTraffic adds counts to what is stored, all of them or none. It fails with
// ErrFull when they took up their share of the storage.
func (s *Store) SaveTraffic(ctx context.Context, counts map[TrafficKey]*TrafficCount, visits map[Visit]struct{}) error {
	if err := s.reserveTraffic(ctx, (len(counts)+len(visits))*100); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for k, c := range counts {
		_, err := tx.ExecContext(ctx, `INSERT INTO traffic (minute, route, requests, client_errors, server_errors, millis, slowest, bytes)
			VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE requests = requests + VALUES(requests),
			client_errors = client_errors + VALUES(client_errors), server_errors = server_errors + VALUES(server_errors),
			millis = millis + VALUES(millis), slowest = GREATEST(slowest, VALUES(slowest)), bytes = bytes + VALUES(bytes)`,
			k.Minute, k.Route, c.Requests, c.ClientErrors, c.ServerErrors, c.Millis, c.Slowest, c.Bytes)
		if err != nil {
			return err
		}
	}
	const batch = 500
	args := make([]any, 0, 2*batch)
	insert := func() error {
		if len(args) == 0 {
			return nil
		}
		_, err := tx.ExecContext(ctx, `INSERT IGNORE INTO visits (minute, visitor) VALUES (?,?)`+strings.Repeat(",(?,?)", len(args)/2-1), args...)
		args = args[:0]
		return err
	}
	for v := range visits {
		args = append(args, v.Minute, v.Visitor[:])
		if len(args) == 2*batch {
			if err := insert(); err != nil {
				return err
			}
		}
	}
	if err := insert(); err != nil {
		return err
	}
	return tx.Commit()
}

// ForgetTraffic deletes what is older than the given time.
func (s *Store) ForgetTraffic(ctx context.Context, before time.Time) error {
	for _, q := range []string{`DELETE FROM traffic WHERE minute < ?`, `DELETE FROM visits WHERE minute < ?`} {
		if _, err := s.db.ExecContext(ctx, q, before.Unix()/60); err != nil {
			return err
		}
	}
	return nil
}

// TrafficPoint covers one step of a chart.
type TrafficPoint struct {
	Time         time.Time `json:"time"` // when the step starts
	Requests     int       `json:"requests"`
	Users        int       `json:"users"`
	Millis       float64   `json:"millis"` // average for API requests
	Bytes        int64     `json:"bytes"`
	ClientErrors int       `json:"clientErrors"`
	ServerErrors int       `json:"serverErrors"`
	Limited      int       `json:"limited"`
}

type TrafficRoute struct {
	Route    string  `json:"route"`
	Requests int     `json:"requests"`
	Errors   int     `json:"errors"`
	Millis   float64 `json:"millis"`
	Slowest  int64   `json:"slowest"`
	Bytes    int64   `json:"bytes"`
}

type TrafficStats struct {
	StepMinutes int            `json:"stepMinutes"`
	Points      []TrafficPoint `json:"points"`
	Routes      []TrafficRoute `json:"routes"`
	Users       int            `json:"users"`     // different sessions in the whole time
	ActiveNow   int            `json:"activeNow"` // in the last five minutes
	Builds      int            `json:"builds"`
}

// Traffic sums up the last points×step minutes. The running minute is left
// out, so that every point covers the same time.
func (s *Store) Traffic(ctx context.Context, now time.Time, points, step int) (*TrafficStats, error) {
	end := now.Unix() / 60
	start := end - int64(points*step)
	out := &TrafficStats{StepMinutes: step, Points: make([]TrafficPoint, points), Routes: []TrafficRoute{}}
	for i := range out.Points {
		out.Points[i].Time = time.Unix((start+int64(i*step))*60, 0).UTC()
	}
	each := func(scan func(func(...any) error) error, query string, args ...any) error {
		rows, err := s.db.QueryContext(ctx, query, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			if err := scan(rows.Scan); err != nil {
				return err
			}
		}
		return rows.Err()
	}
	err := each(func(scan func(...any) error) error {
		var i int
		var p TrafficPoint
		if err := scan(&i, &p.Requests, &p.Limited, &p.ClientErrors, &p.ServerErrors, &p.Millis, &p.Bytes); err != nil {
			return err
		}
		p.Time = out.Points[i].Time
		p.Millis = tenth(p.Millis)
		out.Points[i] = p
		return nil
	}, `SELECT (minute - ?) DIV ?, SUM(IF(route = ?, 0, requests)), SUM(IF(route = ?, requests, 0)),
			SUM(client_errors), SUM(server_errors),
			COALESCE(SUM(IF(route LIKE '%/api/%', millis, 0)) / NULLIF(SUM(IF(route LIKE '%/api/%', requests, 0)), 0), 0), SUM(bytes)
		FROM traffic WHERE minute >= ? AND minute < ? GROUP BY 1`, start, step, RouteLimited, RouteLimited, start, end)
	if err != nil {
		return nil, err
	}
	err = each(func(scan func(...any) error) error {
		var i, n int
		if err := scan(&i, &n); err != nil {
			return err
		}
		out.Points[i].Users = n
		return nil
	}, `SELECT (minute - ?) DIV ?, COUNT(DISTINCT visitor) FROM visits WHERE minute >= ? AND minute < ? GROUP BY 1`, start, step, start, end)
	if err != nil {
		return nil, err
	}
	err = each(func(scan func(...any) error) error {
		var r TrafficRoute
		if err := scan(&r.Route, &r.Requests, &r.Errors, &r.Millis, &r.Slowest, &r.Bytes); err != nil {
			return err
		}
		r.Millis = tenth(r.Millis)
		out.Routes = append(out.Routes, r)
		return nil
	}, `SELECT route, SUM(requests), SUM(client_errors + server_errors), SUM(millis) / SUM(requests), MAX(slowest), SUM(bytes)
		FROM traffic WHERE minute >= ? AND minute < ? GROUP BY route ORDER BY 2 DESC`, start, end)
	if err != nil {
		return nil, err
	}
	err = s.db.QueryRowContext(ctx, `SELECT (SELECT COUNT(DISTINCT visitor) FROM visits WHERE minute >= ? AND minute < ?),
		(SELECT COUNT(DISTINCT visitor) FROM visits WHERE minute > ?), (SELECT COUNT(*) FROM plans)`,
		start, end, end-5).Scan(&out.Users, &out.ActiveNow, &out.Builds)
	return out, err
}

func tenth(f float64) float64 { return math.Round(f*10) / 10 }

// PlanInfo describes a build in the list of all builds.
type PlanInfo struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Browser   string    `json:"browser"` // tells sessions apart, cannot be used to get into one
	Kinds     int       `json:"kinds"`   // different blocks
	Bytes     int       `json:"bytes"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	OpenedAt  time.Time `json:"openedAt"`
}

// planOrders are the columns the list of all builds can be sorted by.
var planOrders = map[string]string{
	"name": "name", "browser": "owner", "kinds": "kinds", "bytes": "size", "created": "created_at", "updated": "updated_at", "opened": "opened_at",
}

// AllPlans lists everyone's builds whose name, UUID or browser matches.
func (s *Store) AllPlans(ctx context.Context, search, order string, descending bool, limit, offset int) (plans []PlanInfo, total int, err error) {
	column, ok := planOrders[order]
	if !ok {
		column = "updated_at"
	}
	if descending {
		column += " DESC"
	}
	like := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(search)
	where := ` FROM plans WHERE name LIKE ? OR id LIKE ? OR HEX(LEFT(owner, 4)) LIKE ?`
	args := []any{"%" + like + "%", like + "%", like + "%"}
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*)`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, LOWER(HEX(LEFT(owner, 4))), COALESCE(JSON_LENGTH(data, '$.blocks'), 0) AS kinds,
		bytes + blueprint_bytes AS size, created_at, updated_at, opened_at`+where+` ORDER BY `+column+`, id LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	plans = []PlanInfo{}
	for rows.Next() {
		var p PlanInfo
		if err := rows.Scan(&p.ID, &p.Name, &p.Browser, &p.Kinds, &p.Bytes, &p.CreatedAt, &p.UpdatedAt, &p.OpenedAt); err != nil {
			return nil, 0, err
		}
		plans = append(plans, p)
	}
	return plans, total, rows.Err()
}
