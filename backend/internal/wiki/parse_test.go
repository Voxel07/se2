package wiki

import (
	"reflect"
	"testing"

	"se2planner/internal/catalog"
)

func rowHTML(section, key, label, value string) string {
	return `<div class="druid-row druid-row-` + key + `" data-druid-section-row="` + section + `"><div class="druid-label">` + label +
		`</div><div class="druid-data druid-data-nonempty">` + "\n" + value + `</div></div>`
}

func doc(cats, body string) []byte {
	return []byte(`<html><head><script>RLCONF={"wgCategories":[` + cats + `]};</script></head><body><div class="mw-content-ltr mw-parser-output">` + body + `</div></body></html>`)
}

func box(title, rows string) string {
	return `<div class="druid-infobox druid-container"><div class="druid-title">` + title + `</div>` + rows + `</div>`
}

const plateLink = `<span><a href="/wiki/Steel_Plate"><img src="x.png"></a>&#160;<a href="/wiki/Steel_Plate"><span>Steel Plate</span></a></span>`

func parse(t *testing.T, url string, body []byte) *Page {
	t.Helper()
	p, err := Parse(url, body)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestParseThruster(t *testing.T) {
	p := parse(t, siteURL+"/wiki/Ion_Thruster_1.5_m", doc(`"Pages with navboxes","Blocks","Movement","Thrusters","Ion Thruster"`,
		box(`Ion Thruster 1.5&#160;m`, `<div class="druid-main-image"><img src="/images/thumb/a.png?1"></div>`+
			rowHTML("Details", "kind", "Kind", `<a href="/wiki/Category:Ion_Thruster">Ion Thruster</a>`)+
			rowHTML("Details", "mass", "Mass", "1,289.9kg")+rowHTML("Details", "PCU", "PCU", "15")+
			rowHTML("Components", "SteelPlate", plateLink, "4 (+3)"))+
			box("", rowHTML("ThrusterInformation", "Thrust", "Max. Thrust", "82492.88 N")+rowHTML("ThrusterInformation", "EffSpace", "Efficiency (Space)", "1")+
				rowHTML("ThrusterInformation", "EffAtmo", "Efficiency (Atmo)", "1")+rowHTML("ThrusterInformation", "Sink0", "Electricity", "240"))))
	want := catalog.Data{Mass: 1289.9, PCU: 15, SizeM: 1.5,
		Components: []catalog.Component{{Item: "Steel_Plate", Name: "Steel Plate", Critical: 4, Optional: 3}},
		Thruster:   &catalog.Thruster{Class: "Ion", ThrustN: 82492.88, EffSpace: 1, Resource: "Electricity", Consumption: 240}}
	if p.Entry == nil || !reflect.DeepEqual(p.Entry.Data, want) {
		t.Fatalf("got %+v", p.Entry)
	}
	if p.Entry.Name != "Ion Thruster 1.5 m" || p.Entry.Category != "Ion Thruster" || p.IconURL != siteURL+"/images/thumb/a.png?1" {
		t.Fatalf("got %+v %s", p.Entry, p.IconURL)
	}
}

func TestParseBattery(t *testing.T) {
	flow := func(section, key, label, v string) string {
		return `<div class="druid-section-container"><div class="druid-section">Electricity</div>` + rowHTML(section, key, label, v) + `</div>`
	}
	p := parse(t, "/wiki/Battery_2.5_m", doc(`"Blocks","Energy","Battery"`,
		box("Battery 2.5 m", rowHTML("Details", "mass", "Mass", "1902kg"))+`<p>Max Capacity depends on the power cells.</p><p>Slots: 2</p>`+
			box("Inventories", rowHTML("Inventory0", "MaxMass0", "Max Mass", "250")+rowHTML("Inventory1", "MaxMass1", "Max Mass", "250"))+
			box("Resource Usage", flow("Sink0", "MaxSink0", "Max Input", "9599")+flow("Source0", "MaxSource0", "Max Output", "9600"))))
	d := p.Entry.Data
	if !reflect.DeepEqual(d.Flows, []catalog.Flow{{Resource: "Electricity", MaxIn: 9599, MaxOut: 9600}}) || d.IsCargo {
		t.Fatalf("got %+v", d)
	}
	entries := []catalog.Entry{*p.Entry,
		{Kind: "item", Data: catalog.Data{Mass: 25, Storage: &catalog.Storage{Resource: "Electricity", Capacity: 50}}},
		{Kind: "item", Data: catalog.Data{Mass: 250, Storage: &catalog.Storage{Resource: "Electricity", Capacity: 1000}}}}
	catalog.ResolveBatteries(entries)
	if s := entries[0].Data.Storage; s.Capacity != 2000 || s.SlotMass != 250 || s.Slots != 2 {
		t.Fatalf("got %+v", s)
	}
}

func TestParseTankAndCargo(t *testing.T) {
	p := parse(t, "/wiki/Hydrogen_Tank_5_m", doc(`"Blocks","Hydrogen Tank"`, box("Hydrogen Tank 5 m", rowHTML("Details", "mass", "Mass", "10kg"))+
		`<p>Resource: Hydrogen</p><p>Resource: Hydrogen Max Capacity: 32000</p>`))
	if s := p.Entry.Data.Storage; s == nil || *s != (catalog.Storage{Resource: "Hydrogen", Capacity: 32000}) {
		t.Fatalf("got %+v", s)
	}
	p = parse(t, "/wiki/Cargo_Container_2.5_m", doc(`"Blocks","Cargo Container"`, box("Cargo Container 2.5 m", rowHTML("Details", "mass", "Mass", "10kg"))+
		box("Inventories", rowHTML("Inventory", "MaxMass0", "Max Mass", "67200"))))
	if d := p.Entry.Data; d.InventoryKg != 67200 || !d.IsCargo {
		t.Fatalf("got %+v", d)
	}
}

func TestParseItem(t *testing.T) {
	p := parse(t, "/wiki/Motor", doc(`"Pages with navboxes","Items","Components"`, box("Motor", rowHTML("Details", "mass", "Mass", "20"))+
		box("", rowHTML("Recipe", "Product", "Product", "Motor")+rowHTML("Recipe", "Location", "Location", "Assembler 5 m")+
			rowHTML("Recipe", "BaseTime", "Crafting Time", "1.3333s")+rowHTML("Inputs", "Item0", plateLink, "2"))+
		// A recipe that uses this item but makes something else is not its own.
		box("", rowHTML("Recipe", "Product", "Product", "Fan")+rowHTML("Inputs", "Item0", plateLink, "9"))))
	want := []catalog.Recipe{{Location: "Assembler 5 m", Seconds: 1.33, Inputs: []catalog.Ingredient{{Item: "Steel_Plate", Name: "Steel Plate", Amount: 2}}}}
	if p.Entry.Kind != "item" || p.Entry.Data.Mass != 20 || !reflect.DeepEqual(p.Entry.Data.Recipes, want) {
		t.Fatalf("got %+v", p.Entry)
	}
}

func TestParseIgnoresOtherPages(t *testing.T) {
	if p := parse(t, "/wiki/Lore", doc(`"Planets"`, "<p>text</p>")); p.Entry != nil {
		t.Fatalf("got %+v", p.Entry)
	}
}

func TestSlug(t *testing.T) {
	for in, want := range map[string]string{
		siteURL + "/wiki/O2/H2_Generator_5_m": "O2_H2_Generator_5_m",
		"/wiki/O2%2FH2_Generator_5_m":         "O2_H2_Generator_5_m",
		"/wiki/Motor#Usage":                   "Motor",
	} {
		if got := Slug(in); got != want {
			t.Errorf("%s: got %s", in, got)
		}
	}
}
