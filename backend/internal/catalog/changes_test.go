package catalog

import (
	"reflect"
	"testing"
)

func TestChangesKeepWhatOthersChanged(t *testing.T) {
	wiki := Entry{Slug: "turbine", Kind: KindBlock, Name: "Turbine", Category: "Power", Data: Data{
		Mass: 10, PCU: 5, Components: []Component{{Item: "motor", Name: "Motor", Critical: 2}}}}
	wanted := wiki
	wanted.Data.PCU = 0 // left out of the JSON
	wanted.Data.Flows = []Flow{{Resource: "Electricity", MaxOut: 500}}
	c, err := Diff(&wiki, &wanted)
	if err != nil {
		t.Fatal(err)
	}
	if len(c) != 2 || string(c["pcu"]) != "null" || c["flows"] == nil {
		t.Fatalf("got %s", c)
	}
	// Meanwhile someone corrected the mass and the name.
	now := wiki
	now.Name, now.Data.Mass = "Wind Turbine", 12
	got, err := c.Apply(now)
	if err != nil {
		t.Fatal(err)
	}
	want := now
	want.Data.PCU, want.Data.Flows = 0, wanted.Data.Flows
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
	if c, err := Diff(&wiki, &wiki); err != nil || len(c) != 0 {
		t.Fatalf("got %s, %v", c, err)
	}
	// A new entry differs from an empty one in everything it has.
	if c, err = Diff(&Entry{}, &wanted); err != nil {
		t.Fatal(err)
	}
	got, err = c.Apply(Entry{Slug: "turbine", Kind: KindBlock})
	if err != nil || !reflect.DeepEqual(got, wanted) {
		t.Fatalf("got  %+v, %v\nwant %+v", got, err, wanted)
	}
}
