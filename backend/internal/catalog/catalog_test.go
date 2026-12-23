package catalog

import (
	"slices"
	"testing"
)

func TestPowerTheWikiDoesNotKnowIsFilledIn(t *testing.T) {
	flow := func(resource string, in, out float64) Flow { return Flow{Resource: resource, MaxIn: in, MaxOut: out} }
	cases := []struct {
		slug      string
		has, want []Flow
	}{
		{"Wind_Turbine_7.5_m", nil, []Flow{flow("Electricity", 0, 400)}},
		{"Wind_Turbine_7.5_m", []Flow{flow("Electricity", 0, 700)}, []Flow{flow("Electricity", 0, 700)}},
		{"O2_H2_Generator_5_m", []Flow{flow("Electricity", 0, 0), flow("Hydrogen", 0, 900)}, []Flow{flow("Electricity", 1600, 0), flow("Hydrogen", 0, 900)}},
		{"Window_1_m", nil, nil},
	}
	for _, c := range cases {
		before := slices.Clone(c.has)
		entries := []Entry{{Slug: c.slug, Data: Data{Flows: c.has}}}
		ResolvePower(entries)
		if got := entries[0].Data.Flows; !slices.Equal(got, c.want) {
			t.Errorf("%s: got %+v, want %+v", c.slug, got, c.want)
		}
		if !slices.Equal(c.has, before) {
			t.Errorf("%s: a shared list was changed", c.slug)
		}
	}
}

func TestCategoriesHaveOneSpelling(t *testing.T) {
	e := []Entry{{Category: "Interior Pillars"}, {Category: "Interior Pillar"}, {Category: "Light"}}
	TidyCategories(e)
	if e[0].Category != "Interior Pillar" || e[1].Category != "Interior Pillar" || e[2].Category != "Light" {
		t.Fatal(e)
	}
}
