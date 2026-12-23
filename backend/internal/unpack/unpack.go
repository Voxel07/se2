// Package unpack reads and writes blueprints in a process of its own.
//
// Anyone can upload a file that was made to unpack to far more than its size. In here that
// ends the helper process and nothing else: it has a limit for memory, one for time, and none
// of the server's passwords. The server starts its own program again with the argument Arg.
// Both sides work in a folder that holds the uploaded files, so that the server never has
// them in memory.
package unpack

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"strings"
	"time"
)

// Arg starts the server's program as the helper.
const Arg = "unpack-blueprint"

// What the helper can do.
const (
	Read = "read" // counts the blocks
	View = "view" // lists every block with its place, for the 3D view
	Edit = "edit" // makes a blueprint out of what was changed in the 3D view
)

// The files in the folder. Result is what the helper writes, JSON or for Edit a zip archive.
const (
	File    = "file"    // the blueprint
	Changes = "changes" // for Edit, as JSON
	Info    = "info"    // for Edit, the .container-info of the blueprint
	Icon    = "icon"    // for Edit, a picture
	Result  = "result"
)

// Memory is the most that the helper gets. To change a ship of 300,000 blocks, the most there
// can be, it needs about 390 MB. The container's limit has to leave room for it, for the
// uploads and for the server.
const Memory = 512 << 20

type Job struct {
	Do string `json:"do"`
	// Name is what the uploaded file was called.
	Name string `json:"name"`
}

// Refused is why a blueprint could not be used, in words for the user.
type Refused struct {
	Code int    `json:"code"` // the HTTP status
	Text string `json:"text"`
}

func (r *Refused) Error() string { return r.Text }

// Run does a job on the files in a folder. It stops when ctx ends.
func Run(ctx context.Context, log *slog.Logger, dir string, j Job) error {
	program, err := os.Executable()
	if err != nil {
		return err
	}
	in, err := json.Marshal(j)
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, program, Arg)
	cmd.Dir = dir
	// Not the server's own, which has the database's password in it.
	cmd.Env = []string{"GOMAXPROCS=2", "GOTRACEBACK=none"}
	cmd.Stdin = bytes.NewReader(in)
	var out, problems firstBytes
	cmd.Stdout, cmd.Stderr = &out, &problems
	cmd.WaitDelay = time.Second
	err = cmd.Run()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return &Refused{422, "working on the blueprint took too long"}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if _, ended := errors.AsType[*exec.ExitError](err); err != nil && !ended {
		return fmt.Errorf("the helper for blueprints did not start: %w", err)
	}
	var answer *Refused
	if err != nil || json.Unmarshal(out.b, &answer) != nil {
		line, _, _ := strings.Cut(string(problems.b), "\n")
		log.Warn("the helper gave up on a blueprint", "job", j.Do, "end", err, "message", line)
		return &Refused{422, "the blueprint is too large or damaged"}
	}
	if answer != nil {
		return answer
	}
	return nil
}

// firstBytes keeps the beginning of what is written to it.
type firstBytes struct{ b []byte }

func (f *firstBytes) Write(p []byte) (int, error) {
	f.b = append(f.b, p[:min(len(p), 4096-len(f.b))]...)
	return len(p), nil
}
