package unpack

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"io"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"se2planner/internal/blueprint"
)

// maxResult is far more than the largest ship needs. The folder can be in memory.
const maxResult = 32 << 20

// Main is the helper. It reads a Job from its input and writes null, or a Refused.
func Main() {
	if err := work(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func work() error {
	// Before anything of the user's is read.
	if err := limit(Memory); err != nil {
		return err
	}
	var j Job
	if err := json.NewDecoder(os.Stdin).Decode(&j); err != nil {
		return err
	}
	f, err := os.Create(Result)
	if err != nil {
		return err
	}
	out := &limited{f, maxResult}
	switch j.Do {
	case Read, View:
		err = read(j, out)
	case Edit:
		err = edit(out)
	default:
		return errors.New("unknown job")
	}
	if err := errors.Join(err, f.Close()); err != nil {
		refused, ok := errors.AsType[*Refused](err)
		if !ok {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(refused)
	}
	return json.NewEncoder(os.Stdout).Encode(nil)
}

func bad(text string) error { return &Refused{400, text} }

func read(j Job, out io.Writer) error {
	f, size, err := open(File)
	if err != nil {
		return err
	}
	if f == nil {
		return bad("no file was uploaded")
	}
	defer f.Close()
	// The server ends the whole process when it takes too long.
	ctx := context.Background()
	var res any
	if j.Do == View {
		res, err = blueprint.ParseView(ctx, j.Name, f, size)
	} else {
		res, err = blueprint.Parse(ctx, j.Name, f, size)
	}
	if err != nil {
		return &Refused{422, err.Error()}
	}
	return json.NewEncoder(out).Encode(res)
}

func edit(out io.Writer) error {
	text, err := content(Changes)
	if err != nil {
		return err
	}
	var e struct {
		blueprint.Changes
		PCU int `json:"pcu"`
	}
	if json.Unmarshal(text, &e) != nil {
		return bad("the changes could not be read")
	}
	e.Name = strings.TrimSpace(e.Name)
	if e.Name == "" || utf8.RuneCountInString(e.Name) > 100 || e.PCU < 0 {
		return bad("the ship needs a name of at most 100 letters")
	}
	info, err := content(Info)
	if err != nil {
		return err
	}
	icon, err := content(Icon)
	if err != nil {
		return err
	}
	if icon != nil {
		// The game shows pictures of this size.
		if c, err := png.DecodeConfig(bytes.NewReader(icon)); err != nil || c.Width != 200 || c.Height != 200 {
			return bad("the icon has to be a PNG picture of 200 x 200 pixels")
		}
	}
	f, size, err := open(File)
	if err != nil {
		return err
	}
	var ship *blueprint.Files
	if f != nil {
		defer f.Close()
		if info == nil {
			info = blueprint.Info(f, size)
		}
		ship, err = blueprint.Save(f, size, &e.Changes)
	} else {
		ship, err = blueprint.Save(nil, 0, &e.Changes)
	}
	if err != nil {
		return &Refused{422, err.Error()}
	}
	return ship.Pack(out, e.Name, e.PCU, icon, info, time.Now())
}

// open returns nil for a file that was not uploaded.
func open(name string) (*os.File, int64, error) {
	f, err := os.Open(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	st, err := f.Stat()
	if err != nil {
		return nil, 0, err
	}
	return f, st.Size(), nil
}

func content(name string) ([]byte, error) {
	b, err := os.ReadFile(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return b, err
}

type limited struct {
	w    io.Writer
	left int
}

func (l *limited) Write(p []byte) (int, error) {
	if l.left -= len(p); l.left < 0 {
		return 0, &Refused{422, "the blueprint is too large"}
	}
	return l.w.Write(p)
}
