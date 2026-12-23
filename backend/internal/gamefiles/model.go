package gamefiles

import (
	"cmp"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"slices"
	"strings"
)

type Vec [3]float32

func (a Vec) add(b Vec) Vec       { return Vec{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a Vec) scale(f float32) Vec { return Vec{a[0] * f, a[1] * f, a[2] * f} }
func (a Vec) dot(b Vec) float32   { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func (a Vec) cross(b Vec) Vec {
	return Vec{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}
func (a Vec) length() float32 { return float32(math.Sqrt(float64(a.dot(a)))) }

// Part is the triangles of a mesh that share a material.
type Part struct {
	Material string
	Indices  []uint32
}

// Mesh is one level of detail of a model, in metres from the block's position.
type Mesh struct {
	Points, Normals []Vec
	Parts           []Part
}

// reader steps through a chunk. After the first read past the end, all are empty.
type reader struct {
	b   []byte
	bad bool
}

func (r *reader) take(n int) []byte {
	if n < 0 || n > len(r.b) {
		r.bad, r.b = true, nil
		return nil
	}
	b := r.b[:n]
	r.b = r.b[n:]
	return b
}
func (r *reader) byte() byte {
	if b := r.take(1); b != nil {
		return b[0]
	}
	return 0
}
func (r *reader) u16() uint16 {
	if b := r.take(2); b != nil {
		return binary.LittleEndian.Uint16(b)
	}
	return 0
}
func (r *reader) u32() uint32 {
	if b := r.take(4); b != nil {
		return binary.LittleEndian.Uint32(b)
	}
	return 0
}
func (r *reader) u24() uint32 {
	if b := r.take(3); b != nil {
		return uint32(b[0]) | uint32(b[1])<<8 | uint32(b[2])<<16
	}
	return 0
}
func (r *reader) int() int       { return int(int32(r.u32())) }
func (r *reader) float() float32 { return math.Float32frombits(r.u32()) }
func (r *reader) vec() Vec       { return Vec{r.float(), r.float(), r.float()} }
func (r *reader) ints() Vec      { return Vec{float32(r.int()), float32(r.int()), float32(r.int())} }

// missing reads the byte in front of a value that can be left out.
func (r *reader) missing() bool { return r.byte() != 0 }

// count reads the length of a list.
func (r *reader) count() int {
	if r.missing() {
		return 0
	}
	n := int(r.u24())
	if n > len(r.b) {
		r.bad, r.b = true, nil
		return 0
	}
	return n
}

// string reads the length of a text in bytes, and the text.
func (r *reader) string() string {
	if r.missing() {
		return ""
	}
	return text(r.take(r.int()))
}

// Meshes reads a .vrm model, the most detailed mesh first.
func Meshes(path string) ([]Mesh, error) {
	_, chunks, err := open(path)
	if err != nil {
		return nil, err
	}
	var all []Mesh
	for i := 0; ; i++ {
		points, parts := chunks[fmt.Sprint("Vertex_", i)], chunks[fmt.Sprint("Mesh_", i)]
		if points == nil || parts == nil {
			break
		}
		m, err := readMesh(points, parts)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", filepath.Base(path), err)
		}
		all = append(all, m)
	}
	if len(all) == 0 {
		return nil, fmt.Errorf("%s has no mesh", filepath.Base(path))
	}
	return all, nil
}

func readMesh(points, parts []byte) (Mesh, error) {
	var m Mesh
	r := &reader{b: points}
	for range r.count() {
		m.Points = append(m.Points, r.vec())
	}
	for range r.count() {
		m.Normals = append(m.Normals, normal(r.u32()).scale(-1))
	}
	r.take(4 * r.count()) // tangents
	r.take(4 * r.count()) // texture coordinates
	indices := make([]uint32, r.count())
	for i := range indices {
		indices[i] = r.u32()
	}
	if r.bad || len(r.b) > 0 || len(m.Normals) != len(m.Points) || len(indices)%3 != 0 {
		return m, errors.New("the points are stored in an unknown way")
	}
	if len(indices) > 0 && int(slices.Max(indices)) >= len(m.Points) {
		return m, errors.New("a triangle has a point that does not exist")
	}
	// Models are stored with their front to the inside, like the plates of armor.
	for t := range slices.Chunk(indices, 3) {
		t[1], t[2] = t[2], t[1]
	}
	p := &reader{b: parts}
	for range p.count() {
		p.string() // the part's own name
		material, n := p.string(), p.int()
		if p.bad || n < 0 || n > len(indices) {
			return m, errors.New("the parts are stored in an unknown way")
		}
		m.Parts = append(m.Parts, Part{material, indices[:n]})
		indices = indices[n:]
	}
	return m, nil
}

// normal unpacks a direction: y and x take 15 bits each and run from 1 to -1, and
// the bit above x says whether z is negative.
func normal(v uint32) Vec {
	unit := func(bits uint32) float32 { return 1 - 2*float32(bits&0x7fff)/0x7fff }
	x, y := unit(v), unit(v>>16)
	z := float32(math.Sqrt(float64(max(0, 1-x*x-y*y))))
	if v&0x8000 != 0 {
		z = -z
	}
	n := Vec{x, y, z}
	return n.scale(1 / n.length())
}

// place is a cube of cells, and where it is in the tree that the game keeps armor in.
type place struct {
	at   Vec
	size int
}

// side is a plate of an armor block: a part of a shared mesh, how it is turned and
// moved, and its outline.
type side struct {
	mesh    string
	from    place
	turn    [2]byte
	move    Vec
	normal  Vec // zero if the plate is curved
	outline [][2]Vec
}

// armorUnit is the length the game measures armor in, half a cell.
const armorUnit = 0.125

func readSides(path string) ([]side, error) {
	b, _, err := open(path)
	if err != nil {
		return nil, err
	}
	r := &reader{b: b}
	r.take(2)
	var list []side
	for range r.count() {
		s := side{mesh: r.string(), from: place{r.ints(), r.int()}, turn: [2]byte{r.byte(), r.byte()}}
		r.take(4) // whether the texture turns along
		s.move = r.ints()
		if !r.missing() {
			s.normal = r.ints()
			r.take(4 + 16) // the plane's distance, and the area on it
		}
		r.byte() // whether it covers the whole area
		for range r.count() {
			s.outline = append(s.outline, [2]Vec{r.ints(), r.ints()})
			r.take(24) // directions
		}
		list = append(list, s)
	}
	if r.bad || len(list) == 0 {
		return nil, fmt.Errorf("%s is stored in an unknown way", filepath.Base(path))
	}
	return list, nil
}

// polygon puts the edges of an outline in order. They come in any order and direction.
func (s *side) polygon() []Vec {
	if len(s.outline) < 3 || s.normal == (Vec{}) {
		return nil
	}
	edges := slices.Clone(s.outline)
	loop := []Vec{edges[0][0], edges[0][1]}
	edges = edges[1:]
	for len(edges) > 0 {
		end := loop[len(loop)-1]
		i := slices.IndexFunc(edges, func(e [2]Vec) bool { return e[0] == end || e[1] == end })
		if i < 0 {
			return nil
		}
		next := edges[i][0]
		if next == end {
			next = edges[i][1]
		}
		edges = slices.Delete(edges, i, i+1)
		if next != loop[0] {
			loop = append(loop, next)
		}
	}
	// Seen from the front, the corners run counterclockwise.
	var turn Vec
	for i := range loop {
		turn = turn.add(loop[i].cross(loop[(i+1)%len(loop)]))
	}
	if turn.dot(s.normal) < 0 {
		slices.Reverse(loop)
	}
	return loop
}

// directions are the game's numbers for forward, backward, left, right, up and down.
var directions = [6]Vec{{0, 0, -1}, {0, 0, 1}, {-1, 0, 0}, {1, 0, 0}, {0, 1, 0}, {0, -1, 0}}

func (s *side) rotate(v Vec) Vec {
	back, up := directions[s.turn[0]].scale(-1), directions[s.turn[1]]
	return up.cross(back).scale(v[0]).add(up.scale(v[1])).add(back.scale(v[2]))
}

// place moves a point of the shared mesh to where it is in the block.
func (s *side) place(p Vec) Vec { return s.rotate(p).add(s.move.scale(armorUnit)) }

// Armor reads an .armblock file. find gives the file of a shared plate by its ID.
// Flat plates come from their outlines, which is all there is to them. Curved ones
// are read from the plate.
func Armor(path string, find func(id string) string) (Mesh, error) {
	// This file has its biggest plates cut off. The one it was made from does not.
	path = strings.Replace(path, "RoundCorner_250_Centered", "RoundCorner_250", 1)
	m := Mesh{Parts: []Part{{Material: ArmorMaterial}}}
	list, err := readSides(path)
	if err != nil {
		return m, err
	}
	indices := &m.Parts[0].Indices
	for _, s := range list {
		first := uint32(len(m.Points))
		if loop := s.polygon(); loop != nil {
			n := s.normal.scale(1 / s.normal.length())
			for _, p := range loop {
				m.Points, m.Normals = append(m.Points, p.scale(armorUnit)), append(m.Normals, n)
			}
			for _, t := range triangles(loop, n) {
				*indices = append(*indices, first+t[0], first+t[1], first+t[2])
			}
			continue
		}
		file := find(s.mesh)
		if file == "" || s.turn[0] > 5 || s.turn[1] > 5 {
			return m, fmt.Errorf("%s has an unknown plate", filepath.Base(path))
		}
		points, normals, corners, err := readPlate(file, s.from)
		if err != nil {
			return m, err
		}
		for i, p := range points {
			m.Points, m.Normals = append(m.Points, s.place(p)), append(m.Normals, s.rotate(normals[i]).scale(-1))
		}
		// Plates are stored with their front to the inside of the block.
		for t := range slices.Chunk(corners, 3) {
			*indices = append(*indices, first+t[0], first+t[2], first+t[1])
		}
	}
	// The file has the block around its middle. In a grid its position is one of its
	// cells: the middle one, or the lower of the two.
	lo, hi := m.Bounds()
	var move Vec
	for a := range 3 {
		n := math.Ceil(float64(hi[a]-lo[a])/Cell - 0.01)
		move[a] = float32(-(math.Floor((n-1)/2)+0.5)*Cell) - lo[a]
	}
	for i := range m.Points {
		m.Points[i] = m.Points[i].add(move)
	}
	return m, nil
}

// Cell is the size of a grid's cells in metres.
const Cell = 0.25

// ArmorMaterial is the name of the material that takes the paint's colour.
const ArmorMaterial = "PaintedMetalColorable"

// triangles cuts a flat outline into triangles, one corner after the other.
func triangles(loop []Vec, normal Vec) (list [][3]uint32) {
	left := make([]uint32, len(loop))
	for i := range left {
		left[i] = uint32(i)
	}
	front := func(a, b, c Vec) float32 { return b.add(a.scale(-1)).cross(c.add(a.scale(-1))).dot(normal) }
	for len(left) > 2 {
		cut := -1
		for i := range left {
			ia, ib, ic := left[(i+len(left)-1)%len(left)], left[i], left[(i+1)%len(left)]
			a, b, c := loop[ia], loop[ib], loop[ic]
			if front(a, b, c) <= 1e-4 {
				continue
			}
			// No other corner may be inside.
			if slices.ContainsFunc(left, func(k uint32) bool {
				p := loop[k]
				return k != ia && k != ib && k != ic && front(a, b, p) >= 0 && front(b, c, p) >= 0 && front(c, a, p) >= 0
			}) {
				continue
			}
			list, cut = append(list, [3]uint32{ia, ib, ic}), i
			break
		}
		if cut < 0 { // what is left has no area
			break
		}
		left = slices.Delete(left, cut, cut+1)
	}
	return list
}

// readPlate reads the part of an .armside file that is at a place. The parts range
// from the whole plate to single cells, so that the game can take out damaged ones.
func readPlate(path string, want place) (points, normals []Vec, indices []uint32, err error) {
	b, _, err := open(path)
	if err != nil {
		return nil, nil, nil, err
	}
	r := &reader{b: b}
	r.byte()
	found := false
	for range r.count() {
		here := place{r.ints(), r.int()} == want
		levels := r.count()
		for level := range levels {
			use := here && level == levels-1 // the plainest one, still smooth enough
			found = found || use
			for range r.count() {
				p := Vec{half(r.u16()), half(r.u16()), half(r.u16())}
				r.u16()
				n := normal(r.u32())
				r.u32() // texture coordinates
				if use {
					points, normals = append(points, p), append(normals, n)
				}
			}
			for range r.count() {
				if i := r.u32(); use {
					indices = append(indices, i)
				}
			}
		}
		r.take(36 * r.count()) // edges
	}
	if r.bad || !found || len(indices)%3 != 0 || len(indices) > 0 && int(slices.Max(indices)) >= len(points) {
		return nil, nil, nil, fmt.Errorf("%s is stored in an unknown way", filepath.Base(path))
	}
	return points, normals, indices, nil
}

// half unpacks a number of 16 bits.
func half(h uint16) float32 {
	sign, exp, frac := float64(1), int(h>>10&31), float64(h&1023)
	if h>>15 != 0 {
		sign = -1
	}
	if exp == 0 {
		return float32(sign * math.Ldexp(frac, -24))
	}
	return float32(sign * math.Ldexp(1+frac/1024, exp-15))
}

// Bounds returns the corners of the box around a mesh.
func (m *Mesh) Bounds() (lo, hi Vec) {
	lo, hi = Vec{math.MaxFloat32, math.MaxFloat32, math.MaxFloat32}, Vec{-math.MaxFloat32, -math.MaxFloat32, -math.MaxFloat32}
	for _, p := range m.Points {
		for a := range 3 {
			lo[a], hi[a] = min(lo[a], p[a]), max(hi[a], p[a])
		}
	}
	return lo, hi
}

// Join puts the parts whose materials get the same name into one, and drops those
// without a name together with their points.
func (m *Mesh) Join(name func(material string) string) Mesh {
	byName := map[string][]uint32{}
	for _, p := range m.Parts {
		if n := name(p.Material); n != "" {
			byName[n] = append(byName[n], p.Indices...)
		}
	}
	var out Mesh
	kept := map[uint32]uint32{}
	for n, indices := range byName {
		out.Parts = append(out.Parts, Part{n, indices})
	}
	slices.SortFunc(out.Parts, func(a, b Part) int { return cmp.Compare(a.Material, b.Material) })
	for _, p := range out.Parts {
		for i, old := range p.Indices {
			at, ok := kept[old]
			if !ok {
				at = uint32(len(out.Points))
				kept[old] = at
				out.Points, out.Normals = append(out.Points, m.Points[old]), append(out.Normals, m.Normals[old])
			}
			p.Indices[i] = at
		}
	}
	return out
}
