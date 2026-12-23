//go:build !linux

package unpack

import "runtime/debug"

// limit only makes Go tidy up earlier here. The planner runs in a Linux container; this is
// for working on it.
func limit(most uint64) error {
	debug.SetMemoryLimit(int64(most / 4 * 3))
	return nil
}
