package catalog

import (
	"bytes"
	"encoding/json"
)

// Changes are the fields of an entry that should get another value: its name,
// its category and the fields of Data. null takes a field away.
//
// Keeping only these lets several people change different things about the same
// block, and leaves alone what changed in the meantime.
type Changes map[string]json.RawMessage

func fields(e *Entry) (Changes, error) {
	js, err := json.Marshal(e.Data)
	if err != nil {
		return nil, err
	}
	f := Changes{}
	if err := json.Unmarshal(js, &f); err != nil {
		return nil, err
	}
	for key, text := range map[string]string{"name": e.Name, "category": e.Category} {
		if f[key], err = json.Marshal(text); err != nil {
			return nil, err
		}
	}
	return f, nil
}

// Diff returns what has to change to get from one entry to the other.
func Diff(from, to *Entry) (Changes, error) {
	old, err := fields(from)
	if err != nil {
		return nil, err
	}
	out, err := fields(to)
	if err != nil {
		return nil, err
	}
	for key, value := range old {
		if now, ok := out[key]; !ok {
			out[key] = json.RawMessage("null")
		} else if bytes.Equal(now, value) {
			delete(out, key)
		}
	}
	return out, nil
}

// Apply returns the entry with the changes made.
func (c Changes) Apply(e Entry) (Entry, error) {
	f, err := fields(&e)
	if err != nil {
		return e, err
	}
	for key, value := range c {
		if string(value) == "null" {
			delete(f, key)
		} else {
			f[key] = value
		}
	}
	e.Name, e.Category = "", ""
	for key, text := range map[string]*string{"name": &e.Name, "category": &e.Category} {
		if value, ok := f[key]; ok {
			if err := json.Unmarshal(value, text); err != nil {
				return e, err
			}
		}
		delete(f, key)
	}
	js, err := json.Marshal(f)
	if err != nil {
		return e, err
	}
	e.Data = Data{}
	return e, json.Unmarshal(js, &e.Data)
}
