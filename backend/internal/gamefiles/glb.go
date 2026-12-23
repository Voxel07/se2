package gamefiles

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
)

// Look is how a material of a .glb file looks.
type Look struct {
	Color            [4]float32 // red, green, blue and opacity, from 0 to 1
	Metal, Roughness float32
	Glows            bool
}

// GLB writes a mesh as binary glTF 2.0, which browsers and 3D programs can read.
// Its axes are the game's: y is up, and forward is -z.
func (m *Mesh) GLB(looks map[string]Look) []byte {
	type object = map[string]any
	const (
		float, uint32s    = 5126, 5125
		vertices, corners = 34962, 34963
	)
	var data bytes.Buffer
	views, accessors := []object{}, []object{}
	add := func(v any, target, kind, count int, of string, more object) int {
		start := data.Len()
		binary.Write(&data, binary.LittleEndian, v)
		views = append(views, object{"buffer": 0, "byteOffset": start, "byteLength": data.Len() - start, "target": target})
		a := object{"bufferView": len(views) - 1, "componentType": kind, "count": count, "type": of}
		for k, x := range more {
			a[k] = x
		}
		accessors = append(accessors, a)
		return len(accessors) - 1
	}
	lo, hi := m.Bounds()
	points := add(m.Points, vertices, float, len(m.Points), "VEC3", object{"min": lo, "max": hi})
	normals := add(m.Normals, vertices, float, len(m.Normals), "VEC3", nil)
	materials, primitives := []object{}, []object{}
	for _, p := range m.Parts {
		look := looks[p.Material]
		mat := object{"name": p.Material, "pbrMetallicRoughness": object{
			"baseColorFactor": look.Color, "metallicFactor": look.Metal, "roughnessFactor": look.Roughness}}
		if look.Color[3] < 1 {
			mat["alphaMode"] = "BLEND"
		}
		if look.Glows {
			mat["emissiveFactor"] = look.Color[:3]
		}
		materials = append(materials, mat)
		primitives = append(primitives, object{
			"attributes": object{"POSITION": points, "NORMAL": normals},
			"indices":    add(p.Indices, corners, uint32s, len(p.Indices), "SCALAR", nil),
			"material":   len(materials) - 1,
		})
	}
	head, _ := json.Marshal(object{
		"asset": object{"version": "2.0", "generator": "SE2 Planner genmodels"},
		"scene": 0, "scenes": []object{{"nodes": []int{0}}}, "nodes": []object{{"mesh": 0}},
		"meshes":    []object{{"primitives": primitives}},
		"materials": materials, "accessors": accessors, "bufferViews": views,
		"buffers": []object{{"byteLength": data.Len()}},
	})
	for len(head)%4 != 0 {
		head = append(head, ' ')
	}
	out := binary.LittleEndian.AppendUint32([]byte("glTF"), 2)
	out = binary.LittleEndian.AppendUint32(out, uint32(12+8+len(head)+8+data.Len()))
	out = binary.LittleEndian.AppendUint32(out, uint32(len(head)))
	out = append(append(out, "JSON"...), head...)
	out = binary.LittleEndian.AppendUint32(out, uint32(data.Len()))
	return append(append(out, "BIN\x00"...), data.Bytes()...)
}
