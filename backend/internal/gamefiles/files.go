// Package gamefiles reads the files of a local Space Engineers 2 install: the
// definitions, and the 3D models of blocks. Only the commands that generate data
// for the planner use it, never the server.
package gamefiles

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"unicode/utf16"

	"github.com/andybalholm/brotli"
)

// Def is a definition file of the game.
type Def struct {
	Path  string `json:"-"`
	Type  string `json:"$Type"`
	Value struct {
		Guid                string
		UIData              struct{ Name string }
		DisplaySizeOverride float64
		// Model is "{G}" and the ID of a model file, for blocks that have one.
		Model string
		// Directions are the sides that can hold on to other blocks, all if empty.
		MountPointGeneratorSettings struct{ Directions string }
	} `json:"$Value"`
	Raw []byte `json:"-"`
}

var refRe = regexp.MustCompile(`"Definition": "([0-9a-f-]{36})"`)

var pathRe = regexp.MustCompile(`^[\x20-\x7e]+\.[a-z0-9-]+$`)

// Refs returns the IDs of the definitions this one is made of.
func (d *Def) Refs() []string {
	var ids []string
	for _, m := range refRe.FindAllSubmatch(d.Raw, -1) {
		ids = append(ids, string(m[1]))
	}
	return ids
}

// Content is the folder with the game's data.
func Content(game string) string { return filepath.Join(game, "GameData", "Vanilla", "Content") }

// Defs reads all definitions of blocks, and those in the folders of more.
func Defs(content string, more ...string) ([]*Def, error) {
	var (
		wg   sync.WaitGroup
		mu   sync.Mutex
		defs []*Def
		sem  = make(chan struct{}, 16)
	)
	for _, root := range append([]string{"Blocks", "Armors"}, more...) {
		err := filepath.WalkDir(filepath.Join(content, root), func(p string, e fs.DirEntry, err error) error {
			if err != nil || e.IsDir() || filepath.Ext(p) != ".def" {
				return err
			}
			wg.Go(func() {
				sem <- struct{}{}
				defer func() { <-sem }()
				b, err := os.ReadFile(p)
				if err != nil {
					return
				}
				b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
				d := &Def{Path: p, Raw: b}
				if json.Unmarshal(b, d) != nil || d.Value.Guid == "" {
					return
				}
				mu.Lock()
				defs = append(defs, d)
				mu.Unlock()
			})
			return nil
		})
		if err != nil {
			wg.Wait()
			return nil, err
		}
	}
	wg.Wait()
	return defs, nil
}

// Paths reads the game's list of files: "{G}" and an ID, to a path below content.
func Paths(content string) (map[string]string, error) {
	b, err := os.ReadFile(filepath.Join(content, "contentcache.vrb"))
	if err != nil {
		return nil, err
	}
	// Each entry is the ID and the path, both as UTF-16 with a 0 and their length in
	// bytes in front.
	const idSize, pathAt = 2 * 39, 2*39 + 5
	start := []byte{idSize, 0, 0, 0, '{', 0, 'G', 0, '}', 0}
	paths := map[string]string{}
	for i := 0; ; {
		j := bytes.Index(b[i:], start)
		if j < 0 {
			break
		}
		i += j + 4
		if i+pathAt > len(b) {
			break
		}
		n := int(binary.LittleEndian.Uint32(b[i+pathAt-4:]))
		if at := i + pathAt; n > 0 && n < 1000 && at+n <= len(b) {
			// The same IDs also stand in between other data.
			if p := text(b[at : at+n]); pathRe.MatchString(p) {
				paths[text(b[i:i+idSize])] = strings.ReplaceAll(p, `\`, "/")
			}
		}
	}
	if len(paths) == 0 {
		return nil, errors.New("the game's list of files could not be read")
	}
	return paths, nil
}

func text(b []byte) string {
	u := make([]uint16, len(b)/2)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(b[2*i:])
	}
	return string(utf16.Decode(u))
}

// open reads one of the game's VR3B containers. It returns the main section and
// the chunks listed by name in the first section's own table.
func open(path string) (main []byte, chunks map[string][]byte, err error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, err
	}
	const chunkTable, mainRow, row = 0x58, 0x84, 44
	if len(b) < mainRow+row || string(b[:4]) != "VR3B" {
		return nil, nil, fmt.Errorf("%s is not a file the game made", path)
	}
	// A row is offset, checksum, size and unpacked size, and how it is packed.
	unpack := func(r []byte) ([]byte, error) {
		at, size, want := binary.LittleEndian.Uint64(r), binary.LittleEndian.Uint64(r[16:]), binary.LittleEndian.Uint64(r[24:])
		if at > uint64(len(b)) || size > uint64(len(b))-at {
			return nil, fmt.Errorf("%s is cut off", path)
		}
		data := b[at : at+size]
		switch how := binary.LittleEndian.Uint32(r[32:]); how {
		case 0:
			return data, nil
		case 2:
			out, err := io.ReadAll(io.LimitReader(brotli.NewReader(bytes.NewReader(data)), int64(want)+1))
			if err == nil && uint64(len(out)) != want {
				err = fmt.Errorf("%s has a section of the wrong size", path)
			}
			return out, err
		default:
			return nil, fmt.Errorf("%s is packed in an unknown way (%d)", path, how)
		}
	}
	if main, err = unpack(b[mainRow:]); err != nil {
		return nil, nil, err
	}
	table, err := unpack(b[chunkTable:])
	if err != nil {
		return nil, nil, err
	}
	chunks = map[string][]byte{}
	for len(table) >= row {
		n := int(binary.LittleEndian.Uint32(table[row-4:]))
		if n < 0 || row+n > len(table) {
			return nil, nil, fmt.Errorf("%s has a broken table", path)
		}
		if chunks[text(table[row:row+n])], err = unpack(table); err != nil {
			return nil, nil, err
		}
		table = table[row+n:]
	}
	return main, chunks, nil
}
