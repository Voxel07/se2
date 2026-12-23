package gamefiles

import (
	"encoding/json"
	"math"
)

// conveyorPort is the type of the markers in a block's definition that say where
// conveyors connect.
const conveyorPort = "29d45e5b-2ddf-4ba5-9031-885260550947"

// Port is where a conveyor connects: on which side of the block, counted as in
// Room.Mounts, and the first and the last cell behind it. Two ports that lie on each
// other with the same cells connect.
type Port struct {
	Side  int
	Cells [2]Spot
}

// Ports reads the ports from the definition of a block's model.
func (d *Def) Ports() []Port {
	type marker struct {
		Type      string
		Transform transform
		Scale     struct{ X float64 }
	}
	var def struct {
		Value struct{ Dummies json.RawMessage } `json:"$Value"`
	}
	if json.Unmarshal(d.Raw, &def) != nil {
		return nil
	}
	var ports []Port
	for _, raw := range entries(def.Value.Dummies) {
		var m marker
		if json.Unmarshal(raw, &m) != nil || m.Type != conveyorPort {
			continue
		}
		at := m.Transform.pose()
		// It looks to the front unless it is turned.
		way := at.rotate(Vec{0, 0, -1})
		p := Port{}
		// 0.5 or 1.5 m. The markers are a little smaller for some blocks.
		wide := 2
		if m.Scale.X > 1 {
			wide = 6
		}
		for a := range 3 {
			// Cells are around multiples of 0.25 m, so this is where one starts.
			edge := int(math.Round((float64(at.Move[a]) + 0.125) / 0.25))
			switch {
			case way[a] > 0.5:
				p.Side = [3]int{3, 4, 1}[a]
				p.Cells[0][a], p.Cells[1][a] = edge-1, edge-1
			case way[a] < -0.5:
				p.Side = [3]int{2, 5, 0}[a]
				p.Cells[0][a], p.Cells[1][a] = edge, edge
			default:
				p.Cells[0][a], p.Cells[1][a] = edge-wide/2, edge+wide/2-1
			}
		}
		ports = append(ports, p)
	}
	return ports
}
