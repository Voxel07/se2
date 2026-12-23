package main

import "testing"

func TestFreighter(t *testing.T) {
	if err := freighter().Check(); err != nil {
		t.Fatal(err)
	}
}
