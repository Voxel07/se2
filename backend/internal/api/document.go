package api

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"

	"se2planner/internal/catalog"
)

// document is a JSON answer that browsers keep. They ask whether it changed
// before they use it again, and get it only if it did.
type document struct {
	etag          string
	plain, zipped []byte
}

func newDocument(v any) (*document, error) {
	plain, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	z.Write(plain) // writing to a buffer does not fail
	z.Close()
	sum := sha256.Sum256(plain)
	return &document{fmt.Sprintf(`W/"%x"`, sum[:16]), plain, b.Bytes()}, nil
}

func (d *document) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "private, no-cache") // no-cache: keep it, but ask first
	h.Set("ETag", d.etag)
	h.Set("Vary", "Accept-Encoding")
	if strings.Contains(r.Header.Get("If-None-Match"), d.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	body := d.plain
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		body = d.zipped
	}
	w.Write(body)
}

// catalogCache keeps the catalog ready to send.
type catalogCache struct {
	mu      sync.Mutex
	version uint64
	doc     *document
}

func (c *catalogCache) document(entries []catalog.Entry, version uint64) (*document, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.doc == nil || c.version != version {
		doc, err := newDocument(entries)
		if err != nil {
			return nil, err
		}
		c.version, c.doc = version, doc
	}
	return c.doc, nil
}
