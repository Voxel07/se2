// Package blueprint reads the block list out of Space Engineers 2 grid files.
//
// The game stores grids either as JSON or in a binary container that starts with
// "VR3B". The container is a small table of Brotli-compressed sections. In the
// decompressed data every entity starts with the marker byte 0x81 followed by
// the 16-byte GUID of its definition, and every block's first component is its
// transform. That is enough to count blocks and see which way they point without
// decoding the rest of the format.
//
// Grid data is so repetitive that it unpacks to 30 times its size, or far more in
// a file made to do so. It is therefore read as a stream: only a small window of
// it and the tally of blocks are ever in memory.
package blueprint

import (
	"archive/zip"
	"bufio"
	"bytes"
	"cmp"
	"context"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"regexp"
	"slices"

	"strings"
	"sync"

	"github.com/andybalholm/brotli"
)

const (
	maxDecoded   = 256 << 20
	entityMarker = 0x81
	// Data is searched in pieces of windowSize.
	windowSize = 1 << 20
	// jsonAhead is more than one block's definition and transform take as JSON.
	jsonAhead = 64 << 10
)

//go:embed blockmap.json
var blockMapJSON []byte

type guid [16]byte

// blockNames maps definition GUIDs to block names as used on the wiki.
var blockNames = sync.OnceValue(func() map[guid]string {
	raw := Names()
	m := make(map[guid]string, len(raw))
	for s, name := range raw {
		if g, ok := parseGUID(s); ok {
			m[g] = name
		}
	}
	return m
})

// Every block placed on a grid starts with this component, its transform.
var childTransform, _ = parseGUID("b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3")

type Block struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
	// Dirs counts a thruster's blocks by the direction they push the ship, as
	// seen from the cockpit. It is empty if the ship has no pilot's seat.
	Dirs map[string]int `json:"dirs,omitempty"`
}

type Result struct {
	Name   string  `json:"name"`
	Blocks []Block `json:"blocks"`
	// Unknown counts blocks whose GUID is not in the table, such as modded ones.
	Unknown int `json:"unknown"`
	Total   int `json:"total"`
}

var (
	ErrNoBlocks = errors.New("no blocks found in this file")

	errCutOff      = errors.New("the file is cut off")
	errTooLarge    = errors.New("the blueprint is too large")
	errUnsupported = errors.New("this version of the grid format is not supported")
	errZip         = errors.New("the zip archive could not be read")
)

// Parse reads a grid file, or a zip archive that contains one. It stops when ctx
// ends.
func Parse(ctx context.Context, name string, r io.ReaderAt, size int64) (*Result, error) {
	t := newTally()
	if err := readFile(ctx, r, size, t.add); err != nil {
		return nil, err
	}
	return t.result(title(name))
}

// readFile passes every block of a grid file, or of the one in a zip archive, to add.
func readFile(ctx context.Context, r io.ReaderAt, size int64, add func(placed)) error {
	var src io.Reader = io.NewSectionReader(r, 0, size)
	var magic [4]byte
	if n, _ := r.ReadAt(magic[:], 0); string(magic[:n]) == "PK\x03\x04" {
		f, err := openZip(r, size)
		if err != nil {
			return err
		}
		defer f.Close()
		src = f
	}
	return read(&guard{ctx: ctx, r: src, left: maxDecoded}, add)
}

// guard ends a stream that is too long or whose reader has gone away.
type guard struct {
	ctx  context.Context
	r    io.Reader
	left int64
}

func (g *guard) Read(p []byte) (int, error) {
	if err := g.ctx.Err(); err != nil {
		return 0, err
	}
	n, err := g.r.Read(p)
	if g.left -= int64(n); g.left < 0 {
		return 0, errTooLarge
	}
	if err != nil && err != io.EOF {
		err = errCutOff
	}
	return n, err
}

// placed is one block of the grid.
type placed struct {
	def  guid
	at   [3]float64 // in metres
	turn quat
	// Files in JSON are read without the paint.
	paint   Color
	painted bool
}

// read passes every block of a grid file to add.
func read(r io.Reader, add func(placed)) error {
	src := bufio.NewReaderSize(r, 64<<10)
	head, err := src.Peek(400)
	if err != nil && err != io.EOF {
		return err
	}
	text := bytes.TrimPrefix(head, []byte("\xef\xbb\xbf"))
	switch {
	case bytes.HasPrefix(head, []byte("VR3B")):
		grid, err := unpack(src)
		if err != nil {
			return err
		}
		return readBinary(grid, add)
	case bytes.HasPrefix(bytes.TrimSpace(text), []byte("{")):
		return readJSON(src, add)
	case bytes.Contains(head, []byte("<?xml")):
		return errors.New("this is a Space Engineers 1 blueprint; its blocks do not exist in Space Engineers 2")
	}
	return errors.New("not a Space Engineers 2 grid file")
}

// section is a compressed part of a VR3B container.
type section struct{ offset, size, want int64 }

// sections reads the decompressed sections of a container one after the other.
type sections struct {
	src    io.Reader
	pos    int64 // in src, where the current section ends
	packed io.LimitedReader
	data   *brotli.Reader
	left   int64 // still to come from the current section
	todo   []section
	err    error
}

// unpack reads the container's table and returns its decompressed content.
func unpack(src io.Reader) (io.Reader, error) {
	const table, stride, used, most = 0x34, 0x50, 0x20, 1 << 40
	head := make([]byte, table)
	if _, err := io.ReadFull(src, head); err != nil {
		return nil, errCutOff
	}
	n := int(binary.LittleEndian.Uint32(head[0x30:]))
	if n < 1 || n > 64 {
		return nil, errUnsupported
	}
	// Data can start right after the used part of the last row.
	rows := make([]byte, (n-1)*stride+used)
	if _, err := io.ReadFull(src, rows); err != nil {
		return nil, errCutOff
	}
	s := &sections{src: src, pos: int64(table + len(rows))}
	total := uint64(0)
	for h := range slices.Chunk(rows, stride) {
		// Offset, checksum, compressed size, decompressed size.
		offset := binary.LittleEndian.Uint64(h)
		size := binary.LittleEndian.Uint64(h[16:])
		want := binary.LittleEndian.Uint64(h[24:])
		if offset > most || size > most {
			return nil, errCutOff
		}
		if want > maxDecoded || total+want > maxDecoded {
			return nil, errTooLarge
		}
		total += want
		s.todo = append(s.todo, section{int64(offset), int64(size), int64(want)})
	}
	// The file is read front to back. The game does not list sections in that order.
	slices.SortStableFunc(s.todo, func(a, b section) int { return cmp.Compare(a.offset, b.offset) })
	return s, nil
}

func (s *sections) Read(p []byte) (int, error) {
	for s.err == nil && s.left == 0 {
		s.err = s.next()
	}
	if s.err != nil {
		return 0, s.err
	}
	n, err := s.data.Read(p[:min(int64(len(p)), s.left)])
	s.left -= int64(n)
	if err != nil && s.left > 0 {
		s.err = fmt.Errorf("could not decompress the grid data: %w", err)
		if err == io.EOF || errors.Is(err, io.ErrUnexpectedEOF) {
			s.err = errCutOff
		}
		return n, s.err
	}
	return n, nil
}

func (s *sections) next() error {
	if len(s.todo) == 0 {
		return io.EOF
	}
	h := s.todo[0]
	s.todo = s.todo[1:]
	if h.offset < s.pos {
		return errUnsupported
	}
	// What is left of the previous section, and any gap after it.
	if _, err := io.CopyN(io.Discard, s.src, s.packed.N+h.offset-s.pos); err != nil {
		return errCutOff
	}
	s.pos, s.left = h.offset+h.size, h.want
	s.packed = io.LimitedReader{R: s.src, N: h.size}
	if s.data == nil {
		s.data = brotli.NewReader(&s.packed)
		return nil
	}
	return s.data.Reset(&s.packed)
}

// search shows find the stream piece by piece. find returns how much of the piece
// it is done with; the rest is shown again in front of what follows.
func search(r io.Reader, find func(piece []byte, last bool) (done int)) error {
	buf := make([]byte, 0, windowSize)
	for {
		n, err := io.ReadFull(r, buf[len(buf):cap(buf)])
		buf = buf[:len(buf)+n]
		last := err == io.EOF || err == io.ErrUnexpectedEOF
		if err != nil && !last {
			return err
		}
		done := find(buf, last)
		if last {
			return nil
		}
		buf = buf[:copy(buf, buf[done:])]
	}
}

// readBinary finds the blocks. The game also mentions definitions elsewhere, in
// terminal settings for example. Those have no transform and are not blocks.
func readBinary(r io.Reader, add func(placed)) error {
	// Marker, definition, 4 bytes of component count, first component's key,
	// 5 bytes of type, position and rotation. The paint comes later, how much
	// depends on the block.
	const key, turn, placeEnd, size = 21, 54, 70, 500
	number := func(b []byte) float64 { return float64(math.Float32frombits(binary.LittleEndian.Uint32(b))) }
	return search(r, func(b []byte, last bool) int {
		for i := 0; ; {
			j := bytes.IndexByte(b[i:], entityMarker)
			if j < 0 {
				return len(b)
			}
			i += j
			if i+size > len(b) && !last {
				return i
			}
			if i+key+16 > len(b) {
				return len(b)
			}
			if guid(b[i+key:i+key+16]) != childTransform {
				i++
				continue
			}
			p := placed{def: guid(b[i+1 : i+17])}
			if i+placeEnd <= len(b) {
				for k := range p.at {
					p.at[k] = number(b[i+placeAt+4*k:])
				}
				for k := range p.turn {
					p.turn[k] = number(b[i+turn+4*k:])
				}
				p.paint, p.painted = paintIn(b[i+placeEnd : min(i+size, len(b))])
			}
			add(p)
			i += 17
		}
	})
}

// Behind a colour come 1 for how opaque it is, 1 for finished and 1 for undamaged.
var afterPaint = bytes.Repeat([]byte{0, 0, 0x80, 0x3f}, 3)

// paintIn finds the paint in what follows a block's rotation. Blocks that are
// damaged or not finished are left without.
func paintIn(b []byte) (c Color, ok bool) {
	for from := 0; ; {
		i := bytes.Index(b[from:], afterPaint)
		if i < 0 {
			return c, false
		}
		i += from
		// A colour of full brightness ends in a 1 itself.
		for bytes.HasPrefix(b[i+4:], afterPaint) {
			i += 4
		}
		// If another block starts before that, the paint is not of this one.
		if bytes.Contains(b[:i], childTransform[:]) {
			return c, false
		}
		if i >= 12 {
			for k := range c {
				c[k] = math.Float32frombits(binary.LittleEndian.Uint32(b[i-12+4*k:]))
			}
			if c.valid() {
				return c, true
			}
		}
		from = i + 1
	}
}

var entityRe = regexp.MustCompile(`"Definition"\s*:\s*"([0-9a-fA-F-]{36})"\s*,\s*"ObjectBuilders"\s*:\s*\[\s*\{\s*"Key"\s*:\s*"([0-9a-fA-F-]{36})"` +
	`(?:\s*,\s*"Value"\s*:\s*\{[^\[\]]*?"Orientation"\s*:\s*(\{[^{}]*\}))?`)
var positionRe = regexp.MustCompile(`"Position"\s*:\s*(\{[^{}]*\})`)

func readJSON(r io.Reader, add func(placed)) error {
	return search(r, func(b []byte, last bool) int {
		// A block that starts after this may be cut off.
		done := len(b)
		if !last {
			done = max(0, len(b)-jsonAhead)
		}
		for _, m := range entityRe.FindAllSubmatchIndex(b, -1) {
			if !last && m[0] >= len(b)-jsonAhead {
				break
			}
			done = max(done, m[1])
			g, ok := parseGUID(string(b[m[2]:m[3]]))
			if key, _ := parseGUID(string(b[m[4]:m[5]])); !ok || key != childTransform {
				continue
			}
			p := placed{def: g}
			var q struct{ X, Y, Z, W float64 }
			if m[6] >= 0 && json.Unmarshal(b[m[6]:m[7]], &q) == nil {
				p.turn = quat{q.X, q.Y, q.Z, q.W}
				var at struct{ X, Y, Z float64 }
				if pos := positionRe.FindSubmatch(b[m[5]:m[6]]); pos != nil && json.Unmarshal(pos[1], &at) == nil {
					p.at = [3]float64{at.X, at.Y, at.Z}
				}
			}
			add(p)
		}
		return done
	})
}

// openZip opens the largest grid file, so previews and metadata are ignored.
func openZip(r io.ReaderAt, size int64) (io.ReadCloser, error) {
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return nil, errZip
	}
	var best *zip.File
	for _, f := range zr.File {
		if IsGridFile(f.Name) && (best == nil || f.UncompressedSize64 > best.UncompressedSize64) {
			best = f
		}
	}
	if best == nil {
		return nil, errors.New("the zip archive contains no grid file (.vrb or .json)")
	}
	f, err := best.Open()
	if err != nil {
		return nil, errZip
	}
	return f, nil
}

// IsGridFile reports whether a file name can hold grid data.
func IsGridFile(name string) bool {
	base := strings.ToLower(path.Base(strings.ReplaceAll(name, `\`, "/")))
	return (strings.HasSuffix(base, ".vrb") || strings.HasSuffix(base, ".json")) && !strings.HasPrefix(base, "snapshot")
}

func title(name string) string {
	base := path.Base(strings.ReplaceAll(name, `\`, "/"))
	for _, ext := range []string{".zip", ".vrb", ".json", ".bak"} {
		base = strings.TrimSuffix(base, ext)
	}
	if base == "grid" { // what the game calls every blueprint's file
		return "Imported ship"
	}
	return base
}

// parseGUID converts text to the mixed-endian layout .NET writes to disk.
func parseGUID(s string) (guid, bool) {
	var g guid
	b, err := hex.DecodeString(strings.ReplaceAll(s, "-", ""))
	if err != nil || len(b) != 16 {
		return g, false
	}
	copy(g[:], b)
	g[0], g[1], g[2], g[3] = b[3], b[2], b[1], b[0]
	g[4], g[5], g[6], g[7] = b[5], b[4], b[7], b[6]
	return g, true
}

// Names returns the names of all known blocks by the ID of their definition.
func Names() map[string]string {
	var names map[string]string
	if err := json.Unmarshal(blockMapJSON, &names); err != nil {
		panic(err)
	}
	return names
}
