package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"
)

func TestRateLimitIsPerAddress(t *testing.T) {
	tr := NewTraffic(nil, slog.New(slog.NewTextHandler(io.Discard, nil)), 3, true)
	h := tr.Wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	get := func(path, forwarded string) int {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("X-Forwarded-For", forwarded)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	for i, want := range []int{200, 200, 200, 429} {
		// The first address is made up by the client and changes nothing.
		if got := get("/api/plans", []string{"9.9.9.1", "9.9.9.2", "9.9.9.3", "9.9.9.4"}[i]+", 1.1.1.1"); got != want {
			t.Fatalf("request %d: got %d, want %d", i, got, want)
		}
	}
	if got := get("/api/plans", "2.2.2.2"); got != 200 {
		t.Fatalf("another address got %d", got)
	}
	if got := get("/api/icons/x", "1.1.1.1"); got != 200 {
		t.Fatalf("an icon got %d", got)
	}
	a := netip.MustParseAddr("1.1.1.1")
	if !tr.allow(a, time.Now().Add(21*time.Second), 1) {
		t.Fatal("the share does not refill")
	}
	off := NewTraffic(nil, nil, 0, false)
	for range 1000 {
		if !off.allow(a, time.Now(), 1) {
			t.Fatal("0 must switch the limit off")
		}
	}
}

func TestAddress(t *testing.T) {
	for _, c := range []struct {
		remote, forwarded string
		trust             bool
		want              string
	}{
		{"10.0.0.1:5", "1.1.1.1", false, "10.0.0.1"},
		{"10.0.0.1:5", "1.1.1.1", true, "1.1.1.1"},
		{"10.0.0.1:5", "", true, "10.0.0.1"},
		{"[::ffff:10.0.0.1]:5", "", true, "10.0.0.1"},
		{"[2001:db8:1:2:3::1]:5", "", true, "2001:db8:1:2::"},
	} {
		r := &http.Request{RemoteAddr: c.remote, Header: http.Header{}}
		if c.forwarded != "" {
			r.Header.Set("X-Forwarded-For", c.forwarded)
		}
		if got := (&Traffic{trustProxy: c.trust}).address(r); got.String() != c.want {
			t.Errorf("%+v: got %s", c, got)
		}
	}
}
