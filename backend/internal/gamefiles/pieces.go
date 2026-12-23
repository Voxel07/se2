package gamefiles

import "encoding/json"

// Pose is where something is and how it is turned, compared to what it hangs on.
type Pose struct {
	Move Vec
	Turn [4]float32
}

var still = Pose{Turn: [4]float32{0, 0, 0, 1}}

func (p Pose) rotate(v Vec) Vec {
	q := Vec{p.Turn[0], p.Turn[1], p.Turn[2]}
	t := q.cross(v).scale(2)
	return v.add(t.scale(p.Turn[3])).add(q.cross(t))
}

func (p Pose) then(o Pose) Pose {
	a, b := p.Turn, o.Turn
	return Pose{p.rotate(o.Move).add(p.Move), [4]float32{
		a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
		a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
		a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
		a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
	}}
}

// Piece is a model that belongs to a block but can move, like the gun of a turret.
type Piece struct {
	Model string
	At    Pose
}

type transform struct {
	Transform struct {
		Position    struct{ X, Y, Z float32 }
		Orientation struct{ X, Y, Z, W float32 }
	}
}

func (t transform) pose() Pose {
	p, q := t.Transform.Position, t.Transform.Orientation
	return Pose{Vec{p.X, p.Y, p.Z}, [4]float32{q.X, q.Y, q.Z, q.W}}
}

// entries reads a list that is written out, or as what was changed in another one.
func entries(raw json.RawMessage) []json.RawMessage {
	var list []struct{ Value json.RawMessage }
	if json.Unmarshal(raw, &list) != nil {
		var delta struct {
			Changed []struct{ Value json.RawMessage }
		}
		if json.Unmarshal(raw, &delta) != nil {
			return nil
		}
		var out []json.RawMessage
		for _, c := range delta.Changed {
			out = append(out, c.Value)
		}
		return out
	}
	var out []json.RawMessage
	for _, e := range list {
		out = append(out, e.Value)
	}
	return out
}

// pairs reads a table of IDs that is written out, or as what was changed in an empty one.
func pairs(raw json.RawMessage) map[string]string {
	var delta struct {
		ModifiedKeys []struct {
			Key   string `json:"$Key"`
			Value string `json:"$Value"`
		}
	}
	out := map[string]string{}
	if json.Unmarshal(raw, &delta) == nil && delta.ModifiedKeys != nil {
		for _, e := range delta.ModifiedKeys {
			out[e.Key] = e.Value
		}
	} else if json.Unmarshal(raw, &out) != nil {
		return nil
	}
	return out
}

type entity struct {
	Definition     string
	ObjectBuilders json.RawMessage
}

// Pieces returns what hangs on each block, by the block's ID. A block's model has
// points with a type, and a list says what hangs on which type of point.
func Pieces(defs []*Def) map[string][]Piece {
	byID := map[string]*Def{}
	for _, d := range defs {
		byID[d.Value.Guid] = d
	}
	refs := func(id string) (list []*Def) {
		if d := byID[id]; d != nil {
			for _, r := range d.Refs() {
				if byID[r] != nil {
					list = append(list, byID[r])
				}
			}
		}
		return list
	}
	prefab := func(id string) (e entity) {
		var v struct {
			Value struct {
				Entity entity `json:"_entity"`
			} `json:"$Value"`
		}
		if d := byID[id]; d != nil {
			_ = json.Unmarshal(d.Raw, &v)
		}
		return v.Value.Entity
	}

	// hang returns the models of an entity, children those of what is below it.
	var hang, children func(e entity, at Pose, depth int) []Piece
	hang = func(e entity, at Pose, depth int) (out []Piece) {
		for _, r := range refs(e.Definition) {
			if r.Value.Model != "" {
				out = append(out, Piece{r.Value.Model, at})
			}
		}
		return append(out, children(e, at, depth)...)
	}
	children = func(e entity, at Pose, depth int) (out []Piece) {
		for _, raw := range entries(e.ObjectBuilders) {
			var parent struct{ Children json.RawMessage }
			if json.Unmarshal(raw, &parent) != nil || parent.Children == nil || depth > 8 {
				continue
			}
			for _, raw := range entries(parent.Children) {
				var child entity
				if json.Unmarshal(raw, &child) != nil {
					continue
				}
				own := still
				for _, raw := range entries(child.ObjectBuilders) {
					var t struct{ TransformWithEulerHint *transform }
					if json.Unmarshal(raw, &t) == nil && t.TransformWithEulerHint != nil {
						own = t.TransformWithEulerHint.pose()
					}
				}
				out = append(out, hang(child, at.then(own), depth+1)...)
			}
		}
		return out
	}

	all := map[string][]Piece{}
	for _, d := range defs {
		var v struct {
			Value struct{ ServerComposite, ClientPrefab string } `json:"$Value"`
		}
		if json.Unmarshal(d.Raw, &v) != nil || v.Value.ServerComposite == "" || v.Value.ClientPrefab == "" {
			continue
		}
		block := v.Value.ServerComposite
		root := prefab(v.Value.ClientPrefab)
		client := refs(root.Definition)
		// A piston has its parts here, everything else on points.
		if own := children(root, still, 0); len(own) > 0 {
			all[block] = own
		}
		parts := map[string]string{}
		for _, r := range client {
			var s struct {
				Value struct{ SubParts json.RawMessage } `json:"$Value"`
			}
			if json.Unmarshal(r.Raw, &s) == nil {
				for point, id := range pairs(s.Value.SubParts) {
					parts[point] = id
				}
			}
		}
		if len(parts) == 0 {
			continue
		}
		seen := map[*Def]bool{}
		for _, r := range append(refs(block), client...) {
			var m struct {
				Value struct{ Dummies json.RawMessage } `json:"$Value"`
			}
			if seen[r] || json.Unmarshal(r.Raw, &m) != nil || m.Value.Dummies == nil {
				continue
			}
			seen[r] = true
			for _, raw := range entries(m.Value.Dummies) {
				var point struct {
					Type      string
					Transform transform
				}
				if json.Unmarshal(raw, &point) == nil && parts[point.Type] != "" {
					all[block] = append(all[block], hang(prefab(parts[point.Type]), point.Transform.pose(), 0)...)
				}
			}
		}
	}
	return all
}

// Add puts another mesh into this one.
func (m *Mesh) Add(o Mesh, at Pose) {
	first := uint32(len(m.Points))
	for i, p := range o.Points {
		m.Points = append(m.Points, at.rotate(p).add(at.Move))
		m.Normals = append(m.Normals, at.rotate(o.Normals[i]))
	}
	for _, p := range o.Parts {
		indices := make([]uint32, len(p.Indices))
		for i, n := range p.Indices {
			indices[i] = n + first
		}
		m.Parts = append(m.Parts, Part{p.Material, indices})
	}
}
