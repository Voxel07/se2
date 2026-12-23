package unpack

import (
	"fmt"
	"os"
	"runtime/debug"
	"syscall"
)

// limit makes the kernel refuse more memory than this, which ends the process.
func limit(most uint64) error {
	debug.SetMemoryLimit(int64(most / 4 * 3))
	// Go reserves far more addresses than it uses, so only what is added from here on counts.
	// RLIMIT_DATA would leave out reserved ones, but then one large piece gets past it.
	text, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return err
	}
	var pages uint64
	if _, err := fmt.Sscan(string(text), &pages); err != nil {
		return err
	}
	most += pages * uint64(os.Getpagesize())
	if err := syscall.Setrlimit(syscall.RLIMIT_AS, &syscall.Rlimit{Cur: most, Max: most}); err != nil {
		return err
	}
	// If the container as a whole runs out of memory, this process goes first and not the
	// server. Where that cannot be set, the limit above still holds.
	_ = os.WriteFile("/proc/self/oom_score_adj", []byte("1000"), 0)
	return nil
}
