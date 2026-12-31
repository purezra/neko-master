//go:build !linux

package telemetry

import "errors"

func openSampler([]string) (*sampler, string, func(), error) {
	return nil, "", nil, errors.New("system telemetry requires Linux")
}
