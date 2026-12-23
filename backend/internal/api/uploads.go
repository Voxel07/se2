package api

import (
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"se2planner/internal/unpack"
)

const (
	maxBlueprint = 64 << 20
	// What is kept with a build. A ship of 6,000 blocks takes about 100 KB.
	maxKept = 8 << 20
	// A form is a little larger than the files in it.
	formSize = 64 << 10

	// Real blueprints take a second or two. A file made for it could take much longer.
	workTime = 10 * time.Second

	// An upload that is slower than this for longer than the grace loses its place, or a few
	// that never end would keep everyone else out. nginx only passes on whole ones.
	slowest = 500 << 10 // bytes a second
	grace   = 4 * time.Second
)

// steady reads an upload as long as it keeps up with slowest.
type steady struct {
	io.ReadCloser
	conn    *http.ResponseController
	started time.Time
	n       int64
}

func (s *steady) Read(p []byte) (int, error) {
	s.conn.SetReadDeadline(s.started.Add(min(ReadTimeout, grace+time.Duration(s.n)*time.Second/slowest)))
	n, err := s.ReadCloser.Read(p)
	s.n += int64(n)
	return n, err
}

// newQueues sets up who may work at the same time. Behind a proxy that gives up after a
// minute, all the waiting and the work together have to take less.
func (s *Server) newQueues() {
	// Blueprints that arrive or wait take up to 64 MB each in /tmp, which is in memory.
	s.arriving = &queue{places: 4, each: 2, line: 40, lineEach: 4, patience: 15 * time.Second}
	// One at a time: each can take a processor core and unpack.Memory.
	s.unpacking = &queue{places: 1, each: 1, line: 4, lineEach: 4, patience: 35 * time.Second}
	// The ship of a build comes out of the database in one piece, up to maxKept.
	s.leaving = &queue{places: 4, each: 2, line: 100, lineEach: 8, patience: 30 * time.Second}
}

// upload is a form whose files are in a folder of their own.
type upload struct {
	dir   string
	name  string // what the blueprint was called
	from  netip.Addr
	leave func()
}

// close has to be called when the files are no longer needed.
func (u *upload) close() {
	os.RemoveAll(u.dir)
	u.leave()
}

// receive takes a form with these files, each up to its size, and waits until there is room
// for them.
func (s *Server) receive(w http.ResponseWriter, r *http.Request, files map[string]int64) (_ *upload, err error) {
	most := int64(formSize)
	for _, size := range files {
		most += size
	}
	most = min(most, maxBlueprint+formSize)
	tooLarge := httpError{http.StatusRequestEntityTooLarge, "blueprints can be at most " + strconv.FormatInt(files[unpack.File]>>20, 10) + " MB"}
	if r.ContentLength > most {
		return nil, tooLarge
	}
	from := s.Traffic.address(r)
	leave, err := s.arriving.enter(r.Context(), from)
	if err != nil {
		return nil, err
	}
	u := &upload{from: from, leave: leave}
	defer func() {
		if err != nil {
			u.close()
		}
	}()
	// The time for waiting does not count.
	c := http.NewResponseController(w)
	r.Body = &steady{ReadCloser: r.Body, conn: c, started: time.Now()}
	c.SetWriteDeadline(time.Now().Add(WriteTimeout))

	r.Body = http.MaxBytesReader(w, r.Body, most)
	form, err := r.MultipartReader()
	if err != nil {
		return nil, bad("no file was uploaded")
	}
	if u.dir, err = os.MkdirTemp("", "blueprint-"); err != nil {
		return nil, err
	}
	for {
		part, err := form.NextPart()
		if err == io.EOF {
			return u, nil
		}
		if err != nil {
			return nil, unfinished(err, tooLarge)
		}
		name := part.FormName()
		size, wanted := files[name]
		if !wanted {
			continue
		}
		if name == unpack.File {
			u.name = part.FileName()
		}
		f, err := os.OpenFile(filepath.Join(u.dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if errors.Is(err, os.ErrExist) {
			return nil, bad("the " + name + " is there twice")
		}
		if err != nil {
			return nil, err
		}
		n, err := io.Copy(f, io.LimitReader(part, size+1))
		if closed := f.Close(); err == nil {
			err = closed
		}
		switch {
		case err != nil:
			return nil, unfinished(err, tooLarge)
		case n > size && name == unpack.File:
			return nil, tooLarge
		case n > size:
			return nil, bad("this is too large: " + name)
		}
	}
}

// unfinished tells why a form did not arrive.
func unfinished(err error, tooLarge error) error {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return tooLarge
	}
	if _, ok := errors.AsType[*os.PathError](err); ok { // no room on the disk, for example
		return err
	}
	return bad("the upload was cut off")
}

// work has the helper do something with the files, when it is their turn.
func (s *Server) work(ctx context.Context, u *upload, do string) error {
	leave, err := s.unpacking.enter(ctx, u.from)
	if err != nil {
		return err
	}
	defer leave()
	ctx, cancel := context.WithTimeout(ctx, workTime)
	defer cancel()
	err = unpack.Run(ctx, s.Log, u.dir, unpack.Job{Do: do, Name: u.name})
	if refused, ok := errors.AsType[*unpack.Refused](err); ok {
		return httpError{refused.Code, refused.Text}
	}
	return err
}

// result sends what the helper wrote and then closes the upload.
func (u *upload) result(kind string) (any, error) {
	// The rest only takes up room while it is sent.
	for _, name := range []string{unpack.File, unpack.Changes, unpack.Icon} {
		os.Remove(filepath.Join(u.dir, name))
	}
	f, err := os.Open(filepath.Join(u.dir, unpack.Result))
	if err != nil {
		u.close()
		return nil, err
	}
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		defer u.close()
		defer f.Close()
		w.Header().Set("Content-Type", kind)
		w.Header().Set("Cache-Control", "no-store")
		if st, err := f.Stat(); err == nil {
			w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
		}
		io.Copy(w, f)
	}), nil
}

// readBlueprint tells what is in a blueprint. Nothing is kept.
func (s *Server) readBlueprint(w http.ResponseWriter, r *http.Request) (any, error) {
	u, err := s.receive(w, r, map[string]int64{unpack.File: maxBlueprint})
	if err != nil {
		return nil, err
	}
	do := unpack.Read
	if r.URL.Query().Has("blocks") { // every block with its place, for the 3D view
		do = unpack.View
	}
	if err := s.work(r.Context(), u, do); err != nil {
		u.close()
		return nil, err
	}
	return u.result("application/json")
}

// editBlueprint makes a blueprint out of what was changed in the 3D view. The form has
// "changes" as JSON, "file" with the blueprint that was opened unless the ship is new,
// "info" with its .container-info and "icon" with a picture. Nothing is kept.
func (s *Server) editBlueprint(w http.ResponseWriter, r *http.Request) (any, error) {
	u, err := s.receive(w, r, map[string]int64{
		unpack.File: maxBlueprint,
		// Changing all of the 300,000 blocks that there can be takes about 8 MB.
		unpack.Changes: 16 << 20,
		unpack.Info:    64 << 10,
		unpack.Icon:    512 << 10,
	})
	if err != nil {
		return nil, err
	}
	if err := s.work(r.Context(), u, unpack.Edit); err != nil {
		u.close()
		return nil, err
	}
	return u.result("application/zip")
}

// savePlanBlueprint keeps the "file" of a form with a build. Only what the 3D view can
// open is taken, so that the planner is no place for other files.
func (s *Server) savePlanBlueprint(w http.ResponseWriter, r *http.Request) (any, error) {
	owner, id := s.owner(w, r), r.PathValue("id")
	// Before anything is read, so that only those who have a build can cause work.
	if err := s.Store.Owns(r.Context(), owner, id); err != nil {
		return nil, err
	}
	u, err := s.receive(w, r, map[string]int64{unpack.File: maxKept})
	if err != nil {
		return nil, err
	}
	defer u.close()
	if err := s.work(r.Context(), u, unpack.Read); err != nil {
		return nil, err
	}
	file, err := os.ReadFile(filepath.Join(u.dir, unpack.File))
	if err != nil {
		return nil, err
	}
	return s.Store.SaveBlueprint(r.Context(), owner, id, file, s.budget(r))
}

// getPlanBlueprint gives the file of a ship to everyone who has the UUID of its build.
func (s *Server) getPlanBlueprint(w http.ResponseWriter, r *http.Request) (any, error) {
	leave, err := s.leaving.enter(r.Context(), s.Traffic.address(r))
	if err != nil {
		return nil, err
	}
	file, err := s.Store.Blueprint(r.Context(), r.PathValue("id"))
	if err != nil {
		leave()
		return nil, err
	}
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		defer leave()
		http.NewResponseController(w).SetWriteDeadline(time.Now().Add(WriteTimeout))
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": "blueprint"}))
		w.Header().Set("Content-Length", strconv.Itoa(len(file)))
		w.Header().Set("Cache-Control", "no-store")
		w.Write(file)
	}), nil
}
