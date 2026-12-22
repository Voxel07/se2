package wiki

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"testing"

	"se2planner/internal/catalog"
	"se2planner/internal/store"
)

type wikiStub func(*http.Request) (*http.Response, error)

func (f wikiStub) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Visitors must not be able to make the planner flood the wiki.
func TestIconsAreAskedForOnce(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN is not set")
	}
	st, err := store.Open(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	for _, c := range []struct {
		kind string
		ok   bool
	}{{"image/png", true}, {"image/svg+xml", false}} {
		var asked atomic.Int32
		s := NewSyncer(st, slog.New(slog.NewTextHandler(io.Discard, nil)))
		s.client.Transport = wikiStub(func(*http.Request) (*http.Response, error) {
			asked.Add(1)
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {c.kind}}, Body: io.NopCloser(bytes.NewReader([]byte("x")))}, nil
		})
		slug := "Icon_" + store.NewID()
		page := siteURL + "/wiki/" + slug
		if _, err := st.SavePage(t.Context(), page, "1", 1, &catalog.Entry{Slug: slug, Kind: "block", Name: slug, SourceURL: page}, siteURL+"/images/"+slug); err != nil {
			t.Fatal(err)
		}
		// This visitor leaves at once. The download is still kept.
		gone, leave := context.WithCancel(t.Context())
		leave()
		s.Icon(gone, slug)
		var wg sync.WaitGroup
		for range 10 {
			wg.Go(func() {
				if ic, err := s.Icon(t.Context(), slug); (err == nil) != c.ok || c.ok && string(ic.Body) != "x" {
					t.Errorf("%s: got %q, %v", c.kind, ic.Body, err)
				}
			})
		}
		wg.Wait()
		if n := asked.Load(); n != 1 {
			t.Errorf("%s: the wiki was asked %d times", c.kind, n)
		}
	}
}
