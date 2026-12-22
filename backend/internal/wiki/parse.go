// Package wiki reads block and item data from the Space Engineers 2 wiki.
//
// It uses only what the site's robots.txt allows: the published sitemap and the
// rendered /wiki/ pages. The MediaWiki API is off limits for automated clients.
package wiki

import (
	"bytes"
	"encoding/json"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/net/html"

	"se2planner/internal/catalog"
)

// Page is one parsed wiki page. Entry is nil for pages that describe neither a
// block nor an item, such as lore or guides.
type Page struct {
	Entry   *catalog.Entry
	IconURL string
}

// row is one line of an infobox.
type row struct {
	key, section, value string
	label               *html.Node
	data                *html.Node
}

var (
	numRe        = regexp.MustCompile(`-?\d[\d,]*(?:\.\d+)?(?:[eE][+-]?\d+)?`)
	optionalRe   = regexp.MustCompile(`\(\s*\+?\s*([\d,.]+)\s*\)`)
	sizeRe       = regexp.MustCompile(`([\d.]+) m$`)
	categoriesRe = regexp.MustCompile(`"wgCategories":(\[[^\]]*\])`)
	capacityRe   = regexp.MustCompile(`Max Capacity:\s*([\d,.]+)`)
	slotsRe      = regexp.MustCompile(`Slots:\s*(\d+)`)
	resourceRe   = regexp.MustCompile(`Resource:\s*(Electricity|Hydrogen|Oxygen|Water)`)
	storesRe     = regexp.MustCompile(`stores up to\s*([\d,.]+)\s*(kWh|MWh|of Electricity)`)
)

// Categories that say how a page is filed rather than what the block is.
var genericCategories = []string{
	"Blocks", "Items", "Logistic blocks", "Utility", "Energy", "Movement", "Thrusters", "Structural", "Automation",
}

// Kinds of block whose inventory carries cargo. Other inventories, such as fuel
// slots, ammunition or a refinery's queue, do not count towards the load.
var cargoWords = []string{"cargo container", "connector", "crate", "barrel", "collector", "drill", "grinder", "welder"}

// Parse extracts the entry from a rendered wiki page.
func Parse(pageURL string, body []byte) (*Page, error) {
	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	content := find(doc, func(n *html.Node) bool { return hasClass(n, "mw-parser-output") })
	cats := categories(body)
	isBlock, isItem := slices.Contains(cats, "Blocks"), slices.Contains(cats, "Items")
	if content == nil || !isBlock && !isItem {
		return &Page{}, nil
	}
	boxes := infoboxes(content)
	if len(boxes) == 0 {
		return &Page{}, nil
	}
	mass, ok := lookup(boxes[0], "mass")
	if !ok {
		return &Page{}, nil
	}

	e := &catalog.Entry{Slug: Slug(pageURL), Kind: catalog.KindItem, SourceURL: pageURL, Origin: "wiki"}
	if isBlock {
		e.Kind = catalog.KindBlock
	}
	e.Name = pageTitle(pageURL)
	e.Category = category(boxes[0], cats, e.Kind)
	d := &e.Data
	d.Mass = number(mass.value)

	prose := text(content)
	if e.Kind == catalog.KindBlock {
		parseBlock(e, boxes, prose)
	} else {
		d.Recipes = recipes(boxes, e.Name)
		if m := storesRe.FindStringSubmatch(prose); m != nil {
			kwh := number(m[1])
			switch m[2] {
			case "MWh":
				kwh *= 1000
			case "of Electricity": // raw game value in kJ
				kwh /= 3600
			}
			d.Storage = &catalog.Storage{Resource: "Electricity", Capacity: kwh}
		}
	}

	page := &Page{Entry: e}
	if box := find(content, func(n *html.Node) bool { return hasClass(n, "druid-main-image") }); box != nil {
		if img := find(box, func(n *html.Node) bool { return n.Type == html.ElementNode && n.Data == "img" }); img != nil {
			page.IconURL = resolve(pageURL, attr(img, "src"))
			e.HasIcon = page.IconURL != ""
		}
	}
	return page, nil
}

func parseBlock(e *catalog.Entry, boxes [][]row, prose string) {
	d := &e.Data
	if m := sizeRe.FindStringSubmatch(e.Name); m != nil {
		d.SizeM = number(m[1])
	}
	slotted, slotMass := false, 0.0
	for _, box := range boxes {
		flows := map[string]*catalog.Flow{}
		var order []string
		for _, r := range box {
			switch {
			case r.key == "health":
				d.Health = number(r.value)
			case r.key == "PCU":
				d.PCU = number(r.value)
			case r.section == "Components":
				if slug, name := link(r.label); slug != "" {
					c := catalog.Component{Item: slug, Name: name, Critical: number(optionalRe.ReplaceAllString(r.value, ""))}
					if m := optionalRe.FindStringSubmatch(r.value); m != nil {
						c.Optional = number(m[1])
					}
					d.Components = append(d.Components, c)
				}
			case r.section == "ThrusterInformation":
				if d.Thruster == nil {
					d.Thruster = &catalog.Thruster{Class: thrusterClass(e.Name)}
				}
				switch t := d.Thruster; r.key {
				case "Thrust":
					t.ThrustN = number(r.value)
				case "EffSpace":
					t.EffSpace = number(r.value)
				case "EffAtmo":
					t.EffAtmo = number(r.value)
				case "Sink0":
					t.Resource, t.Consumption = text(r.label), number(r.value)
				}
			case strings.HasPrefix(r.key, "MaxMass"):
				d.InventoryKg += number(r.value)
				slotMass = max(slotMass, number(r.value))
			case strings.HasPrefix(r.key, "Sink"), strings.HasPrefix(r.key, "Source"), strings.HasPrefix(r.key, "MaxSink"), strings.HasPrefix(r.key, "MaxSource"):
				res, in := flowOf(r)
				if res == "" {
					continue
				}
				f := flows[res]
				if f == nil {
					f = &catalog.Flow{Resource: res}
					flows[res] = f
					order = append(order, res)
				}
				if in {
					f.MaxIn = max(f.MaxIn, number(r.value))
				} else {
					f.MaxOut = max(f.MaxOut, number(r.value))
				}
			}
		}
		for _, res := range order {
			d.Flows = append(d.Flows, *flows[res])
		}
	}

	if m := capacityRe.FindStringSubmatch(prose); m != nil {
		if res := resourceRe.FindStringSubmatch(prose); res != nil && number(m[1]) > 0 {
			d.Storage = &catalog.Storage{Resource: res[1], Capacity: number(m[1])}
			if res[1] == "Electricity" {
				d.Storage.Capacity /= 3600 // kJ to kWh
			}
		}
	}
	if m := slotsRe.FindStringSubmatch(prose); m != nil && d.Storage == nil {
		n, _ := strconv.Atoi(m[1])
		slotted = n > 0
		if slotted {
			d.Storage = &catalog.Storage{Resource: "Electricity", Slots: n, SlotMass: slotMass}
		}
	}
	if d.InventoryKg > 1e12 {
		d.InventoryKg = 0 // "unlimited" is stored as the largest possible number
	}
	if t := d.Thruster; t != nil && t.Class == "Ion" {
		// The wiki lists some ion thrusters as working in an atmosphere. In the
		// game's ThrustClassesConfiguration one rule covers them all: none do.
		t.EffAtmo = 0
	}
	what := strings.ToLower(e.Name + " " + e.Category)
	d.IsCargo = d.InventoryKg > 0 && !slotted && slices.ContainsFunc(cargoWords, func(w string) bool { return strings.Contains(what, w) })
}

func thrusterClass(name string) string {
	for _, c := range []string{"Atmospheric", "Hydrogen", "Ion"} {
		if strings.HasPrefix(name, c) {
			return c
		}
	}
	return strings.TrimSpace(strings.Split(name, "Thruster")[0])
}

// flowOf reads a "Resource Usage" row, whose section carries the resource name
// and whose label says whether it is an input or an output.
func flowOf(r row) (resource string, in bool) {
	label := text(r.label)
	in = strings.Contains(r.key, "Sink")
	for _, res := range []string{"Electricity", "Hydrogen", "Oxygen", "Water"} {
		if strings.Contains(r.section, res) || strings.Contains(label, res) || r.value == res {
			return res, in
		}
	}
	// The heading row above names the resource when the row itself does not.
	if n := r.data; n != nil {
		for p := n; p != nil; p = p.Parent {
			if hasClass(p, "druid-section-container") {
				if head := find(p, func(n *html.Node) bool { return hasClass(n, "druid-section") }); head != nil {
					return strings.TrimSpace(text(head)), in
				}
			}
		}
	}
	return "", in
}

func recipes(boxes [][]row, product string) []catalog.Recipe {
	var out []catalog.Recipe
	for _, box := range boxes {
		p, ok := lookup(box, "Product")
		if !ok || p.value != product {
			continue
		}
		rec := catalog.Recipe{}
		for _, r := range box {
			switch {
			case r.key == "Location":
				rec.Location = r.value
			case r.key == "BaseTime":
				rec.Seconds = math.Round(number(r.value)*100) / 100
			case strings.HasPrefix(r.key, "Item"):
				if slug, name := link(r.label); slug != "" {
					rec.Inputs = append(rec.Inputs, catalog.Ingredient{Item: slug, Name: name, Amount: number(r.value)})
				}
			}
		}
		if len(rec.Inputs) > 0 {
			out = append(out, rec)
		}
	}
	return out
}

func category(box []row, cats []string, kind string) string {
	if kind == catalog.KindBlock {
		if k, ok := lookup(box, "kind"); ok && k.value != "" {
			return k.value
		}
	}
	for _, c := range slices.Backward(cats) {
		if !strings.HasPrefix(c, "Pages ") && !slices.Contains(genericCategories, c) {
			return c
		}
	}
	return "Other"
}

func categories(body []byte) []string {
	var cats []string
	if m := categoriesRe.FindSubmatch(body); m != nil {
		_ = json.Unmarshal(m[1], &cats)
	}
	return cats
}

func infoboxes(root *html.Node) [][]row {
	var boxes [][]row
	each(root, func(box *html.Node) bool {
		if !hasClass(box, "druid-infobox") {
			return true
		}
		var rows []row
		each(box, func(n *html.Node) bool {
			if !hasClass(n, "druid-row") {
				return true
			}
			r := row{section: attr(n, "data-druid-section-row")}
			for _, c := range strings.Fields(attr(n, "class")) {
				if k, ok := strings.CutPrefix(c, "druid-row-"); ok {
					r.key = k
				}
			}
			r.label = find(n, func(n *html.Node) bool { return hasClass(n, "druid-label") })
			r.data = find(n, func(n *html.Node) bool { return hasClass(n, "druid-data") })
			r.value = text(r.data)
			rows = append(rows, r)
			return false
		})
		boxes = append(boxes, rows)
		return false
	})
	return boxes
}

func lookup(rows []row, key string) (row, bool) {
	for _, r := range rows {
		if r.key == key {
			return r, true
		}
	}
	return row{}, false
}

// link returns the target and text of the last wiki link inside n.
func link(n *html.Node) (slug, name string) {
	each(n, func(a *html.Node) bool {
		if a.Type == html.ElementNode && a.Data == "a" && strings.HasPrefix(attr(a, "href"), "/wiki/") {
			if t := text(a); t != "" {
				slug, name = Slug(attr(a, "href")), t
			}
		}
		return true
	})
	return slug, name
}

// pageTitle is the name in the URL. Unlike infobox titles it is always unique.
func pageTitle(u string) string {
	_, name, _ := strings.Cut(u, "/wiki/")
	if dec, err := url.PathUnescape(name); err == nil {
		name = dec
	}
	return strings.ReplaceAll(name, "_", " ")
}

// Slug turns a wiki URL into the key used for the entry.
func Slug(u string) string {
	if _, after, ok := strings.Cut(u, "/wiki/"); ok {
		u = after
	}
	u, _, _ = strings.Cut(u, "#")
	if dec, err := url.PathUnescape(u); err == nil {
		u = dec
	}
	return strings.ReplaceAll(strings.ReplaceAll(u, "/", "_"), " ", "_")
}

func number(s string) float64 {
	m := numRe.FindString(s)
	f, err := strconv.ParseFloat(strings.ReplaceAll(m, ",", ""), 64)
	if err != nil || f < 0 {
		return 0
	}
	return f
}

func resolve(base, ref string) string {
	b, err := url.Parse(base)
	if err != nil || ref == "" {
		return ""
	}
	r, err := b.Parse(ref)
	if err != nil || r.Host != b.Host || !strings.HasPrefix(r.Path, "/images/") {
		return ""
	}
	return r.String()
}

func text(n *html.Node) string {
	var b strings.Builder
	each(n, func(n *html.Node) bool {
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		if n.Type == html.ElementNode {
			switch n.Data {
			case "script", "style":
				return false
			case "p", "div", "br", "li", "tr", "td", "h2", "h3":
				b.WriteByte(' ')
			}
		}
		return true
	})
	return strings.Join(strings.Fields(b.String()), " ")
}

// each walks the tree below and including n; fn returns false to skip children.
func each(n *html.Node, fn func(*html.Node) bool) {
	if n == nil || !fn(n) {
		return
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		each(c, fn)
	}
}

func find(n *html.Node, ok func(*html.Node) bool) *html.Node {
	if n == nil || ok(n) {
		return n
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if m := find(c, ok); m != nil {
			return m
		}
	}
	return nil
}

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val
		}
	}
	return ""
}

func hasClass(n *html.Node, class string) bool {
	return n.Type == html.ElementNode && slices.Contains(strings.Fields(attr(n, "class")), class)
}
