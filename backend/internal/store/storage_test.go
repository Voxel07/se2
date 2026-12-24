package store

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"se2planner/internal/catalog"
)

func testStore(t *testing.T) (s *Store, size func() int64) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN is not set")
	}
	s, err := Open(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, func() int64 {
		t.Helper()
		s.usage.forget()
		n, err := s.Storage(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
}

var build = []byte(`{"blocks":[],"pad":"` + strings.Repeat("x", 100_000-21) + `"}`)

func (s *Store) mustCreate(t *testing.T, owner Owner) string {
	t.Helper()
	p, err := s.CreatePlan(t.Context(), owner, "x", build)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.ExecContext(context.Background(), `DELETE FROM plans WHERE id = ?`, p.ID) })
	return p.ID
}

func TestStorageCountsOnlyWhatVisitorsSave(t *testing.T) {
	s, size := testStore(t)
	owner := OwnerOf(NewID())
	before := size()
	id := s.mustCreate(t, owner)
	if got, want := size()-before, int64(len(build)+rowSize); got != want {
		t.Fatalf("a build of %d bytes counts as %d, want %d", len(build), got, want)
	}
	// The catalog is the wiki's and the administrators', not the visitors'.
	e := &catalog.Entry{Slug: "Storage_Test", Kind: catalog.KindItem, Name: strings.Repeat("n", 100)}
	if err := s.SaveOverride(t.Context(), e); err != nil {
		t.Fatal(err)
	}
	defer s.DeleteOverride(context.Background(), e.Slug)
	if got, want := size()-before, int64(len(build)+rowSize); got != want {
		t.Fatalf("the catalog counts: got %d, want %d", got, want)
	}
	s.MaxBytes = size() + 1000
	if _, err := s.CreatePlan(t.Context(), owner, "x", build); !errors.Is(err, ErrFull) {
		t.Fatalf("got %v", err)
	}
	// Deleting makes room at once.
	if err := s.DeletePlan(t.Context(), owner, id); err != nil {
		t.Fatal(err)
	}
	s.mustCreate(t, owner)
}

func TestUnopenedBuildsGoOnlyWhenTheStorageIsFull(t *testing.T) {
	s, size := testStore(t)
	owner := OwnerOf(NewID())
	exists := func(id string) bool {
		var n int
		if err := s.db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM plans WHERE id = ?`, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n == 1
	}
	unopened := func(days int) string {
		id := s.mustCreate(t, owner)
		if _, err := s.db.ExecContext(t.Context(), `UPDATE plans SET opened_at = UTC_TIMESTAMP(3) - INTERVAL ? DAY WHERE id = ?`, days, id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	oldest, old, visited, copied, recent := unopened(900), unopened(400), unopened(800), unopened(700), unopened(364)
	// A stranger opening or copying a build counts as well.
	stranger := OwnerOf(NewID())
	if _, _, err := s.OpenPlan(t.Context(), Caller{Owner: stranger}, visited); err != nil {
		t.Fatal(err)
	}
	c, err := s.CopyPlan(t.Context(), stranger, copied, func(int) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	defer s.DeletePlan(context.Background(), stranger, c.ID)

	s.MaxUnopened = 365 * 24 * time.Hour
	s.MaxBytes = size() + 10_000_000
	s.mustCreate(t, owner)
	if !exists(oldest) || !exists(old) {
		t.Fatal("a build was deleted below the limit")
	}

	// Without an age limit nothing is deleted.
	s.MaxBytes, s.MaxUnopened = size()+1000, 0
	if _, err := s.CreatePlan(t.Context(), owner, "x", build); !errors.Is(err, ErrFull) || !exists(oldest) {
		t.Fatalf("got %v", err)
	}
	// Builds go in batches, so both old ones do.
	s.MaxUnopened = 365 * 24 * time.Hour
	s.mustCreate(t, owner)
	if exists(oldest) || exists(old) {
		t.Fatal("the old builds are still there")
	}
	for name, id := range map[string]string{"visited": visited, "copied": copied, "recent": recent} {
		if !exists(id) {
			t.Errorf("the %s build is gone", name)
		}
	}
	// Once no build is old enough, saving stops instead.
	s.MaxBytes = size()
	if _, err := s.CreatePlan(t.Context(), owner, "x", build); !errors.Is(err, ErrFull) || !exists(recent) {
		t.Fatalf("got %v", err)
	}
}

func TestBlueprintsCountAsStorage(t *testing.T) {
	s, size := testStore(t)
	owner := OwnerOf(NewID())
	free := func(int) error { return nil }
	id := s.mustCreate(t, owner)
	before := size()
	if _, err := s.SaveBlueprint(t.Context(), owner, id, make([]byte, 50_000), free); err != nil {
		t.Fatal(err)
	}
	if got := size() - before; got != 50_000 {
		t.Fatalf("a blueprint of 50,000 bytes counts as %d", got)
	}
	// A larger one only needs room for the difference.
	s.MaxBytes = size() + 1000
	if _, err := s.SaveBlueprint(t.Context(), owner, id, make([]byte, 50_900), free); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveBlueprint(t.Context(), owner, id, make([]byte, 60_000), free); !errors.Is(err, ErrFull) {
		t.Fatalf("got %v", err)
	}
	if _, err := s.CopyPlan(t.Context(), owner, id, free); !errors.Is(err, ErrFull) {
		t.Fatalf("got %v", err)
	}
	if err := s.DeletePlan(t.Context(), owner, id); err != nil {
		t.Fatal(err)
	}
	if got := size() - before; got != -int64(len(build)+rowSize) {
		t.Fatalf("after deleting, %d bytes are left", got)
	}
}
