package wiki

import (
	"compress/gzip"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"se2planner/internal/store"
)

const (
	// ParserVersion is raised when Parse changes, so that the next sync reads
	// every page again.
	ParserVersion = 2

	siteURL    = "https://spaceengineers2.wiki.gg"
	sitemapURL = siteURL + "/sitemaps/sitemap-index-spaceengineers2_en.xml"
	userAgent  = "SE2Planner/1.0 (self-hosted build planner)"

	// The wiki asks automated clients to go easy. About three pages a second
	// reads the whole site in roughly three minutes; later runs fetch only what
	// changed.
	requestGap  = 350 * time.Millisecond
	workers     = 3
	cooldown    = 30 * time.Second
	maxPageSize = 8 << 20
	// Visitors cause icon downloads. One that failed is not tried again for a while.
	iconRetry = 10 * time.Minute
)

var (
	ErrRunning  = errors.New("an update is already running")
	ErrCooldown = errors.New("the data was updated a moment ago; try again in half a minute")
)

// Status describes the running update, or the last finished one.
type Status struct {
	Running    bool       `json:"running"`
	Phase      string     `json:"phase"`
	Total      int        `json:"total"`
	Done       int        `json:"done"`
	Added      int        `json:"added"`
	Updated    int        `json:"updated"`
	Removed    int        `json:"removed"`
	Failed     int        `json:"failed"`
	Pages      int        `json:"pages"`
	Error      string     `json:"error,omitempty"`
	StartedAt  time.Time  `json:"startedAt"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
}

type Syncer struct {
	store  *store.Store
	client *http.Client
	log    *slog.Logger
	gate   *time.Ticker
	// Icons are downloaded one at a time. The value is when an address failed last.
	icons chan map[string]time.Time

	mu     sync.Mutex
	status Status
	wg     sync.WaitGroup
}

func NewSyncer(st *store.Store, log *slog.Logger) *Syncer {
	icons := make(chan map[string]time.Time, 1)
	icons <- map[string]time.Time{}
	return &Syncer{
		store: st, log: log, gate: time.NewTicker(requestGap), icons: icons,
		client: &http.Client{
			Timeout: 30 * time.Second,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) > 5 || req.URL.Scheme+"://"+req.URL.Host != siteURL {
					return errors.New("unexpected redirect")
				}
				return nil
			},
		},
	}
}

func (s *Syncer) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status
}

// Start begins an update in the background. With full set, pages are read again
// even when the sitemap says they did not change.
func (s *Syncer) Start(ctx context.Context, full bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status.Running {
		return ErrRunning
	}
	if f := s.status.FinishedAt; f != nil && s.status.Error == "" && time.Since(*f) < cooldown {
		return ErrCooldown
	}
	s.status = Status{Running: true, Phase: "Reading the page list", StartedAt: time.Now().UTC()}
	s.wg.Go(func() { s.run(ctx, full) })
	return nil
}

func (s *Syncer) Wait() { s.wg.Wait() }

func (s *Syncer) update(fn func(*Status)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	fn(&s.status)
}

func (s *Syncer) run(ctx context.Context, full bool) {
	id, err := s.store.StartRun(ctx)
	if err == nil {
		err = s.sync(ctx, full)
	}
	now := time.Now().UTC()
	s.update(func(st *Status) {
		st.Running, st.Phase, st.FinishedAt = false, "", &now
		if err != nil {
			st.Error = err.Error()
		}
	})
	st := s.Status()
	s.log.Info("wiki update finished", "pages", st.Total, "added", st.Added, "updated", st.Updated, "removed", st.Removed, "failed", st.Failed, "error", st.Error)
	if id != 0 {
		// Record the result even when the server is shutting down.
		save, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if err := s.store.FinishRun(save, id, st.Error == "", st); err != nil {
			s.log.Error("could not record the wiki update", "error", err)
		}
	}
}

type page struct{ url, lastmod string }

func (s *Syncer) sync(ctx context.Context, full bool) error {
	pages, err := s.pageList(ctx)
	if err != nil {
		return fmt.Errorf("could not read the wiki's page list: %w", err)
	}
	known, err := s.store.PageStates(ctx)
	if err != nil {
		return err
	}
	var todo []page
	listed := map[string]bool{}
	for _, p := range pages {
		listed[p.url] = true
		old, ok := known[p.url]
		if full || !ok || old.Lastmod != p.lastmod || old.Parser != ParserVersion {
			todo = append(todo, p)
		}
	}
	var gone []string
	for u := range known {
		if !listed[u] {
			gone = append(gone, u)
		}
	}
	s.update(func(st *Status) { st.Phase, st.Total, st.Pages = "Reading pages", len(todo), len(pages) })

	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	jobs := make(chan page)
	var wg sync.WaitGroup
	failedInARow := 0
	for range workers {
		wg.Go(func() {
			for p := range jobs {
				change, err := s.fetchPage(ctx, p)
				if err != nil && ctx.Err() == nil {
					s.log.Warn("wiki page failed", "url", p.url, "error", err)
				}
				s.update(func(st *Status) {
					st.Done++
					switch {
					case err != nil:
						st.Failed++
						if failedInARow++; failedInARow >= 15 {
							cancel(fmt.Errorf("the wiki stopped answering: %w", err))
						}
						return
					case change == store.Added:
						st.Added++
					case change == store.Updated:
						st.Updated++
					}
					failedInARow = 0
				})
			}
		})
	}
feed:
	for _, p := range todo {
		select {
		case jobs <- p:
		case <-ctx.Done():
			break feed
		}
	}
	close(jobs)
	wg.Wait()
	if err := context.Cause(ctx); err != nil {
		return err
	}
	if len(gone) > 0 {
		n, err := s.store.RemovePages(ctx, gone)
		if err != nil {
			return err
		}
		s.update(func(st *Status) { st.Removed = n })
	}
	return nil
}

func (s *Syncer) fetchPage(ctx context.Context, p page) (store.Change, error) {
	body, _, err := s.get(ctx, p.url)
	if err != nil {
		return store.Unchanged, err
	}
	parsed, err := Parse(p.url, body)
	if err != nil {
		return store.Unchanged, err
	}
	return s.store.SavePage(ctx, p.url, p.lastmod, ParserVersion, parsed.Entry, parsed.IconURL)
}

// pageList reads the sitemap and returns the article pages.
func (s *Syncer) pageList(ctx context.Context) ([]page, error) {
	type loc struct {
		Loc     string `xml:"loc"`
		Lastmod string `xml:"lastmod"`
	}
	read := func(u string, into any) error {
		body, _, err := s.get(ctx, u)
		if err != nil {
			return err
		}
		return xml.Unmarshal(body, into)
	}
	var index struct {
		Maps []loc `xml:"sitemap"`
	}
	if err := read(sitemapURL, &index); err != nil {
		return nil, err
	}
	var pages []page
	for _, m := range index.Maps {
		if !strings.HasPrefix(m.Loc, siteURL+"/sitemaps/") || !strings.Contains(m.Loc, "-NS_0-") {
			continue // only the article namespace holds blocks and items
		}
		var set struct {
			URLs []loc `xml:"url"`
		}
		if err := read(m.Loc, &set); err != nil {
			return nil, err
		}
		for _, u := range set.URLs {
			if strings.HasPrefix(u.Loc, siteURL+"/wiki/") {
				pages = append(pages, page{u.Loc, u.Lastmod})
			}
		}
	}
	// A nearly empty list means something is wrong; acting on it would delete data.
	if len(pages) < 50 {
		return nil, fmt.Errorf("only %d pages listed", len(pages))
	}
	return pages, nil
}

// get downloads a URL from the wiki, at the shared pace, retrying when asked to
// slow down.
func (s *Syncer) get(ctx context.Context, u string) ([]byte, string, error) {
	var lastErr error
	for attempt := range 3 {
		if attempt > 0 {
			s.log.Debug("retrying", "url", u, "error", lastErr)
		}
		select {
		case <-s.gate.C:
		case <-ctx.Done():
			return nil, "", ctx.Err()
		}
		body, ct, wait, err := s.try(ctx, u)
		if err == nil {
			return body, ct, nil
		}
		lastErr = err
		if wait == 0 {
			break
		}
		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return nil, "", ctx.Err()
		}
	}
	return nil, "", lastErr
}

func (s *Syncer) try(ctx context.Context, u string) (body []byte, contentType string, wait time.Duration, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, "", 0, err
	}
	req.Header.Set("User-Agent", userAgent)
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, "", 2 * time.Second, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			wait = 5 * time.Second
			if n, err := strconv.Atoi(resp.Header.Get("Retry-After")); err == nil && n > 0 {
				wait = min(time.Duration(n)*time.Second, time.Minute)
			}
		}
		return nil, "", wait, fmt.Errorf("the wiki answered %s", resp.Status)
	}
	var r io.Reader = resp.Body
	if strings.HasSuffix(u, ".gz") {
		if r, err = gzip.NewReader(resp.Body); err != nil {
			return nil, "", 0, err
		}
	}
	body, err = io.ReadAll(io.LimitReader(r, maxPageSize))
	return body, resp.Header.Get("Content-Type"), 2 * time.Second, err
}

// Icon returns the icon of an entry, downloading it the first time it is needed.
func (s *Syncer) Icon(ctx context.Context, slug string) (store.Icon, error) {
	ic, err := s.store.Icon(ctx, slug)
	if err != nil || len(ic.Body) > 0 {
		return ic, err
	}
	var failed map[string]time.Time
	select {
	case failed = <-s.icons:
		defer func() { s.icons <- failed }()
	case <-ctx.Done():
		return ic, ctx.Err()
	}
	if time.Since(failed[ic.URL]) < iconRetry {
		return ic, store.ErrNotFound
	}
	// Someone else may have asked for it meanwhile.
	if ic, err = s.store.Icon(ctx, slug); err != nil || len(ic.Body) > 0 {
		return ic, err
	}
	// It is kept for everyone, so finish even if this visitor leaves.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	defer cancel()
	ic, err = s.download(ctx, slug, ic)
	if err != nil {
		failed[ic.URL] = time.Now()
	}
	return ic, err
}

func (s *Syncer) download(ctx context.Context, slug string, ic store.Icon) (store.Icon, error) {
	if u, err := url.Parse(ic.URL); err != nil || u.Scheme+"://"+u.Host != siteURL {
		return ic, store.ErrNotFound
	}
	body, ct, err := s.get(ctx, ic.URL)
	if err != nil {
		return ic, err
	}
	switch ct, _, _ = strings.Cut(ct, ";"); ct {
	case "image/png", "image/webp", "image/jpeg", "image/gif":
	default:
		return ic, store.ErrNotFound
	}
	ic.Body, ic.ContentType = body, ct
	return ic, s.store.SaveIcon(ctx, slug, ic)
}
