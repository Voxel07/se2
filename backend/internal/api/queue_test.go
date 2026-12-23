package api

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"testing/synctest"
	"time"

	"se2planner/internal/unpack"
)

func TestQueueTakesAddressesInTurn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := &queue{places: 1, each: 1, line: 10, lineEach: 5, patience: time.Minute}
		greedy, other, third := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2"), netip.MustParseAddr("192.0.2.3")
		leave, err := q.enter(t.Context(), greedy)
		if err != nil {
			t.Fatal(err)
		}
		var order []netip.Addr
		come := func(a netip.Addr) {
			go func() {
				leave, err := q.enter(t.Context(), a)
				if err != nil {
					t.Error(err)
					return
				}
				order = append(order, a)
				time.Sleep(time.Second)
				leave()
			}()
			synctest.Wait()
		}
		for range 3 {
			come(greedy)
		}
		come(other)
		come(third)
		come(other)
		leave()
		time.Sleep(10 * time.Second)
		want := []netip.Addr{other, third, greedy, other, greedy, greedy}
		if len(order) != len(want) {
			t.Fatal(order)
		}
		for i := range want {
			if order[i] != want[i] {
				t.Fatalf("got %v, want %v", order, want)
			}
		}
		if q.working != 0 || len(q.inside) != 0 || len(q.last) != 0 {
			t.Fatalf("%d working, inside %v, last %v", q.working, q.inside, q.last)
		}
	})
}

func TestQueueHasLimits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := &queue{places: 3, each: 2, line: 3, lineEach: 2, patience: 5 * time.Second}
		a, b, c := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2"), netip.MustParseAddr("192.0.2.3")
		enter := func(from netip.Addr) func() {
			t.Helper()
			leave, err := q.enter(t.Context(), from)
			if err != nil {
				t.Fatal(err)
			}
			return leave
		}
		leave := enter(a)
		enter(a)
		start := time.Now()
		// There is still a place, but not for a third one of the same address.
		if _, err := q.enter(t.Context(), a); err != errBusy || time.Since(start) != 5*time.Second {
			t.Fatal(err, time.Since(start))
		}
		enter(b)

		gone, cancel := context.WithCancel(t.Context())
		errs := make(chan error, 3)
		for _, from := range []netip.Addr{a, a, c} {
			go func() {
				_, err := q.enter(gone, from)
				errs <- err
			}()
			synctest.Wait()
		}
		for _, from := range []netip.Addr{a, b} { // its own share of the line, and all of it
			start = time.Now()
			if _, err := q.enter(t.Context(), from); err != errBusy || time.Since(start) != 0 {
				t.Fatal(from, err, time.Since(start))
			}
		}
		cancel()
		for range 3 {
			if err := <-errs; err != context.Canceled {
				t.Fatal(err)
			}
		}
		leave()
		if q.working != 2 || len(q.waiting) != 0 {
			t.Fatalf("%d working, %d waiting", q.working, len(q.waiting))
		}
	})
}

// Uploads that hardly send anything must not keep their places.
func TestSlowUploadsLoseTheirPlace(t *testing.T) {
	s := &Server{Log: slog.New(slog.DiscardHandler), Traffic: &Traffic{}}
	s.newQueues()
	ended := make(chan error, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, err := s.receive(w, r, map[string]int64{unpack.File: maxBlueprint})
		if err == nil {
			u.close()
		}
		ended <- err
	}))
	defer srv.Close()
	body, send := io.Pipe()
	defer send.Close()
	go func() {
		io.WriteString(send, "--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a\"\r\n\r\n")
		for {
			if _, err := io.WriteString(send, "x"); err != nil {
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
	}()
	go func() {
		if res, err := http.Post(srv.URL, "multipart/form-data; boundary=b", body); err == nil {
			res.Body.Close()
		}
	}()
	select {
	case err := <-ended:
		if err == nil {
			t.Fatal("it was accepted")
		}
	case <-time.After(3 * grace):
		t.Fatal("it still has its place")
	}
	if s.arriving.working != 0 {
		t.Fatal("the place is not free again")
	}
}
