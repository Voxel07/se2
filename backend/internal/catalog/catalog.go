// Package catalog defines the block and item data shared by the wiki importer,
// the database layer and the HTTP API.
package catalog

import (
	"errors"
	"math"
	"slices"
	"strings"
)

const (
	KindBlock = "block"
	KindItem  = "item"
)

// Component is one line of a block's build cost. Critical parts are needed for
// the block to work, optional ones only bring it to full integrity.
type Component struct {
	Item     string  `json:"item"`
	Name     string  `json:"name"`
	Critical float64 `json:"critical"`
	Optional float64 `json:"optional"`
}

type Thruster struct {
	Class       string  `json:"class"` // Atmospheric, Hydrogen or Ion
	ThrustN     float64 `json:"thrustN"`
	EffSpace    float64 `json:"effSpace"`
	EffAtmo     float64 `json:"effAtmo"`
	Resource    string  `json:"resource"`    // Electricity or Hydrogen
	Consumption float64 `json:"consumption"` // kW or L/s at full throttle
}

// Flow is a resource connection. Electricity is in kW, gases in L/s.
type Flow struct {
	Resource string  `json:"resource"`
	MaxIn    float64 `json:"maxIn"`
	MaxOut   float64 `json:"maxOut"`
}

// Storage is what a battery or tank holds: kWh for electricity, L for gases.
type Storage struct {
	Resource string  `json:"resource"`
	Capacity float64 `json:"capacity"`
	// Batteries hold swappable cells that weigh something on top of the block.
	Slots    int     `json:"slots,omitempty"`
	SlotMass float64 `json:"slotMass,omitempty"`
}

type Ingredient struct {
	Item   string  `json:"item"`
	Name   string  `json:"name"`
	Amount float64 `json:"amount"`
}

type Recipe struct {
	Location string       `json:"location"`
	Seconds  float64      `json:"seconds"`
	Inputs   []Ingredient `json:"inputs"`
}

// Data holds everything the planner knows about a block or an item.
type Data struct {
	Mass        float64     `json:"mass"`
	Health      float64     `json:"health,omitempty"`
	PCU         float64     `json:"pcu,omitempty"`
	SizeM       float64     `json:"sizeM,omitempty"`
	Components  []Component `json:"components,omitempty"`
	Thruster    *Thruster   `json:"thruster,omitempty"`
	Flows       []Flow      `json:"flows,omitempty"`
	Storage     *Storage    `json:"storage,omitempty"`
	InventoryKg float64     `json:"inventoryKg,omitempty"`
	// IsCargo marks inventories that count towards the loaded weight.
	IsCargo bool     `json:"isCargo,omitempty"`
	Recipes []Recipe `json:"recipes,omitempty"`
	// First is the part that has to go in before all others. The wiki does not
	// say which one that is, so it is only set once a user entered it.
	First *FirstPart `json:"first,omitempty"`
}

type FirstPart struct {
	Item  string `json:"item"`
	Count int    `json:"count"`
}

func (f *FirstPart) Validate() error {
	if f.Item == "" || len(f.Item) > 190 {
		return errors.New("choose the part that goes in first")
	}
	if f.Count < 1 || f.Count > 100_000 {
		return errors.New("the number of first parts must be 1 to 100,000")
	}
	return nil
}

type Entry struct {
	Slug      string `json:"slug"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Category  string `json:"category"`
	SourceURL string `json:"sourceUrl,omitempty"`
	HasIcon   bool   `json:"hasIcon"`
	Data      Data   `json:"data"`
	// Origin is wiki, edited (a wiki entry changed in this session) or custom.
	Origin string `json:"origin"`
	// WikiChanged is set when the wiki changed after the user edited the entry.
	WikiChanged bool `json:"wikiChanged,omitempty"`
}

// Validate rejects values that would break the calculations.
func (e *Entry) Validate() error {
	e.Name = strings.TrimSpace(e.Name)
	e.Category = strings.TrimSpace(e.Category)
	if e.Kind != KindBlock && e.Kind != KindItem {
		return errors.New("kind must be block or item")
	}
	if e.Name == "" || len(e.Name) > 190 {
		return errors.New("name must be 1 to 190 characters")
	}
	if len(e.Category) > 190 {
		return errors.New("category is too long")
	}
	d := &e.Data
	nums := []float64{d.Mass, d.Health, d.PCU, d.SizeM, d.InventoryKg}
	for _, c := range d.Components {
		if c.Item == "" {
			return errors.New("every component needs an item")
		}
		nums = append(nums, c.Critical, c.Optional)
	}
	if t := d.Thruster; t != nil {
		nums = append(nums, t.ThrustN, t.EffAtmo, t.EffSpace, t.Consumption)
	}
	if s := d.Storage; s != nil {
		nums = append(nums, s.Capacity, float64(s.Slots), s.SlotMass)
	}
	for _, f := range d.Flows {
		nums = append(nums, f.MaxIn, f.MaxOut)
	}
	for _, r := range d.Recipes {
		nums = append(nums, r.Seconds)
		for _, in := range r.Inputs {
			nums = append(nums, in.Amount)
		}
	}
	for _, n := range nums {
		if n < 0 || math.IsNaN(n) || math.IsInf(n, 0) || n > 1e15 {
			return errors.New("numbers must be zero or positive")
		}
	}
	return nil
}

// sameCategory has categories that the wiki spells in two ways, or unlike all the others.
var sameCategory = map[string]string{
	"Interior Pillars":    "Interior Pillar",
	"Stand-alone storage": "Stand-Alone Storage",
}

// TidyCategories gives the same category the same name everywhere.
func TidyCategories(entries []Entry) {
	for i := range entries {
		if name, ok := sameCategory[entries[i].Category]; ok {
			entries[i].Category = name
		}
	}
}

// knownPower has the kW of blocks that the wiki gives none or 0 for, from the game's
// files (WindTurbine_WindTurbineDefinition: MaxOutput, and
// O2H2Generator250_ItemToResourceConverter: PowerableBlockResourceRequiredToOperate).
var knownPower = map[string]Flow{
	"Wind_Turbine_7.5_m":  {Resource: "Electricity", MaxOut: 400},
	"O2_H2_Generator_5_m": {Resource: "Electricity", MaxIn: 1600},
}

// ResolvePower fills in what is known about these blocks. What the wiki says wins.
func ResolvePower(entries []Entry) {
	for i := range entries {
		known, ok := knownPower[entries[i].Slug]
		if !ok {
			continue
		}
		d := &entries[i].Data
		// Copied, so that entries that share the list are left alone.
		flows := slices.Clone(d.Flows)
		at := slices.IndexFunc(flows, func(f Flow) bool { return f.Resource == known.Resource })
		if at < 0 {
			flows = append(flows, known)
		} else if flows[at].MaxIn == 0 && flows[at].MaxOut == 0 {
			flows[at] = known
		}
		d.Flows = flows
	}
}

// ResolveBatteries fills in battery capacity. The wiki lists only the number of
// slots and what each slot can carry, so the capacity comes from the power cell
// whose mass fits the slot.
func ResolveBatteries(entries []Entry) {
	type cell struct{ mass, kwh float64 }
	var cells []cell
	for _, e := range entries {
		if s := e.Data.Storage; e.Kind == KindItem && s != nil && s.Resource == "Electricity" {
			cells = append(cells, cell{e.Data.Mass, s.Capacity})
		}
	}
	for i := range entries {
		s := entries[i].Data.Storage
		if entries[i].Kind != KindBlock || s == nil || s.Slots == 0 || s.Capacity > 0 {
			continue
		}
		var best cell
		for _, c := range cells {
			if c.mass <= s.SlotMass && c.mass > best.mass {
				best = c
			}
		}
		// Copy, so cached entries that share the pointer are left alone.
		ns := *s
		ns.Capacity = best.kwh * float64(s.Slots)
		ns.SlotMass = best.mass
		entries[i].Data.Storage = &ns
	}
}
