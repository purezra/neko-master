//go:build linux

package telemetry

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

func openSampler(names []string) (*sampler, string, func(), error) {
	s := &sampler{root: "/", names: names, start: time.Now()}
	boot := s.read("proc/sys/kernel/random/boot_id")
	if boot == "" {
		return nil, "", nil, fmt.Errorf("kernel boot identity unavailable")
	}
	var locks []*os.File
	closeAll := func() {
		for _, lock := range locks {
			lock.Close()
		}
	}
	for _, name := range names {
		if _, err := s.network(name); err != nil {
			closeAll()
			return nil, "", nil, err
		}
		f, err := os.OpenFile(filepath.Join(os.TempDir(), "neko-telemetry-"+name+".lock"), os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
		if err != nil {
			closeAll()
			return nil, "", nil, err
		}
		locks = append(locks, f)
		if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
			closeAll()
			return nil, "", nil, fmt.Errorf("interface already owned: %s", name)
		}
	}
	return s, boot, closeAll, nil
}
