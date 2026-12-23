package blueprint

import (
	"bytes"
	"encoding/binary"
	"strings"
)

// blockAt is where the marker of a block is, after its key, the byte for null and
// its number.
const blockAt = 16 + 1 + 4

const (
	entityBuilder = "VRage:Keen.VRage.DCS.ObjectBuilders.EntityObjectBuilderObjectBuilder"
	entityType    = "VRage:Keen.VRage.DCS.Components.Entity"
	hsvType       = "VRage:Keen.VRage.Library.Mathematics.ColorHSV"
	null          = 0xff
	noObject      = ^uint32(0)
)

// copier reads values that are described by one table and writes them as another
// one describes them. Fields go by their names: those that the new description does
// not have are left out, and those the old one did not have are empty.
type copier struct {
	scan
	src, dst *table
	out      []byte

	// depth is 1 in a grid and 2 in a block.
	depth int
	// owner is the type whose field is being copied.
	owner string

	// All of these can be nil.
	// object sees every grid and block, and returns the number it gets.
	object func(id uint32, def guid) uint32
	// refer does the same for what refers to one. noObject cuts the reference.
	refer func(id uint32) uint32
	// block tells whether to keep the n-th block of a grid. extra adds some.
	block func(c *copier, n int) bool
	extra func(c *copier, kept int) int
	// replace returns what to write instead of a field, or nil.
	replace func(c *copier, owner string, f field) []byte
	// looks is for when only what the functions above see matters. Nothing is kept of the copy
	// then, which would be as large as the ship.
	looks bool
	// tiles empties the hotbars.
	tiles bool

	// placed sees each finished block of a grid from its marker on.
	placed func(c *copier, n int, block []byte)

	grid int // counts grids, from 0
	cuts int // references that were cut so far
	same map[[2]uint32]bool
	*step
}

// step counts what one or more copiers did, and how deep they are.
type step struct{ done, deep int }

func (c *copier) put(b ...byte) { c.out = append(c.out, b...) }

// skip reads a value without writing it.
func (c *copier) skip(typ, flags uint32) {
	s := copier{scan: c.scan, src: c.src, dst: c.src, depth: c.depth, step: c.step, looks: true}
	s.value(typ, typ, flags, false)
	c.i = s.i
}

// value copies one value. opened says that the byte for null has been dealt with by
// a type around this one.
func (c *copier) value(from, to, flags uint32, opened bool) {
	if c.step == nil {
		c.step = &step{}
	}
	c.done++
	c.deep++
	defer func() { c.deep-- }()
	// Nearly every value takes a byte or more.
	if c.done > 2*len(c.b)+1<<20 || c.deep > maxNested {
		panic(errFormat)
	}
	if flags&ofAnyType != 0 || from == anyType {
		if from == anyType && to != anyType {
			panic(errFormat)
		}
		c.any()
		return
	}
	if from < firstType {
		if from != to {
			panic(errFormat)
		}
		c.builtIn(from)
		return
	}
	s, d := c.src.schema(from), c.dst.schema(to)
	if s.tag != d.tag || s.flags != d.flags {
		// Another version of the game stores this in another way. What can be left out
		// is left out.
		if opened || d.tag != 'C' || d.flags&(isStruct|isPacked) != 0 {
			panic(errFormat)
		}
		c.skip(from, 0)
		c.put(null)
		return
	}
	text := c.src.text(from)
	optional := strings.HasPrefix(text, "#14<") && !opened
	if optional {
		if c.null() {
			c.put(null)
			return
		}
		c.put(0)
	}
	switch s.tag {
	case 'T':
		switch {
		case s.flags&isEnum != 0:
			if s.size != d.size {
				panic(errFormat)
			}
			c.put(c.take(int(s.size))...)
		case s.flags&isPointer != 0:
			c.pointer(s.of == 0x19)
		default:
			c.value(s.of, d.of, 0, optional || opened)
		}
	case 'C':
		if s.flags&isPacked != 0 {
			if s.size != d.size {
				panic(errFormat)
			}
			c.put(c.take(int(s.size))...)
			return
		}
		if s.flags&isStruct == 0 {
			if text == entityBuilder && c.i < len(c.b) && c.b[c.i] == entityMarker {
				c.pointer(false)
				return
			}
			if c.null() {
				c.put(null)
				return
			}
			c.put(0)
		}
		if text == entityBuilder {
			c.entity(from, to, s, d)
			return
		}
		c.fields(from, to, s, d)
	default:
		c.list(s, d, flags>>1)
	}
}

// any copies a value that brings its type along.
func (c *copier) any() {
	if c.null() {
		c.put(null)
		return
	}
	from := c.u24()
	to := c.dst.adopt(c.src, from)
	c.out = putU24(append(c.out, 0), to)
	c.value(from, to, 0, false)
}

func (c *copier) builtIn(typ uint32) {
	if n, ok := plainSizes[typ]; ok {
		c.put(c.take(n)...)
		return
	}
	if typ != stringType && typ != typeType && typ != dateType && typ&^0x1f != arrayOf && typ&^0x1f != optionalOf {
		panic(errFormat)
	}
	if c.null() {
		c.put(null)
		return
	}
	c.put(0)
	switch {
	case typ == typeType:
		c.out = putU24(c.out, c.dst.adoptName(c.src, c.u24()))
	case typ&^0x1f == arrayOf:
		n := c.u24()
		c.out = putU24(c.out, n)
		for range n {
			c.builtIn(typ - arrayOf)
		}
	case typ&^0x1f == optionalOf:
		c.builtIn(typ - optionalOf)
	default:
		n := c.u32()
		c.out = append(putU32(c.out, n), c.take(int(n))...)
	}
}

// pointer copies what stands for a definition or an entity.
func (c *copier) pointer(definition bool) {
	switch c.u8() {
	case null:
		c.put(null)
		return
	case entityMarker:
	default:
		panic(errFormat)
	}
	if definition {
		c.put(entityMarker)
		c.put(c.take(16)...)
		return
	}
	id := c.u32()
	if c.refer != nil {
		if id = c.refer(id); id == noObject {
			c.cuts++
			c.put(null)
			return
		}
	}
	c.out = putU32(append(c.out, entityMarker), id)
}

func (c *copier) entity(from, to uint32, s, d *schema) {
	id := c.u32()
	if c.depth > 8 || c.i+17 > len(c.b) {
		panic(errFormat)
	}
	if c.object != nil {
		id = c.object(id, guid(c.b[c.i+1:c.i+17]))
	}
	c.out = putU32(c.out, id)
	c.depth++
	c.fields(from, to, s, d)
	c.depth--
	if c.depth == 0 {
		c.grid++
	}
}

func (c *copier) fields(from, to uint32, s, d *schema) {
	around := c.owner
	owner := c.src.text(from)
	defer func() { c.owner = around }()
	same, known := c.same[[2]uint32{from, to}]
	if !known {
		same = len(s.fields) == len(d.fields)
		for i := range s.fields {
			same = same && s.fields[i].name == d.fields[i].name
		}
		if c.same == nil {
			c.same = map[[2]uint32]bool{}
		}
		c.same[[2]uint32{from, to}] = same
	}
	if same {
		for i, f := range s.fields {
			c.field(owner, f, d.fields[i])
		}
		return
	}
	start := len(c.out)
	parts := make([][]byte, len(d.fields))
	for _, f := range s.fields {
		at := -1
		for k := range d.fields {
			if d.fields[k].name == f.name {
				at = k
			}
		}
		if at < 0 {
			c.skip(f.typ, f.flags)
			continue
		}
		c.field(owner, f, d.fields[at])
		parts[at] = bytes.Clone(c.out[start:])
		c.out = c.out[:start]
	}
	for i, p := range parts {
		if p == nil {
			p = c.dst.empty(d.fields[i].typ, d.fields[i].flags)
		}
		c.put(p...)
	}
}

func (c *copier) field(owner string, from, to field) {
	c.owner = owner
	if c.replace != nil {
		if b := c.replace(c, owner, to); b != nil {
			c.skip(from.typ, from.flags)
			c.put(b...)
			return
		}
	}
	c.value(from.typ, to.typ, from.flags, false)
}

// list copies a list, a set or a dictionary. Items that lost what they refer to
// are taken out, and hotbar places are emptied.
func (c *copier) list(s, d *schema, flags uint32) {
	if c.null() {
		c.put(null)
		return
	}
	n := int(c.u24())
	head := len(c.out)
	c.out = append(c.out, 0, 0, 0, 0)
	kept := n
	item := ""
	if s.of >= firstType {
		item = c.src.text(s.of)
	}
	blocks := c.depth == 1 && strings.Contains(item, "KeyedCollectionPair") && strings.HasSuffix(item, entityBuilder[:len(entityBuilder)-len("ObjectBuilder")]+">")
	loose := item == entityType || item == entityBuilder
	tile := strings.HasSuffix(item, ".ToolbarTile")
	for i := range n {
		if blocks && c.block != nil && !c.block(c, i) {
			c.skip(s.of, flags)
			kept--
			continue
		}
		start := len(c.out)
		cuts := c.cuts
		if s.tag == 'D' {
			c.value(s.key, d.key, 0, false)
		}
		c.value(s.of, d.of, flags, false)
		switch {
		case tile && (c.cuts > cuts || c.tiles):
			c.out = append(c.out[:start], null)
		case loose && c.cuts > cuts && len(c.out) == start+1:
			c.out = c.out[:start]
			kept--
		case blocks:
			copy(c.out[start:], inOrder(kept-n+i))
			if c.placed != nil {
				c.placed(c, i, c.out[start+blockAt:])
			}
		}
		if c.looks {
			c.out = c.out[:start]
		}
	}
	if blocks && c.extra != nil {
		kept += c.extra(c, kept)
	}
	if kept >= 1<<24 {
		panic(errFormat)
	}
	copy(c.out[head+1:], []byte{byte(kept), byte(kept >> 8), byte(kept >> 16)})
}

// empty is what a field has when nothing was ever set.
func (t *table) empty(typ, flags uint32) []byte {
	return t.emptyIn(typ, flags, 0)
}

func (t *table) emptyIn(typ, flags uint32, deep int) []byte {
	if t.spend(); deep > maxNested {
		panic(errFormat)
	}
	if flags&ofAnyType != 0 {
		return []byte{null}
	}
	if typ < firstType {
		if n, ok := plainSizes[typ]; ok {
			return make([]byte, n)
		}
		return []byte{null}
	}
	s := t.schema(typ)
	switch {
	case strings.HasPrefix(t.text(typ), "#14<"), s.tag != 'C' && s.tag != 'T':
		return []byte{null}
	case s.flags&(isPacked|isEnum) != 0:
		return make([]byte, s.size)
	case s.tag == 'T' && s.flags&isPointer == 0:
		return t.emptyIn(s.of, 0, deep+1)
	case s.tag == 'T' || s.flags&isStruct == 0:
		return []byte{null}
	}
	var b []byte
	for _, f := range s.fields {
		b = append(b, t.emptyIn(f.typ, f.flags, deep+1)...)
	}
	return b
}

// inOrder is the key of the n-th block of a grid.
func inOrder(n int) []byte {
	b := make([]byte, 16)
	binary.LittleEndian.PutUint32(b[8:], uint32(n))
	return b
}
