package api

import (
	"context"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"se2planner/internal/catalog"
	"se2planner/internal/store"
)

// createRequest lets everyone ask for a change of the catalog. Only what differs
// from the current entry is kept.
func (s *Server) createRequest(w http.ResponseWriter, r *http.Request) (any, error) {
	var b struct {
		catalog.Entry
		Note string `json:"note"`
	}
	if err := decode(w, r, &b); err != nil {
		return nil, err
	}
	if b.Note = strings.TrimSpace(b.Note); utf8.RuneCountInString(b.Note) > 500 {
		return nil, bad("the note can be at most 500 characters")
	}
	from := &catalog.Entry{}
	if b.Slug != "" {
		var err error
		if from, err = s.Store.Entry(r.Context(), b.Slug); err != nil {
			return nil, err
		}
		if from == nil {
			return nil, store.ErrNotFound
		}
		b.Kind = from.Kind
	}
	if err := checkEntry(&b.Entry); err != nil {
		return nil, err
	}
	changes, err := catalog.Diff(from, &b.Entry)
	if err != nil {
		return nil, err
	}
	if len(changes) == 0 {
		return nil, bad("this is the same as the current data")
	}
	if !s.Traffic.mayAsk(s.Traffic.address(r), time.Now()) {
		return nil, httpError{http.StatusTooManyRequests, "this address has asked for many changes today, try again tomorrow"}
	}
	q := &store.ChangeRequest{Slug: b.Slug, Kind: b.Kind, Name: b.Name, Changes: changes, Note: b.Note}
	if b.Slug != "" {
		q.Name = from.Name
	}
	return q, s.Store.CreateRequest(r.Context(), s.owner(w, r), q)
}

func (s *Server) ownRequests(w http.ResponseWriter, r *http.Request) (any, error) {
	return s.Store.RequestsOf(r.Context(), s.owner(w, r))
}

func (s *Server) openRequests(w http.ResponseWriter, r *http.Request) (any, error) {
	list, err := s.Store.OpenRequests(r.Context())
	if err != nil {
		return nil, err
	}
	total, err := s.Store.CountOpenRequests(r.Context())
	return map[string]any{"requests": list, "total": total}, err
}

func (s *Server) declineRequest(w http.ResponseWriter, r *http.Request) (any, error) {
	return map[string]bool{"ok": true}, s.Store.DecideRequest(r.Context(), r.PathValue("id"), store.RequestOpen, store.RequestDeclined)
}

// acceptRequest makes the change and answers with the new entry.
func (s *Server) acceptRequest(w http.ResponseWriter, r *http.Request) (any, error) {
	q, err := s.Store.OpenRequest(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	e := &catalog.Entry{Kind: q.Kind}
	if q.Slug != "" {
		if e, err = s.Store.Entry(r.Context(), q.Slug); err != nil {
			return nil, err
		}
		if e == nil {
			return nil, httpError{http.StatusConflict, "the catalog no longer has this entry, so the request can only be declined"}
		}
	}
	changed, err := q.Changes.Apply(*e)
	if err != nil {
		return nil, err
	}
	if err := checkEntry(&changed); err != nil {
		return nil, err
	}
	// Two administrators may click at the same time. Only one gets past this.
	if err := s.Store.DecideRequest(r.Context(), q.ID, store.RequestOpen, store.RequestAccepted); err != nil {
		return nil, err
	}
	if err := s.applyChange(r.Context(), q, &changed); err != nil {
		again := context.WithoutCancel(r.Context())
		if err := s.Store.DecideRequest(again, q.ID, store.RequestAccepted, store.RequestOpen); err != nil {
			s.Log.Error("request is marked as accepted but was not applied", "id", q.ID, "error", err)
		}
		return nil, err
	}
	return s.Store.Entry(r.Context(), changed.Slug)
}

func (s *Server) applyChange(ctx context.Context, q *store.ChangeRequest, e *catalog.Entry) (err error) {
	_, first := q.Changes["first"]
	if q.Slug == "" {
		if e.Slug, err = s.newSlug(ctx, e.Name); err != nil {
			return err
		}
	}
	// The first part is kept apart. Changing only that does not cut the entry off from
	// later wiki updates.
	if !first || len(q.Changes) > 1 {
		if err := s.Store.SaveOverride(ctx, e); err != nil {
			return err
		}
	}
	if first {
		return s.Store.SetFirstPart(ctx, e.Slug, e.Data.First)
	}
	return nil
}
