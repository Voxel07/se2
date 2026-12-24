package api

import (
	"net/http"
	"strconv"
	"time"

	"se2planner/internal/store"
)

// ranges are the times the admin page can show, as points and minutes per point.
var ranges = map[string][2]int{"1h": {60, 1}, "12h": {72, 10}, "24h": {72, 20}, "1w": {84, 120}, "30d": {90, 480}}

// getMe tells the frontend who is signed in and how the server is set up.
func (s *Server) getMe(w http.ResponseWriter, r *http.Request) (any, error) {
	me := map[string]any{"login": s.Auth != nil, "admin": s.Auth.admin(r), "saveSeconds": int(s.SaveInterval.Seconds())}
	if me["admin"] != "" {
		n, err := s.Store.CountOpenRequests(r.Context())
		if err != nil {
			return nil, err
		}
		me["requests"] = n
	}
	return me, nil
}

func (s *Server) getTraffic(w http.ResponseWriter, r *http.Request) (any, error) {
	span, ok := ranges[r.FormValue("range")]
	if !ok {
		return nil, bad("unknown time range")
	}
	if err := s.Traffic.Flush(r.Context()); err != nil {
		return nil, err
	}
	stats, err := s.Store.Traffic(r.Context(), time.Now(), span[0], span[1])
	if err != nil {
		return nil, err
	}
	used, err := s.Store.Storage(r.Context())
	if err != nil {
		return nil, err
	}
	return struct {
		*store.TrafficStats
		StartedAt    time.Time `json:"startedAt"`
		RateLimit    int       `json:"rateLimit"`
		StorageUsed  int64     `json:"storageUsed"`
		StorageLimit int64     `json:"storageLimit"`
	}{stats, s.Traffic.started, s.Traffic.perMinute, used, s.Store.MaxBytes}, nil
}

// deleteAnyPlans deletes builds, whoever made them.
func (s *Server) deleteAnyPlans(w http.ResponseWriter, r *http.Request) (any, error) {
	ids, err := readIDs(w, r)
	if err != nil {
		return nil, err
	}
	n, err := s.Store.DeletePlans(r.Context(), nil, ids)
	s.Log.Info("administrator deleted builds", "name", s.Auth.admin(r), "builds", n)
	return map[string]int{"deleted": n}, err
}

func (s *Server) allPlans(w http.ResponseWriter, r *http.Request) (any, error) {
	const pageSize = 50
	page, _ := strconv.Atoi(r.FormValue("page"))
	page = min(max(page, 0), 1_000_000)
	plans, total, err := s.Store.AllPlans(r.Context(), r.FormValue("search"), r.FormValue("sort"), r.FormValue("desc") == "true", pageSize, page*pageSize)
	if err != nil {
		return nil, err
	}
	return map[string]any{"plans": plans, "total": total, "pageSize": pageSize}, nil
}
