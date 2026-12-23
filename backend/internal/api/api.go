// Package api serves the planner's HTTP API and the built frontend.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image/png"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"se2planner/internal/blueprint"
	"se2planner/internal/catalog"
	"se2planner/internal/store"
	"se2planner/internal/wiki"
)

const (
	cookieName   = "se2_session"
	sessionDays  = 365
	maxBody      = 256 << 10 // a build of every block there is takes about 60 KB
	maxEntry     = 16 << 10  // the wiki's largest takes less than 1 KB
	maxBlueprint = 64 << 20
	// Unpacking a blueprint keeps a processor core busy. More wait their turn.
	maxImports = 2
	// Blueprints that arrive or wait take up to 64 MB of disk each.
	maxUploads = 4
	// Real blueprints take a second. A file made for it could take much longer.
	importTime = 10 * time.Second
	// What a row takes in the database besides its data, roughly.
	rowSize = 500
)

type Server struct {
	Store     *store.Store
	Sync      *wiki.Syncer
	Log       *slog.Logger
	StaticDir string
	// ModelsDir may hold 3D models for the blueprint view, see models.go.
	ModelsDir    string
	SecureCookie bool
	Traffic      *Traffic
	Auth         *Auth // nil when no login is set up
	// SaveInterval is how long the frontend collects edits to a build before it sends them.
	SaveInterval time.Duration
	// Background is the context for work that outlives a request.
	Background context.Context

	imports chan struct{} // holds one value for each blueprint being read
	uploads chan struct{} // and one for each that arrives, waits or is read
	catalog catalogCache
}

// httpError is an error whose message is meant for the user.
type httpError struct {
	code int
	msg  string
}

func (e httpError) Error() string { return e.msg }

func bad(msg string) error { return httpError{http.StatusBadRequest, msg} }

// A handler returns what to send as JSON, or an http.Handler that answers itself.
type handler func(w http.ResponseWriter, r *http.Request) (any, error)

func (s *Server) Handler() http.Handler {
	s.imports, s.uploads = make(chan struct{}, maxImports), make(chan struct{}, maxUploads)
	s.Traffic.cookie = cookieFor(cookieName, s.SecureCookie)
	mux := http.NewServeMux()
	route := func(pattern string, h handler) { mux.Handle(pattern, s.wrap(h)) }

	route("GET /api/catalog", s.getCatalog)
	route("POST /api/catalog", s.admin(s.createEntry))
	route("PUT /api/catalog/{slug}", s.admin(s.saveEntry))
	route("DELETE /api/catalog/{slug}", s.admin(s.resetEntry))
	route("PUT /api/catalog/{slug}/first", s.admin(s.setFirstPart))
	route("DELETE /api/catalog/{slug}/first", s.admin(s.clearFirstPart))
	route("GET /api/requests", s.ownRequests)
	route("POST /api/requests", s.createRequest)
	route("GET /api/session", s.getSession)
	route("GET /api/sync", s.getSync)
	route("POST /api/sync", s.admin(s.startSync))
	route("GET /api/plans", s.listPlans)
	route("POST /api/plans", s.createPlan)
	route("GET /api/plans/{id}", s.getPlan)
	route("PUT /api/plans/{id}", s.updatePlan)
	route("DELETE /api/plans/{id}", s.deletePlan)
	route("POST /api/plans/{id}/copy", s.copyPlan)
	route("POST /api/blueprints", s.readBlueprint)
	route("GET /api/blueprints/blocks", func(http.ResponseWriter, *http.Request) (any, error) { return blueprint.Placeable(), nil })
	route("POST /api/blueprints/edit", s.editBlueprint)
	route("GET /api/models", s.listModels)
	mux.HandleFunc("GET /models/{file}", s.model)
	mux.HandleFunc("GET /models/{level}/{file}", s.model)
	route("GET /api/me", s.getMe)
	mux.HandleFunc("GET /api/auth/login", s.login)
	mux.HandleFunc("GET "+callbackPath, s.loginCallback)
	route("POST /api/auth/logout", s.logout)
	route("GET /api/admin/traffic", s.admin(s.getTraffic))
	route("GET /api/admin/plans", s.admin(s.allPlans))
	route("GET /api/admin/requests", s.admin(s.openRequests))
	route("POST /api/admin/requests/{id}/accept", s.admin(s.acceptRequest))
	route("POST /api/admin/requests/{id}/decline", s.admin(s.declineRequest))
	mux.HandleFunc("GET /api/icons/{slug}", s.icon)
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Store.Ping(r.Context()); err != nil {
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		io.WriteString(w, "ok")
	})
	mux.Handle("/api/", s.wrap(func(http.ResponseWriter, *http.Request) (any, error) {
		return nil, httpError{http.StatusNotFound, "no such endpoint"}
	}))
	if s.StaticDir != "" {
		mux.HandleFunc("/", s.static)
	}
	return s.Traffic.Wrap(s.securityHeaders(http.NewCrossOriginProtection().Handler(mux)))
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		// blob: is how three.js reads the pictures inside a 3D model.
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		if s.SecureCookie {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) wrap(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		out, err := h(w, r)
		code := http.StatusOK
		if err != nil {
			var he httpError
			switch {
			case errors.As(err, &he):
				code = he.code
			case errors.Is(err, store.ErrNotFound):
				code, err = http.StatusNotFound, errors.New("not found")
			case errors.Is(err, store.ErrLimit):
				code, err = http.StatusConflict, errors.New("this session has reached its storage limit; delete something first")
			case errors.Is(err, store.ErrFull):
				code = http.StatusInsufficientStorage
			case errors.Is(err, store.ErrTooMuch), errors.Is(err, store.ErrRequests):
				code = http.StatusTooManyRequests
			case r.Context().Err() != nil:
				return
			default:
				s.Log.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
				code, err = http.StatusInternalServerError, errors.New("something went wrong on the server")
			}
			out = map[string]string{"error": err.Error()}
		} else if h, ok := out.(http.Handler); ok {
			h.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(out)
	})
}

// isSession tells whether a cookie looks like one the server made: two IDs.
func isSession(value string) bool {
	if len(value) != 44 {
		return false
	}
	for _, c := range []byte(value) {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// owner returns the session of the request and starts one when there is none.
func (s *Server) owner(w http.ResponseWriter, r *http.Request) store.Owner {
	name := cookieFor(cookieName, s.SecureCookie)
	c, err := r.Cookie(name)
	value := ""
	if err == nil && isSession(c.Value) {
		value = c.Value
	} else {
		value = store.NewID() + store.NewID()
	}
	// Sent on every call, so the session lasts as long as it is used.
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: sessionDays * 24 * 3600,
		HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: s.SecureCookie,
	})
	return store.OwnerOf(value)
}

// budget counts what a request adds to the database against its address's share
// for the day. Sessions cost nothing to make, so limits per session are not enough.
func (s *Server) budget(r *http.Request) func(bytes int) error {
	return func(bytes int) error {
		if !s.Traffic.mayStore(s.Traffic.address(r), bytes, time.Now()) {
			return store.ErrTooMuch
		}
		return nil
	}
}

func decode(w http.ResponseWriter, r *http.Request, into any) error {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	if err := d.Decode(into); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return httpError{http.StatusRequestEntityTooLarge, "the request is too large"}
		}
		return bad("the request could not be read: " + err.Error())
	}
	return nil
}

// --- catalog ---

func (s *Server) getCatalog(w http.ResponseWriter, r *http.Request) (any, error) {
	s.owner(w, r)
	entries, version, err := s.Store.Catalog(r.Context())
	if err != nil {
		return nil, err
	}
	return s.catalog.document(entries, version)
}

func (s *Server) createEntry(w http.ResponseWriter, r *http.Request) (any, error) {
	return s.putEntry(w, r, "")
}

// newSlug names an added entry the way wiki pages are named. A build that
// already lists the block, from a blueprint for example, then finds it.
func (s *Server) newSlug(ctx context.Context, name string) (string, error) {
	slug := strings.NewReplacer(" ", "_", "/", "_").Replace(name)
	known, _, err := s.Store.Catalog(ctx)
	if err != nil {
		return "", err
	}
	if slices.ContainsFunc(known, func(e catalog.Entry) bool { return strings.EqualFold(e.Slug, slug) }) {
		slug = "custom-" + store.NewID()
	}
	return slug, nil
}

func (s *Server) saveEntry(w http.ResponseWriter, r *http.Request) (any, error) {
	slug := r.PathValue("slug")
	if len(slug) > 190 {
		return nil, bad("unknown entry")
	}
	return s.putEntry(w, r, slug)
}

func checkEntry(e *catalog.Entry) error {
	err := e.Validate()
	if f := e.Data.First; err == nil && f != nil {
		err = f.Validate()
	}
	if err != nil {
		return bad(err.Error())
	}
	if js, err := json.Marshal(e); err != nil || len(js) > maxEntry {
		return httpError{http.StatusRequestEntityTooLarge, "the entry is too large"}
	}
	return nil
}

func (s *Server) putEntry(w http.ResponseWriter, r *http.Request, slug string) (any, error) {
	var e catalog.Entry
	if err := decode(w, r, &e); err != nil {
		return nil, err
	}
	e.Slug = slug
	if err := checkEntry(&e); err != nil {
		return nil, err
	}
	if slug == "" {
		var err error
		if e.Slug, err = s.newSlug(r.Context(), e.Name); err != nil {
			return nil, err
		}
	}
	if err := s.Store.SaveOverride(r.Context(), &e); err != nil {
		return nil, err
	}
	return s.Store.Entry(r.Context(), e.Slug)
}

// resetEntry answers with the wiki's entry, or null if there is none.
func (s *Server) resetEntry(w http.ResponseWriter, r *http.Request) (any, error) {
	slug := r.PathValue("slug")
	if err := s.Store.DeleteOverride(r.Context(), slug); err != nil {
		return nil, err
	}
	return s.Store.Entry(r.Context(), slug)
}

func (s *Server) icon(w http.ResponseWriter, r *http.Request) {
	ic, err := s.Sync.Icon(r.Context(), r.PathValue("slug"))
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) && r.Context().Err() == nil {
			s.Log.Warn("icon failed", "slug", r.PathValue("slug"), "error", err)
		}
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ic.ContentType)
	w.Header().Set("Cache-Control", "public, max-age=604800")
	w.Write(ic.Body)
}

func (s *Server) setFirstPart(w http.ResponseWriter, r *http.Request) (any, error) {
	var f catalog.FirstPart
	if err := decode(w, r, &f); err != nil {
		return nil, err
	}
	if err := f.Validate(); err != nil {
		return nil, bad(err.Error())
	}
	slug := r.PathValue("slug")
	if len(slug) > 190 {
		return nil, bad("unknown entry")
	}
	return f, s.Store.SetFirstPart(r.Context(), slug, &f)
}

func (s *Server) clearFirstPart(w http.ResponseWriter, r *http.Request) (any, error) {
	return map[string]bool{"ok": true}, s.Store.SetFirstPart(r.Context(), r.PathValue("slug"), nil)
}

// getSession tells how long the session cookie lasts, which scripts cannot read.
func (s *Server) getSession(w http.ResponseWriter, r *http.Request) (any, error) {
	s.owner(w, r)
	buildDays := 0 // how long builds are safe that nobody opens, 0 for always
	if s.Store.MaxBytes > 0 {
		buildDays = int(s.Store.MaxUnopened / (24 * time.Hour))
	}
	return map[string]any{"days": sessionDays, "expiresAt": time.Now().UTC().AddDate(0, 0, sessionDays), "buildDays": buildDays}, nil
}

// --- wiki sync ---

func (s *Server) getSync(w http.ResponseWriter, r *http.Request) (any, error) {
	st := s.Sync.Status()
	if st.StartedAt.IsZero() {
		last, err := s.Store.LastRun(r.Context())
		if err != nil || last != nil {
			return last, err
		}
	}
	return st, nil
}

func (s *Server) startSync(w http.ResponseWriter, r *http.Request) (any, error) {
	var req struct {
		Full bool `json:"full"`
	}
	if err := decode(w, r, &req); err != nil {
		return nil, err
	}
	if err := s.Sync.Start(s.Background, req.Full); err != nil {
		return nil, httpError{http.StatusConflict, err.Error()}
	}
	return s.Sync.Status(), nil
}

// --- plans ---

type planBody struct {
	Name string          `json:"name"`
	Data json.RawMessage `json:"data"`
}

func readPlan(w http.ResponseWriter, r *http.Request) (planBody, error) {
	var b planBody
	if err := decode(w, r, &b); err != nil {
		return b, err
	}
	b.Name = strings.TrimSpace(b.Name)
	if b.Name == "" || len(b.Name) > 190 {
		return b, bad("the name must be 1 to 190 characters")
	}
	if !utf8.Valid(b.Data) {
		return b, bad("the plan is not valid text")
	}
	// The frontend owns the format; only the part the server reads is checked.
	var shape struct {
		Blocks []struct {
			Slug string `json:"slug"`
		} `json:"blocks"`
	}
	if json.Unmarshal(b.Data, &shape) != nil || shape.Blocks == nil {
		return b, bad("the plan has no block list")
	}
	return b, nil
}

func (s *Server) listPlans(w http.ResponseWriter, r *http.Request) (any, error) {
	return s.Store.Plans(r.Context(), s.owner(w, r))
}

func (s *Server) createPlan(w http.ResponseWriter, r *http.Request) (any, error) {
	b, err := readPlan(w, r)
	if err != nil {
		return nil, err
	}
	if err := s.budget(r)(len(b.Data) + rowSize); err != nil {
		return nil, err
	}
	return s.Store.CreatePlan(r.Context(), s.owner(w, r), b.Name, b.Data)
}

// getPlan opens a build for everyone who has its UUID.
func (s *Server) getPlan(w http.ResponseWriter, r *http.Request) (any, error) {
	p, mine, err := s.Store.OpenPlan(r.Context(), s.owner(w, r), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	return struct {
		*store.Plan
		Mine bool `json:"mine"`
	}{p, mine}, nil
}

func (s *Server) updatePlan(w http.ResponseWriter, r *http.Request) (any, error) {
	b, err := readPlan(w, r)
	if err != nil {
		return nil, err
	}
	return s.Store.UpdatePlan(r.Context(), s.owner(w, r), r.PathValue("id"), b.Name, b.Data, s.budget(r))
}

func (s *Server) deletePlan(w http.ResponseWriter, r *http.Request) (any, error) {
	return map[string]bool{"ok": true}, s.Store.DeletePlan(r.Context(), s.owner(w, r), r.PathValue("id"))
}

func (s *Server) copyPlan(w http.ResponseWriter, r *http.Request) (any, error) {
	return s.Store.CopyPlan(r.Context(), s.owner(w, r), r.PathValue("id"), s.budget(r))
}

// --- blueprints ---

// uploaded takes a form with files and waits until there is room to work on it. done
// has to be called afterwards.
func (s *Server) uploaded(w http.ResponseWriter, r *http.Request) (done func(), err error) {
	var undo []func()
	release := func() {
		for _, f := range slices.Backward(undo) {
			f()
		}
	}
	defer func() {
		if err != nil {
			release()
		}
	}()
	select {
	case s.uploads <- struct{}{}:
		undo = append(undo, func() { <-s.uploads })
	default:
		return nil, httpError{http.StatusServiceUnavailable, "too many blueprints are being read, try again in a moment"}
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBlueprint)
	// Larger files wait on disk.
	if err := r.ParseMultipartForm(4 << 20); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return nil, httpError{http.StatusRequestEntityTooLarge, "blueprints can be at most 64 MB"}
		}
		return nil, bad("no file was uploaded")
	}
	undo = append(undo, func() { r.MultipartForm.RemoveAll() })
	select {
	case s.imports <- struct{}{}:
		undo = append(undo, func() { <-s.imports })
	case <-r.Context().Done():
		return nil, r.Context().Err()
	}
	return release, nil
}

func (s *Server) readBlueprint(w http.ResponseWriter, r *http.Request) (any, error) {
	done, err := s.uploaded(w, r)
	if err != nil {
		return nil, err
	}
	defer done()
	f, head, err := r.FormFile("file")
	if err != nil {
		return nil, bad("no file was uploaded")
	}
	defer f.Close()
	ctx, cancel := context.WithTimeout(r.Context(), importTime)
	defer cancel()
	var res any
	if r.URL.Query().Has("blocks") { // every block with its place, for the 3D view
		res, err = blueprint.ParseView(ctx, head.Filename, f, head.Size)
	} else {
		res, err = blueprint.Parse(ctx, head.Filename, f, head.Size)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return nil, httpError{http.StatusUnprocessableEntity, "reading the blueprint took too long"}
	}
	if err != nil {
		return nil, httpError{http.StatusUnprocessableEntity, err.Error()}
	}
	return res, nil
}

// editBlueprint makes a blueprint out of what was changed in the 3D view. The form has
// "changes" as JSON, "file" with the blueprint that was opened unless the ship is new,
// "info" with its .container-info and "icon" with a picture. Nothing is kept.
func (s *Server) editBlueprint(w http.ResponseWriter, r *http.Request) (any, error) {
	done, err := s.uploaded(w, r)
	if err != nil {
		return nil, err
	}
	defer done()
	part := func(name string, most int64) ([]byte, error) {
		f, head, err := r.FormFile(name)
		if err != nil {
			return nil, nil
		}
		defer f.Close()
		if head.Size > most {
			return nil, bad("the " + name + " is too large")
		}
		return io.ReadAll(f)
	}
	var e struct {
		blueprint.Changes
		PCU int `json:"pcu"`
	}
	text, err := part("changes", maxBlueprint)
	if err != nil {
		return nil, err
	}
	if json.Unmarshal(text, &e) != nil {
		return nil, bad("the changes could not be read")
	}
	e.Name = strings.TrimSpace(e.Name)
	if e.Name == "" || utf8.RuneCountInString(e.Name) > 100 || e.PCU < 0 {
		return nil, bad("the ship needs a name of at most 100 letters")
	}
	info, err := part("info", 64<<10)
	if err != nil {
		return nil, err
	}
	icon, err := part("icon", 512<<10)
	if err != nil {
		return nil, err
	}
	if icon != nil {
		// The game shows pictures of this size.
		if c, err := png.DecodeConfig(bytes.NewReader(icon)); err != nil || c.Width != 200 || c.Height != 200 {
			return nil, bad("the icon has to be a PNG picture of 200 x 200 pixels")
		}
	}
	var out *blueprint.Files
	if f, head, ferr := r.FormFile("file"); ferr == nil {
		defer f.Close()
		out, err = blueprint.Save(f, head.Size, &e.Changes)
	} else {
		out, err = blueprint.Save(nil, 0, &e.Changes)
	}
	if err != nil {
		return nil, httpError{http.StatusUnprocessableEntity, err.Error()}
	}
	var z bytes.Buffer
	if err := out.Pack(&z, e.Name, e.PCU, icon, info, time.Now()); err != nil {
		return nil, err
	}
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(z.Bytes())
	}), nil
}

// static serves the built frontend. Unknown paths get index.html, because the
// frontend does its own routing.
func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := filepath.Join(s.StaticDir, filepath.FromSlash(path.Clean("/"+r.URL.Path)))
	if st, err := os.Stat(name); err != nil || st.IsDir() {
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, filepath.Join(s.StaticDir, "index.html"))
		return
	}
	if strings.HasPrefix(r.URL.Path, "/assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	http.ServeFile(w, r, name)
}

// Timeouts for the HTTP server. Uploads of large blueprints need some room.
const (
	ReadTimeout  = 60 * time.Second
	WriteTimeout = 90 * time.Second
)
