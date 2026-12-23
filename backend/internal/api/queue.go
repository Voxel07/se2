package api

import (
	"context"
	"net/http"
	"net/netip"
	"slices"
	"sync"
	"time"
)

// queue lets a few requests work at a time. The others wait, and the address whose last turn
// was longest ago is next, so that one with many requests does not hold up everyone else.
type queue struct {
	places   int           // requests that work at the same time
	each     int           // of those, from one address
	line     int           // requests that may wait
	lineEach int           // of those, from one address
	patience time.Duration // how long they wait

	mu      sync.Mutex
	inside  map[netip.Addr]int
	working int
	waiting []*waiter // in the order they came
	last    map[netip.Addr]uint64
	turn    uint64
}

type waiter struct {
	from netip.Addr
	turn chan struct{} // closed when it is its turn
}

var errBusy = httpError{http.StatusServiceUnavailable, "the planner is busy with other ships, try again in a moment"}

// enter waits for a place. leave has to be called once afterwards.
func (q *queue) enter(ctx context.Context, from netip.Addr) (leave func(), err error) {
	w := &waiter{from, make(chan struct{})}
	q.mu.Lock()
	ofIts := 0
	for _, o := range q.waiting {
		if o.from == from {
			ofIts++
		}
	}
	q.waiting = append(q.waiting, w)
	q.next()
	if slices.Contains(q.waiting, w) && (len(q.waiting) > q.line || ofIts >= q.lineEach) {
		q.drop(w)
		q.mu.Unlock()
		return nil, errBusy
	}
	q.mu.Unlock()

	timer := time.NewTimer(q.patience)
	defer timer.Stop()
	err = nil
	select {
	case <-w.turn:
	case <-timer.C:
		err = errBusy
	case <-ctx.Done():
		err = ctx.Err()
	}
	if err != nil {
		q.mu.Lock()
		waited := q.drop(w)
		q.mu.Unlock()
		if waited {
			return nil, err
		}
		// Its turn came at the same moment.
	}
	return func() {
		q.mu.Lock()
		defer q.mu.Unlock()
		q.working--
		if q.inside[from]--; q.inside[from] == 0 {
			delete(q.inside, from)
		}
		q.next()
		if q.working == 0 && len(q.waiting) == 0 || len(q.last) > maxAddresses {
			clear(q.last) // or it would grow with every visitor
		}
	}, nil
}

// next gives free places to those who wait.
func (q *queue) next() {
	if q.inside == nil {
		q.inside, q.last = map[netip.Addr]int{}, map[netip.Addr]uint64{}
	}
	for q.working < q.places {
		var first *waiter
		for _, w := range q.waiting {
			if q.inside[w.from] < q.each && (first == nil || q.last[w.from] < q.last[first.from]) {
				first = w
			}
		}
		if first == nil {
			return
		}
		q.drop(first)
		q.turn++
		q.last[first.from] = q.turn
		q.inside[first.from]++
		q.working++
		close(first.turn)
	}
}

// drop takes one out of the line and tells whether it was still there.
func (q *queue) drop(w *waiter) bool {
	i := slices.Index(q.waiting, w)
	if i < 0 {
		return false
	}
	q.waiting = slices.Delete(q.waiting, i, i+1)
	return true
}
