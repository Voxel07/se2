package blueprint

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"unicode/utf16"
)

// A file describes its own types: first their names, then what each one consists
// of. Numbers below firstType are built in, the others count through the list.

const firstType = 0x200

// Built-in types that are not only a number of bytes.
const (
	anyType    = 0x01
	stringType = 0x02
	typeType   = 0x03
	dateType   = 0x1a
	arrayOf    = 0x40 // added to the type of the items
	optionalOf = 0x80 // added to the type of the value
)

// plainSizes are the built-in types that are only a number of bytes.
var plainSizes = map[uint32]int{4: 1, 6: 1, 7: 1, 8: 2, 9: 2, 0xa: 4, 0xb: 4, 0xc: 8, 0xd: 8, 0xe: 2, 0xf: 4, 0x10: 8, 0x11: 16, 0x19: 16, 0x1b: 8}

type typeName struct {
	tag   byte   // N is a name, G a generic type with its arguments, A an array
	head  []byte // two bytes of a name
	text  string
	base  uint32
	args  []uint32
	ranks byte
}

// Flags of a schema.
const (
	isStruct  = 0x04 // never null
	isPacked  = 0x10 // only a number of bytes
	isPointer = 0x20 // stands for something else: a definition or an entity
	isEnum    = 0x40
)

type schema struct {
	tag    byte // C has fields, T is another type, L, S and D are lists, sets and dictionaries
	name   uint32
	flags  byte
	key    uint32 // of a dictionary, or a class
	size   uint32
	of     uint32
	fields []field
}

// ofAnyType is the flag of a field that can hold values of several types. For
// lists it is shifted: by one for the items, by two for the items of the items.
const ofAnyType = 1

type field struct {
	name          string
	flags, offset uint32
	typ           uint32
}

// table is a file's description of its types.
type table struct {
	names   []typeName
	schemas []schema
	// texts are the full names of the schemas.
	texts          []string
	byName, byText map[string]uint32
	// work counts what was done with the table. A file could be made so that a few
	// types contain each other endlessly.
	work int
}

const (
	maxWork = 1 << 21
	// The largest value of one type in the game's files has a few hundred bytes.
	maxSize = 1 << 16
	// Values are at most about 30 deep inside others.
	maxNested = 200
)

func (t *table) spend() {
	if t.work++; t.work > maxWork {
		panic(errFormat)
	}
}

var errFormat = errors.New("the blueprint is stored in a way the planner does not understand")

// scan reads values. Reading past the end panics with errFormat, which the
// functions that start reading turn into an error.
type scan struct {
	b []byte
	i int
}

func (s *scan) take(n int) []byte {
	if n < 0 || n > len(s.b)-s.i {
		panic(errFormat)
	}
	s.i += n
	return s.b[s.i-n : s.i]
}
func (s *scan) u8() byte    { return s.take(1)[0] }
func (s *scan) u16() int    { return int(binary.LittleEndian.Uint16(s.take(2))) }
func (s *scan) u32() uint32 { return binary.LittleEndian.Uint32(s.take(4)) }
func (s *scan) u24() uint32 {
	b := s.take(3)
	return uint32(b[0]) | uint32(b[1])<<8 | uint32(b[2])<<16
}
func (s *scan) text() string {
	b := s.take(int(s.u32()))
	u := make([]uint16, len(b)/2)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(b[2*i:])
	}
	return string(utf16.Decode(u))
}

// null reads the byte in front of a value that can be left out.
func (s *scan) null() bool {
	switch s.u8() {
	case 0:
		return false
	case 0xff:
		return true
	}
	panic(errFormat)
}

func putU32(b []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(b, v) }
func putU24(b []byte, v uint32) []byte { return append(b, byte(v), byte(v>>8), byte(v>>16)) }
func putText(b []byte, s string) []byte {
	u := utf16.Encode([]rune(s))
	b = putU32(b, uint32(2*len(u)))
	for _, c := range u {
		b = binary.LittleEndian.AppendUint16(b, c)
	}
	return b
}

// catch turns a panic of the functions that read into an error. An index that is out
// of range can only come from a file that is not as it should be.
func catch(err *error) {
	switch r := recover().(type) {
	case nil:
	case runtime.Error:
		*err = errFormat
	case error:
		*err = r
	default:
		panic(r)
	}
}

func readTable(b []byte) (t *table, err error) {
	defer catch(&err)
	t = &table{byName: map[string]uint32{}, byText: map[string]uint32{}}
	s := &scan{b: b}
	names, schemas := s.u32(), s.u32()
	if names > 1<<16 || schemas > 1<<16 {
		return nil, errFormat
	}
	for range names {
		n := typeName{tag: s.u8()}
		switch n.tag {
		case 'N':
			n.head = s.take(2)
			n.text = s.text()
		case 'G':
			n.base = s.u32()
			for range s.u8() {
				n.args = append(n.args, s.u32())
			}
		case 'A':
			n.base, n.ranks = s.u32(), s.u8()
		default:
			return nil, errFormat
		}
		t.names = append(t.names, n)
	}
	for range schemas {
		c := schema{tag: s.u8(), name: s.u32()}
		switch c.tag {
		case 'C':
			c.flags = s.u8()
			if c.flags&isPointer != 0 {
				c.key = s.u32()
			}
			if c.flags&isPacked != 0 {
				c.size = s.u32()
			}
			for range s.u16() {
				f := field{name: s.text(), flags: s.u32()}
				if c.flags&isPacked != 0 {
					f.offset = s.u32()
				}
				f.typ = s.u32()
				c.fields = append(c.fields, f)
			}
		case 'T':
			c.flags, c.of = s.u8(), s.u32()
			if c.flags&isPacked != 0 {
				c.size = s.u32()
			}
		case 'L', 'S':
			c.of = s.u32()
		case 'D':
			c.key, c.of = s.u32(), s.u32()
		default:
			return nil, errFormat
		}
		if c.size > maxSize {
			return nil, errFormat
		}
		t.schemas = append(t.schemas, c)
	}
	if s.i != len(b) {
		return nil, errFormat
	}
	for i := range t.names {
		t.byName[t.nameText(firstType+uint32(i), 0)] = firstType + uint32(i)
	}
	for i, c := range t.schemas {
		t.texts = append(t.texts, t.nameText(c.name, 0))
		t.byText[t.texts[i]] = firstType + uint32(i)
	}
	return t, nil
}

func (t *table) bytes() []byte {
	b := putU32(putU32(nil, uint32(len(t.names))), uint32(len(t.schemas)))
	for _, n := range t.names {
		b = append(b, n.tag)
		switch n.tag {
		case 'N':
			b = putText(append(b, n.head...), n.text)
		case 'G':
			b = append(putU32(b, n.base), byte(len(n.args)))
			for _, a := range n.args {
				b = putU32(b, a)
			}
		case 'A':
			b = append(putU32(b, n.base), n.ranks)
		}
	}
	for _, c := range t.schemas {
		b = putU32(append(b, c.tag), c.name)
		switch c.tag {
		case 'C':
			b = append(b, c.flags)
			if c.flags&isPointer != 0 {
				b = putU32(b, c.key)
			}
			if c.flags&isPacked != 0 {
				b = putU32(b, c.size)
			}
			b = binary.LittleEndian.AppendUint16(b, uint16(len(c.fields)))
			for _, f := range c.fields {
				b = putU32(putText(b, f.name), f.flags)
				if c.flags&isPacked != 0 {
					b = putU32(b, f.offset)
				}
				b = putU32(b, f.typ)
			}
		case 'T':
			b = putU32(append(b, c.flags), c.of)
			if c.flags&isPacked != 0 {
				b = putU32(b, c.size)
			}
		case 'L', 'S':
			b = putU32(b, c.of)
		case 'D':
			b = putU32(putU32(b, c.key), c.of)
		}
	}
	return b
}

func (t *table) clone() *table {
	c, err := readTable(t.bytes())
	if err != nil {
		panic(err) // it has been read before
	}
	return c
}

// nameText writes a type out, for example List<Entity>.
func (t *table) nameText(id uint32, depth int) string {
	t.spend()
	if id < firstType {
		return fmt.Sprintf("#%x", id)
	}
	if int(id-firstType) >= len(t.names) || depth > 16 {
		panic(errFormat)
	}
	n := t.names[id-firstType]
	switch n.tag {
	case 'N':
		return n.text
	case 'A':
		return fmt.Sprintf("%s[%d]", t.nameText(n.base, depth+1), n.ranks)
	}
	args := make([]string, len(n.args))
	for i, a := range n.args {
		args[i] = t.nameText(a, depth+1)
	}
	text := t.nameText(n.base, depth+1) + "<" + strings.Join(args, ",") + ">"
	if len(text) > maxSize {
		panic(errFormat)
	}
	return text
}

func (t *table) schema(id uint32) *schema {
	if id < firstType || int(id-firstType) >= len(t.schemas) {
		panic(errFormat)
	}
	return &t.schemas[id-firstType]
}

func (t *table) text(id uint32) string {
	t.schema(id)
	return t.texts[id-firstType]
}

// adoptName returns the number of another table's name, and adds it if it is new.
func (t *table) adoptName(o *table, id uint32) uint32 {
	if id < firstType {
		return id
	}
	text := o.nameText(id, 0)
	if have, ok := t.byName[text]; ok {
		return have
	}
	n := o.names[id-firstType]
	n.head = bytes.Clone(n.head)
	args := make([]uint32, len(n.args))
	for i, a := range n.args {
		args[i] = t.adoptName(o, a)
	}
	n.args = args
	if n.tag != 'N' {
		n.base = t.adoptName(o, n.base)
	}
	t.names = append(t.names, n)
	now := firstType + uint32(len(t.names)) - 1
	t.byName[text] = now
	return now
}

// adopt does the same for a type. One that is known keeps the fields it has here.
func (t *table) adopt(o *table, id uint32) uint32 {
	if id < firstType || t == o {
		return id
	}
	text := o.text(id)
	if have, ok := t.byText[text]; ok {
		return have
	}
	c := *o.schema(id)
	c.name = t.adoptName(o, c.name)
	at := len(t.schemas)
	now := firstType + uint32(at)
	// Added first, because types can contain themselves.
	t.schemas, t.texts = append(t.schemas, c), append(t.texts, text)
	t.byText[text] = now
	if c.key != 0 {
		c.key = t.adopt(o, c.key)
	}
	if c.of != 0 {
		c.of = t.adopt(o, c.of)
	}
	fields := make([]field, len(c.fields))
	for i, f := range c.fields {
		f.typ = t.adopt(o, f.typ)
		fields[i] = f
	}
	c.fields = fields
	t.schemas[at] = c
	// Next to a value that can be left out the game wants the type of the value itself,
	// and does not load the file without it.
	if inner, ok := strings.CutPrefix(text, "#14<"); ok {
		if n, ok := o.byText[strings.TrimSuffix(inner, ">")]; ok {
			t.adopt(o, n)
		}
	}
	return now
}
