// Package store is the MariaDB access layer.
package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/go-sql-driver/mysql"

	"se2planner/internal/catalog"
)

//go:embed schema.sql
var schema string

var (
	ErrNotFound = errors.New("not found")
	ErrLimit    = errors.New("limit reached")
	// ErrChanged means that somebody else has saved the build since the caller last saw it.
	ErrChanged = errors.New("somebody else changed this build in the meantime")
	ErrSignIn  = errors.New("sign in again to change this build")
	// ErrTooMuch is what a budget function returns.
	ErrTooMuch  = errors.New("too much was saved from this address today, try again tomorrow")
	ErrRequests = errors.New("too many requests are waiting for an answer, try again later")
	ErrFull     = errors.New("the planner's storage is full, so nothing more can be saved")
)

const (
	maxPlans     = 500
	maxOverrides = 5000
	rowSize      = 200 // what a row takes besides its data, roughly
)

// Owner identifies a session. It is the SHA-256 of the session cookie, so the
// database never holds a value that could be used to take over a session.
type Owner [32]byte

func OwnerOf(cookie string) Owner { return sha256.Sum256([]byte(cookie)) }

// everyone owns the changes to the wiki's data. Sessions had changes of their own
// at first. Those are still in the tables, but nothing uses them.
var everyone Owner

type Store struct {
	// MaxBytes is how much visitors may save, 0 for no limit.
	MaxBytes int64
	// MaxUnopened is how long builds are safe that nobody opens. Older ones are
	// deleted, but only when MaxBytes is reached. 0 keeps them in any case.
	MaxUnopened time.Duration
	Log         *slog.Logger

	db *sql.DB

	mu       sync.Mutex
	entries  []catalog.Entry // the catalog, nil when it has to be read again
	versions uint64

	usage usage
}

// Open connects, waiting for a database that is still starting, and creates
// missing tables.
func Open(ctx context.Context, dsn string) (*Store, error) {
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil {
		return nil, fmt.Errorf("DATABASE_DSN: %w", err)
	}
	cfg.ParseTime = true
	cfg.Loc = time.UTC
	cfg.ClientFoundRows = true // saving the same thing twice is not "not found"
	conn, err := mysql.NewConnector(cfg)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(conn)
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(10)
	db.SetConnMaxLifetime(5 * time.Minute)
	for {
		if err = db.PingContext(ctx); err == nil {
			break
		}
		select {
		case <-ctx.Done():
			db.Close()
			return nil, fmt.Errorf("database not reachable: %w", err)
		case <-time.After(time.Second):
		}
	}
	for stmt := range strings.SplitSeq(schema, ";") {
		if strings.TrimSpace(stmt) == "" {
			continue
		}
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			db.Close()
			return nil, fmt.Errorf("create tables: %w", err)
		}
	}
	if err := renamePlans(ctx, db); err != nil {
		db.Close()
		return nil, fmt.Errorf("give builds a UUID: %w", err)
	}
	return &Store{db: db, Log: slog.New(slog.DiscardHandler)}, nil
}

// renamePlans turns the short IDs of older builds into the UUID with the same bytes.
func renamePlans(ctx context.Context, db *sql.DB) error {
	rows, err := db.QueryContext(ctx, `SELECT id FROM plans WHERE CHAR_LENGTH(id) = 22`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var old []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return err
		}
		old = append(old, id)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range old {
		if _, err := db.ExecContext(ctx, `UPDATE plans SET id = ? WHERE id = ?`, PlanID(id), id); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) Close() error                   { return s.db.Close() }
func (s *Store) Ping(ctx context.Context) error { return s.db.PingContext(ctx) }

// NewID returns a random 128-bit identifier that is safe in URLs.
func NewID() string {
	var b [16]byte
	rand.Read(b[:])
	return base64.RawURLEncoding.EncodeToString(b[:])
}

func formatUUID(b [16]byte) string {
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// NewUUID returns a random (version 4) UUID.
func NewUUID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return formatUUID(b)
}

// PlanID returns the ID a build is stored under. It accepts any spelling of the
// UUID and the short IDs older links have.
func PlanID(s string) string {
	s = strings.TrimSpace(s)
	if len(s) == 22 {
		// The decoder skips line breaks, which leaves fewer bytes.
		if raw, err := base64.RawURLEncoding.DecodeString(s); err == nil && len(raw) == 16 {
			return formatUUID([16]byte(raw))
		}
	}
	return strings.ToLower(s)
}

// --- wiki data ---

type PageState struct {
	Lastmod string
	Parser  int
}

func (s *Store) PageStates(ctx context.Context) (map[string]PageState, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT url, lastmod, parser FROM wiki_pages`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]PageState{}
	for rows.Next() {
		var url string
		var p PageState
		if err := rows.Scan(&url, &p.Lastmod, &p.Parser); err != nil {
			return nil, err
		}
		m[url] = p
	}
	return m, rows.Err()
}

type Change int

const (
	Unchanged Change = iota
	Added
	Updated
)

// SavePage records a fetched page and, when it describes a block or an item,
// stores the entry.
func (s *Store) SavePage(ctx context.Context, url, lastmod string, parser int, e *catalog.Entry, iconURL string) (Change, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Unchanged, err
	}
	defer tx.Rollback()
	change, slug := Unchanged, sql.NullString{}
	if e != nil {
		slug = sql.NullString{String: e.Slug, Valid: true}
		data, err := json.Marshal(e.Data)
		if err != nil {
			return Unchanged, err
		}
		sum := sha256.Sum256(fmt.Appendf(nil, "%s|%s|%s|%s", e.Kind, e.Name, e.Category, data))
		hash := hex.EncodeToString(sum[:])
		var old string
		switch err := tx.QueryRowContext(ctx, `SELECT hash FROM entries WHERE slug = ?`, e.Slug).Scan(&old); {
		case errors.Is(err, sql.ErrNoRows):
			change = Added
		case err != nil:
			return Unchanged, err
		case old != hash:
			change = Updated
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO entries (slug, kind, name, category, source_url, icon_url, data, hash, updated_at)
			VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))
			ON DUPLICATE KEY UPDATE kind=VALUES(kind), name=VALUES(name), category=VALUES(category), source_url=VALUES(source_url),
			icon_url=VALUES(icon_url), data=VALUES(data), updated_at=IF(hash=VALUES(hash), updated_at, VALUES(updated_at)), hash=VALUES(hash)`,
			e.Slug, e.Kind, e.Name, e.Category, e.SourceURL, iconURL, data, hash)
		if err != nil {
			return Unchanged, err
		}
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO wiki_pages (url, slug, lastmod, parser) VALUES (?,?,?,?)
		ON DUPLICATE KEY UPDATE slug=VALUES(slug), lastmod=VALUES(lastmod), parser=VALUES(parser)`, url, slug, lastmod, parser)
	if err != nil {
		return Unchanged, err
	}
	if err := tx.Commit(); err != nil {
		return Unchanged, err
	}
	if e != nil {
		s.forgetCatalog()
	}
	return change, nil
}

// RemovePages drops pages that left the wiki, together with their entries.
func (s *Store) RemovePages(ctx context.Context, urls []string) (int, error) {
	removed := 0
	for _, u := range urls {
		if _, err := s.db.ExecContext(ctx, `DELETE FROM wiki_pages WHERE url = ?`, u); err != nil {
			return removed, err
		}
	}
	defer s.forgetCatalog()
	res, err := s.db.ExecContext(ctx, `DELETE FROM entries WHERE NOT EXISTS (SELECT 1 FROM wiki_pages p WHERE p.slug = entries.slug)`)
	if err != nil {
		return removed, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// Synced reports whether the wiki has been read completely at least once.
func (s *Store) Synced(ctx context.Context) (ok bool, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM sync_runs WHERE ok)`).Scan(&ok)
	return ok, err
}

func (s *Store) StartRun(ctx context.Context) (int64, error) {
	res, err := s.db.ExecContext(ctx, `INSERT INTO sync_runs (started_at, summary) VALUES (UTC_TIMESTAMP(3), '{}')`)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) FinishRun(ctx context.Context, id int64, ok bool, summary any) error {
	js, err := json.Marshal(summary)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `UPDATE sync_runs SET finished_at = UTC_TIMESTAMP(3), ok = ?, summary = ? WHERE id = ?`, ok, js, id)
	return err
}

// LastRun returns the result of the latest finished run, or nil.
func (s *Store) LastRun(ctx context.Context) (json.RawMessage, error) {
	var js []byte
	err := s.db.QueryRowContext(ctx, `SELECT summary FROM sync_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`).Scan(&js)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return js, err
}

type Icon struct {
	URL, ContentType string
	Body             []byte
}

// Icon returns the cached icon. Body is empty when it has not been downloaded.
func (s *Store) Icon(ctx context.Context, slug string) (Icon, error) {
	var ic Icon
	var ct sql.NullString
	err := s.db.QueryRowContext(ctx, `SELECT e.icon_url, i.content_type, i.body FROM entries e
		LEFT JOIN icons i ON i.slug = e.slug AND i.icon_url = e.icon_url WHERE e.slug = ?`, slug).Scan(&ic.URL, &ct, &ic.Body)
	if errors.Is(err, sql.ErrNoRows) || err == nil && ic.URL == "" {
		return ic, ErrNotFound
	}
	ic.ContentType = ct.String
	return ic, err
}

func (s *Store) SaveIcon(ctx context.Context, slug string, ic Icon) error {
	_, err := s.db.ExecContext(ctx, `REPLACE INTO icons (slug, icon_url, content_type, body) VALUES (?,?,?,?)`, slug, ic.URL, ic.ContentType, ic.Body)
	return err
}

// --- catalog ---

// forgetCatalog is called after entries changed. It waits for a read in progress,
// which may have missed the change.
func (s *Store) forgetCatalog() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.entries = nil
}

// Catalog returns the wiki entries with the administrators' changes on top, from
// memory unless they changed. Requests share the result, so it must not be
// modified. The same version always means the same entries.
func (s *Store) Catalog(ctx context.Context) (entries []catalog.Entry, version uint64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.entries == nil {
		if entries, err = s.readCatalog(ctx); err != nil {
			return nil, 0, err
		}
		s.versions++
		s.entries = entries
	}
	return s.entries, s.versions, nil
}

func (s *Store) readCatalog(ctx context.Context) ([]catalog.Entry, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT slug, kind, name, category, source_url, icon_url <> '', data, hash FROM entries ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entries, index, hashes := []catalog.Entry{}, map[string]int{}, map[string]string{}
	for rows.Next() {
		var e catalog.Entry
		var data []byte
		var hash string
		if err := rows.Scan(&e.Slug, &e.Kind, &e.Name, &e.Category, &e.SourceURL, &e.HasIcon, &data, &hash); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(data, &e.Data); err != nil {
			return nil, fmt.Errorf("entry %s: %w", e.Slug, err)
		}
		e.Origin = "wiki"
		index[e.Slug], hashes[e.Slug] = len(entries), hash
		entries = append(entries, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	catalog.ResolveBatteries(entries)
	catalog.ResolvePower(entries)
	catalog.TidyCategories(entries)
	first, err := s.firstParts(ctx)
	if err != nil {
		return nil, err
	}
	changed, err := s.overrides(ctx)
	if err != nil {
		return nil, err
	}
	for _, o := range changed {
		e := o.Entry
		i, exists := index[e.Slug]
		if !exists {
			e.Origin = "custom"
			entries = append(entries, e)
			continue
		}
		e.Origin = "edited"
		e.WikiChanged = o.baseHash != hashes[e.Slug]
		e.SourceURL, e.HasIcon = entries[i].SourceURL, entries[i].HasIcon
		entries[i] = e
	}
	for i := range entries {
		entries[i].Data.First = first[entries[i].Slug]
	}
	return entries, nil
}

// Entry returns one entry, or nil.
func (s *Store) Entry(ctx context.Context, slug string) (*catalog.Entry, error) {
	entries, _, err := s.Catalog(ctx)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if e.Slug == slug {
			return &e, nil
		}
	}
	return nil, nil
}

type override struct {
	catalog.Entry
	baseHash string // of the wiki entry that was edited
}

func (s *Store) overrides(ctx context.Context) ([]override, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT slug, kind, name, category, data, base_hash FROM overrides WHERE owner = ? ORDER BY name`, everyone[:])
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []override
	for rows.Next() {
		var o override
		var data []byte
		if err := rows.Scan(&o.Slug, &o.Kind, &o.Name, &o.Category, &data, &o.baseHash); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(data, &o.Data); err != nil {
			return nil, fmt.Errorf("override %s: %w", o.Slug, err)
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// First parts are stored apart from other edits. Entering one does not cut the
// block off from wiki updates.
func (s *Store) firstParts(ctx context.Context) (map[string]*catalog.FirstPart, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT slug, item, count FROM first_parts WHERE owner = ?`, everyone[:])
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*catalog.FirstPart{}
	for rows.Next() {
		var slug string
		var f catalog.FirstPart
		if err := rows.Scan(&slug, &f.Item, &f.Count); err != nil {
			return nil, err
		}
		out[slug] = &f
	}
	return out, rows.Err()
}

// SetFirstPart records which part of a block goes in first; nil forgets it.
func (s *Store) SetFirstPart(ctx context.Context, slug string, f *catalog.FirstPart) error {
	defer s.forgetCatalog()
	if f == nil {
		_, err := s.db.ExecContext(ctx, `DELETE FROM first_parts WHERE owner = ? AND slug = ?`, everyone[:], slug)
		return err
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO first_parts (owner, slug, item, count) VALUES (?,?,?,?)
		ON DUPLICATE KEY UPDATE item = VALUES(item), count = VALUES(count)`, everyone[:], slug, f.Item, f.Count)
	return err
}

func (s *Store) SaveOverride(ctx context.Context, e *catalog.Entry) error {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM overrides WHERE owner = ? AND slug <> ?`, everyone[:], e.Slug).Scan(&n)
	if err != nil {
		return err
	}
	if n >= maxOverrides {
		return ErrLimit
	}
	d := e.Data
	d.First = nil // kept in its own table
	data, err := json.Marshal(d)
	if err != nil {
		return err
	}
	defer s.forgetCatalog()
	_, err = s.db.ExecContext(ctx, `INSERT INTO overrides (owner, slug, kind, name, category, data, base_hash, updated_at)
		VALUES (?,?,?,?,?,?, COALESCE((SELECT hash FROM entries WHERE slug = ?), ''), UTC_TIMESTAMP(3))
		ON DUPLICATE KEY UPDATE kind=VALUES(kind), name=VALUES(name), category=VALUES(category), data=VALUES(data),
		base_hash=VALUES(base_hash), updated_at=VALUES(updated_at)`,
		everyone[:], e.Slug, e.Kind, e.Name, e.Category, data, e.Slug)
	return err
}

func (s *Store) DeleteOverride(ctx context.Context, slug string) error {
	defer s.forgetCatalog()
	return affected(s.db.ExecContext(ctx, `DELETE FROM overrides WHERE owner = ? AND slug = ?`, everyone[:], slug))
}

// --- plans ---

type Plan struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Data      json.RawMessage `json:"data,omitempty"`
	CreatedAt time.Time       `json:"createdAt"`
	UpdatedAt time.Time       `json:"updatedAt"`
	// Blueprint is the size of the ship's file, 0 if the build has none.
	Blueprint int `json:"blueprint,omitempty"`
	// Together tells that everyone who is signed in can change it.
	Together bool `json:"together,omitempty"`
	owner    Owner
	openedAt time.Time
}

const planCols = `id, name, data, created_at, updated_at, blueprint_bytes, together, owner, opened_at`

// Caller is who asks for a build: a session, and whether somebody is signed in there.
type Caller struct {
	Owner    Owner
	SignedIn bool
}

// MayEdit tells whether the caller can change the build.
func (p *Plan) MayEdit(c Caller) bool { return p.owner == c.Owner || p.Together && c.SignedIn }

func scanPlan(r interface{ Scan(...any) error }) (*Plan, error) {
	var p Plan
	var data, owner []byte
	err := r.Scan(&p.ID, &p.Name, &data, &p.CreatedAt, &p.UpdatedAt, &p.Blueprint, &p.Together, &owner, &p.openedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	p.Data = data
	copy(p.owner[:], owner)
	return &p, nil
}

// Plans lists the owner's builds without their data, which can be 256 KB each.
func (s *Store) Plans(ctx context.Context, owner Owner) ([]*Plan, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, created_at, updated_at, blueprint_bytes FROM plans WHERE owner = ? ORDER BY updated_at DESC`, owner[:])
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	plans := []*Plan{}
	for rows.Next() {
		p := &Plan{owner: owner}
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UpdatedAt, &p.Blueprint); err != nil {
			return nil, err
		}
		plans = append(plans, p)
	}
	return plans, rows.Err()
}

func (s *Store) plan(ctx context.Context, id string) (*Plan, error) {
	return scanPlan(s.db.QueryRowContext(ctx, `SELECT `+planCols+` FROM plans WHERE id = ?`, PlanID(id)))
}

func (s *Store) CreatePlan(ctx context.Context, owner Owner, name string, data json.RawMessage) (*Plan, error) {
	return s.createPlan(ctx, owner, name, data, nil)
}

func (s *Store) createPlan(ctx context.Context, owner Owner, name string, data json.RawMessage, blueprint []byte) (*Plan, error) {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM plans WHERE owner = ?`, owner[:]).Scan(&n); err != nil {
		return nil, err
	}
	if n >= maxPlans {
		return nil, ErrLimit
	}
	if err := s.reserve(ctx, len(data)+len(blueprint)+rowSize); err != nil {
		return nil, err
	}
	id := NewUUID()
	_, err := s.db.ExecContext(ctx, `INSERT INTO plans (id, owner, name, data, blueprint, created_at, updated_at, opened_at)
		VALUES (?,?,?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`, id, owner[:], name, []byte(data), blueprint)
	if err != nil {
		return nil, err
	}
	return s.plan(ctx, id)
}

// UpdatePlan asks grow first if the build gets larger. base is when the version was saved that
// the caller has changed. If there is a newer one, nothing is saved and ErrChanged returned.
// Without base, the last one to save wins.
func (s *Store) UpdatePlan(ctx context.Context, by Caller, id, name string, data json.RawMessage, base *time.Time, grow func(bytes int) error) (*Plan, error) {
	p, err := s.plan(ctx, id)
	if err != nil {
		return nil, err
	}
	if !p.MayEdit(by) {
		if p.Together {
			return nil, ErrSignIn
		}
		return nil, ErrNotFound
	}
	if base != nil && !p.UpdatedAt.Equal(*base) {
		return nil, ErrChanged
	}
	if more := len(data) - len(p.Data); more > 0 {
		if err := grow(more); err != nil {
			return nil, err
		}
		if err := s.reserve(ctx, more); err != nil {
			return nil, err
		}
	}
	// The time always moves on, because it tells versions apart.
	query, args := `UPDATE plans SET name = ?, data = ?, updated_at = GREATEST(UTC_TIMESTAMP(3), updated_at + INTERVAL 1000 MICROSECOND), opened_at = UTC_TIMESTAMP(3) WHERE id = ?`, []any{name, []byte(data), p.ID}
	if base != nil {
		query, args = query+` AND updated_at = ?`, append(args, p.UpdatedAt)
	}
	err = affected(s.db.ExecContext(ctx, query, args...))
	if base != nil && errors.Is(err, ErrNotFound) {
		return nil, ErrChanged // since the look at it above
	}
	if err != nil {
		return nil, err
	}
	return s.plan(ctx, id)
}

func (s *Store) DeletePlan(ctx context.Context, owner Owner, id string) error {
	defer s.usage.forget()
	return affected(s.db.ExecContext(ctx, `DELETE FROM plans WHERE id = ? AND owner = ?`, PlanID(id), owner[:]))
}

// DeletePlans deletes the builds among these that belong to the owner, or all of them if
// owner is nil. It returns how many there were.
func (s *Store) DeletePlans(ctx context.Context, owner *Owner, ids []string) (int, error) {
	defer s.usage.forget()
	deleted := 0
	// Ships can be 8 MB each, so not all go in one transaction.
	for part := range slices.Chunk(ids, 50) {
		args := make([]any, 0, len(part)+1)
		for _, id := range part {
			args = append(args, PlanID(id))
		}
		query := `DELETE FROM plans WHERE id IN (?` + strings.Repeat(",?", len(part)-1) + `)`
		if owner != nil {
			query, args = query+` AND owner = ?`, append(args, owner[:])
		}
		res, err := s.db.ExecContext(ctx, query, args...)
		if err != nil {
			return deleted, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return deleted, err
		}
		deleted += int(n)
	}
	return deleted, nil
}

// OpenPlan returns a build to anyone who knows its UUID, and whether it belongs
// to the caller. If its owner is signed in, it is open to everyone who is.
func (s *Store) OpenPlan(ctx context.Context, by Caller, id string) (p *Plan, mine bool, err error) {
	if p, err = s.plan(ctx, id); err != nil {
		return nil, false, err
	}
	mine = p.owner == by.Owner
	if mine && by.SignedIn && !p.Together {
		if _, err := s.db.ExecContext(ctx, `UPDATE plans SET together = TRUE WHERE id = ?`, p.ID); err != nil {
			return nil, false, err
		}
		p.Together = true
	}
	return p, mine, s.opened(ctx, p)
}

// opened notes that somebody still wants the build. Once a day is enough.
func (s *Store) opened(ctx context.Context, p *Plan) error {
	if time.Since(p.openedAt) < 24*time.Hour {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `UPDATE plans SET opened_at = UTC_TIMESTAMP(3) WHERE id = ?`, p.ID)
	return err
}

// CopyPlan copies a build into the caller's session. It asks grow before it saves.
func (s *Store) CopyPlan(ctx context.Context, owner Owner, id string, grow func(bytes int) error) (*Plan, error) {
	p, err := s.plan(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := s.opened(ctx, p); err != nil {
		return nil, err
	}
	var blueprint []byte
	if p.Blueprint > 0 {
		if blueprint, err = s.blueprint(ctx, p.ID); err != nil {
			return nil, err
		}
	}
	if err := grow(len(p.Data) + len(blueprint) + rowSize); err != nil {
		return nil, err
	}
	return s.createPlan(ctx, owner, p.Name, p.Data, blueprint)
}

func (s *Store) blueprint(ctx context.Context, id string) (file []byte, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT blueprint FROM plans WHERE id = ? AND blueprint IS NOT NULL`, PlanID(id)).Scan(&file)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return file, err
}

// Blueprint returns the file of a build's ship to anyone who knows the UUID.
func (s *Store) Blueprint(ctx context.Context, id string) ([]byte, error) {
	p, err := s.plan(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := s.opened(ctx, p); err != nil {
		return nil, err
	}
	return s.blueprint(ctx, p.ID)
}

// Owns returns ErrNotFound unless the build is the caller's.
func (s *Store) Owns(ctx context.Context, owner Owner, id string) error {
	var one int
	err := s.db.QueryRowContext(ctx, `SELECT 1 FROM plans WHERE id = ? AND owner = ?`, PlanID(id), owner[:]).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// SaveBlueprint puts the file of a ship into its build, in place of the last one. It asks
// grow first if that takes more room.
func (s *Store) SaveBlueprint(ctx context.Context, owner Owner, id string, file []byte, grow func(bytes int) error) (*Plan, error) {
	p, err := s.plan(ctx, id)
	if err != nil {
		return nil, err
	}
	if p.owner != owner {
		return nil, ErrNotFound
	}
	if more := len(file) - p.Blueprint; more > 0 {
		if err := grow(more); err != nil {
			return nil, err
		}
		if err := s.reserve(ctx, more); err != nil {
			return nil, err
		}
	}
	// The time of the last change is that of the blocks. Browsers compare it with their copies.
	err = affected(s.db.ExecContext(ctx, `UPDATE plans SET blueprint = ?, opened_at = UTC_TIMESTAMP(3) WHERE id = ? AND owner = ?`, file, p.ID, owner[:]))
	if err != nil {
		return nil, err
	}
	p.Blueprint = len(file)
	return p, nil
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return errors.Join(ErrNotFound, err)
	}
	return nil
}
