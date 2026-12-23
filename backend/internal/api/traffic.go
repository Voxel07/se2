package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"path"
	"strings"
	"sync"
	"time"

	"se2planner/internal/store"
)

const (
	// Made-up cookies or addresses must not fill the memory or the database.
	maxVisitsPerMinute = 2_000
	maxVisitsWaiting   = 100_000
	maxAddresses       = 100_000

	keepTraffic = 31 * 24 * time.Hour

	// What one address may add to the database in a day. Builds take a few KB.
	maxStoredPerDay = 20 << 20
	maxAsksPerDay   = 30
	// Most blueprints per address and minute, as a part of its requests. Saving a ship in the
	// editor takes one and a third, so this is 7 saves.
	uploadsPerMinute = 10
)

// Traffic counts requests and sessions, and limits requests per address.
// Counts are collected in memory and written to the database once a minute.
type Traffic struct {
	store      *store.Store
	log        *slog.Logger
	perMinute  int  // API requests per address, 0 for no limit
	trustProxy bool // take the address from X-Forwarded-For
	started    time.Time
	cookie     string // name of the session cookie

	mu     sync.Mutex
	counts map[store.TrafficKey]*store.TrafficCount
	visits map[store.Visit]struct{}
	minute int64 // the minute that seen belongs to
	seen   int   // visitors in that minute

	limit   sync.Mutex
	buckets map[netip.Addr]*bucket
	swept   time.Time
	stored  daily // bytes added to the database
	asked   daily // changes of the catalog asked for
}

// daily counts something for each address and starts again after a day.
type daily struct {
	used  map[netip.Addr]int
	since time.Time
}

type bucket struct {
	tokens float64
	last   time.Time
}

func NewTraffic(st *store.Store, log *slog.Logger, perMinute int, trustProxy bool) *Traffic {
	t := &Traffic{store: st, log: log, perMinute: perMinute, trustProxy: trustProxy, started: time.Now(), buckets: map[netip.Addr]*bucket{}}
	t.take()
	return t
}

// Run writes the counts once a minute and deletes old ones, until ctx ends.
func (t *Traffic) Run(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	var cleaned time.Time
	for {
		if time.Since(cleaned) > time.Hour {
			if err := t.store.ForgetTraffic(ctx, time.Now().Add(-keepTraffic)); err != nil && ctx.Err() == nil {
				t.log.Warn("old traffic not deleted", "error", err)
			}
			if err := t.store.ForgetRequests(ctx); err != nil && ctx.Err() == nil {
				t.log.Warn("old change requests not deleted", "error", err)
			}
			if used, err := t.store.Storage(ctx); err == nil && t.store.MaxBytes > 0 && used > t.store.MaxBytes/10*9 {
				t.log.Warn("the storage is almost full", "used MB", used/1_000_000, "limit MB", t.store.MaxBytes/1_000_000)
			}
			cleaned = time.Now()
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if err := t.Flush(ctx); err != nil && ctx.Err() == nil {
				t.log.Warn("traffic not saved, trying again in a minute", "error", err)
			}
		}
	}
}

// take returns what was counted and starts again. The caller holds mu.
func (t *Traffic) take() (map[store.TrafficKey]*store.TrafficCount, map[store.Visit]struct{}) {
	counts, visits := t.counts, t.visits
	t.counts, t.visits = map[store.TrafficKey]*store.TrafficCount{}, map[store.Visit]struct{}{}
	return counts, visits
}

// Flush writes the counts to the database. If that fails they are kept for the next time.
func (t *Traffic) Flush(ctx context.Context) error {
	t.mu.Lock()
	counts, visits := t.take()
	t.mu.Unlock()
	if len(counts) == 0 && len(visits) == 0 {
		return nil
	}
	err := t.store.SaveTraffic(ctx, counts, visits)
	if errors.Is(err, store.ErrFull) {
		t.log.Warn("traffic is not recorded, because its share of the storage is used up")
		return nil
	}
	if err != nil {
		t.mu.Lock()
		defer t.mu.Unlock()
		for k, c := range counts {
			t.add(k, *c)
		}
		for v := range visits {
			if len(t.visits) < maxVisitsWaiting {
				t.visits[v] = struct{}{}
			}
		}
	}
	return err
}

// add needs mu.
func (t *Traffic) add(k store.TrafficKey, n store.TrafficCount) {
	c := t.counts[k]
	if c == nil {
		c = &store.TrafficCount{}
		t.counts[k] = c
	}
	c.Requests += n.Requests
	c.ClientErrors += n.ClientErrors
	c.ServerErrors += n.ServerErrors
	c.Millis += n.Millis
	c.Slowest = max(c.Slowest, n.Slowest)
	c.Bytes += n.Bytes
}

// countingWriter notes the status and size of an answer.
type countingWriter struct {
	http.ResponseWriter
	code  int
	bytes int64
}

func (w *countingWriter) WriteHeader(code int) {
	if w.code == 0 {
		w.code = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *countingWriter) Write(b []byte) (int, error) {
	n, err := w.ResponseWriter.Write(b)
	w.bytes += int64(n)
	return n, err
}

func (w *countingWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (t *Traffic) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start, cw := time.Now(), &countingWriter{ResponseWriter: w}
		limited := isLimited(r.URL.Path) && !t.allow(t.address(r), start, t.cost(r))
		if limited {
			cw.Header().Set("Content-Type", "application/json")
			cw.Header().Set("Cache-Control", "no-store")
			cw.Header().Set("Retry-After", "5")
			cw.WriteHeader(http.StatusTooManyRequests)
			json.NewEncoder(cw).Encode(map[string]string{"error": "too many requests, try again in a few seconds"})
		} else {
			next.ServeHTTP(cw, r)
		}
		// Watching the numbers should not change them.
		if strings.HasPrefix(r.URL.Path, "/api/admin/") || r.URL.Path == "/api/health" {
			return
		}
		t.count(r, cw, limited, time.Since(start))
	})
}

// isLimited leaves out files and icons: one page can load hundreds of icons.
func isLimited(p string) bool {
	return strings.HasPrefix(p, "/api/") && !strings.HasPrefix(p, "/api/icons/")
}

// cost is how many requests one counts as. Blueprints are far more work than anything else.
func (t *Traffic) cost(r *http.Request) float64 {
	upload := max(1, float64(t.perMinute)/uploadsPerMinute)
	switch p := r.URL.Path; {
	case p == "/api/blueprints" || p == "/api/blueprints/edit":
		return upload
	case strings.HasPrefix(p, "/api/plans/") && strings.HasSuffix(p, "/blueprint"):
		// Comes with one of the others: a ship is written and then saved, or loaded and then read.
		return max(1, upload/3)
	}
	return 1
}

// routeName groups requests, without the IDs in them.
func routeName(r *http.Request) string {
	switch r.Pattern {
	case "":
		return "Refused"
	case "/":
		if path.Ext(r.URL.Path) != "" {
			return "Files"
		}
		return "Pages"
	case "/api/":
		return "Unknown /api/ address"
	}
	return r.Pattern
}

func (t *Traffic) count(r *http.Request, w *countingWriter, limited bool, took time.Duration) {
	minute, ms := time.Now().Unix()/60, took.Milliseconds()
	n := store.TrafficCount{Requests: 1, Millis: ms, Slowest: ms, Bytes: w.bytes}
	k := store.TrafficKey{Minute: minute, Route: routeName(r)}
	switch {
	case limited:
		k.Route = store.RouteLimited
	case w.code >= 500:
		n.ServerErrors = 1
	case w.code >= 400:
		n.ClientErrors = 1
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.add(k, n)
	// Only requests under the rate limit, or made-up cookies could fill the table.
	if limited || !isLimited(r.URL.Path) {
		return
	}
	// A first visit has no cookie yet. The page's next request does.
	if c, err := r.Cookie(t.cookie); err == nil && isSession(c.Value) {
		if t.minute != minute {
			t.minute, t.seen = minute, 0
		}
		v := store.Visit{Minute: minute, Visitor: store.OwnerOf(c.Value)}
		if _, known := t.visits[v]; !known && t.seen < maxVisitsPerMinute && len(t.visits) < maxVisitsWaiting {
			t.visits[v] = struct{}{}
			t.seen++
		}
	}
}

func (t *Traffic) address(r *http.Request) netip.Addr {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if t.trustProxy {
		// The last address is the one our own proxy added. Clients can forge the others.
		if f := r.Header.Values("X-Forwarded-For"); len(f) > 0 {
			last := f[len(f)-1]
			host = strings.TrimSpace(last[strings.LastIndex(last, ",")+1:])
		}
	}
	a, _ := netip.ParseAddr(host)
	a = a.Unmap()
	if a.Is6() { // one connection usually has a whole /64
		p, _ := a.WithZone("").Prefix(64)
		a = p.Addr()
	}
	return a
}

// mayStore counts bytes against what the address may add in a day.
func (t *Traffic) mayStore(a netip.Addr, bytes int, now time.Time) bool {
	return t.may(&t.stored, a, bytes, maxStoredPerDay, now)
}

// mayAsk counts requests to change the catalog, which administrators have to read.
func (t *Traffic) mayAsk(a netip.Addr, now time.Time) bool {
	return t.may(&t.asked, a, 1, maxAsksPerDay, now)
}

func (t *Traffic) may(d *daily, a netip.Addr, n, most int, now time.Time) bool {
	if t.perMinute <= 0 {
		return true
	}
	t.limit.Lock()
	defer t.limit.Unlock()
	if d.used == nil || now.Sub(d.since) > 24*time.Hour {
		d.used, d.since = map[netip.Addr]int{}, now
	}
	if d.used[a]+n > most {
		return false
	}
	if _, known := d.used[a]; known || len(d.used) < maxAddresses {
		d.used[a] += n
	}
	return true
}

// allow takes a request from the address's share, which refills steadily.
func (t *Traffic) allow(a netip.Addr, now time.Time, cost float64) bool {
	if t.perMinute <= 0 {
		return true
	}
	t.limit.Lock()
	defer t.limit.Unlock()
	if now.Sub(t.swept) > time.Minute { // after a minute every share is full again
		for k, b := range t.buckets {
			if now.Sub(b.last) > time.Minute {
				delete(t.buckets, k)
			}
		}
		t.swept = now
	}
	full := float64(t.perMinute)
	b := t.buckets[a]
	if b == nil {
		if len(t.buckets) >= maxAddresses {
			return true
		}
		b = &bucket{tokens: full, last: now}
		t.buckets[a] = b
	}
	b.tokens = min(full, b.tokens+now.Sub(b.last).Minutes()*full)
	b.last = now
	if b.tokens < cost {
		return false
	}
	b.tokens -= cost
	return true
}
