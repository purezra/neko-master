package telemetry

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type Interface struct {
	Name  string `json:"name"`
	Index uint64 `json:"ifIndex"`
	RX    string `json:"rxBytes"`
	TX    string `json:"txBytes"`
}
type Sample struct {
	Seq        uint64      `json:"seq"`
	At         time.Time   `json:"observedAt"`
	Monotonic  int64       `json:"monotonicMs"`
	Interfaces []Interface `json:"interfaces"`
	CPU        *float64    `json:"cpuBusyPct"`
	Total      *uint64     `json:"memoryTotalBytes,string"`
	Available  *uint64     `json:"memoryAvailableBytes,string"`
	Temp       *float64    `json:"temperatureC"`
	Used       *uint64     `json:"conntrackUsed"`
	Limit      *uint64     `json:"conntrackLimit"`
	Uptime     *float64    `json:"uptimeSeconds"`
}

type sampler struct {
	root        string
	names       []string
	start       time.Time
	seq         uint64
	total, idle uint64
}

func (s *sampler) read(path string) string {
	b, err := os.ReadFile(filepath.Join(s.root, path))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}
func number(v string) *uint64 {
	n, err := strconv.ParseUint(v, 10, 64)
	if err != nil {
		return nil
	}
	return &n
}
func (s *sampler) network(name string) (Interface, error) {
	path := "sys/class/net/" + name + "/"
	index := number(s.read(path + "ifindex"))
	rx, tx := s.read(path+"statistics/rx_bytes"), s.read(path+"statistics/tx_bytes")
	if number(rx) == nil || number(tx) == nil {
		for _, line := range strings.Split(s.read("proc/net/dev"), "\n") {
			key, rest, ok := strings.Cut(line, ":")
			if fields := strings.Fields(rest); ok && strings.TrimSpace(key) == name && len(fields) >= 16 {
				rx, tx = fields[0], fields[8]
				break
			}
		}
	}
	if index == nil || *index == 0 || number(rx) == nil || number(tx) == nil || s.read(path+"ifindex") != strconv.FormatUint(*index, 10) {
		return Interface{}, errors.New("interface unavailable: " + name)
	}
	return Interface{name, *index, rx, tx}, nil
}
func (s *sampler) cpu() *float64 {
	line, _, _ := strings.Cut(s.read("proc/stat"), "\n")
	parts := strings.Fields(line)
	if len(parts) < 5 || parts[0] != "cpu" {
		s.total = 0
		return nil
	}
	var total, idle uint64
	// guest and guest_nice are already included in user and nice.
	for i, v := range parts[1:min(9, len(parts))] {
		n := number(v)
		if n == nil {
			s.total = 0
			return nil
		}
		total += *n
		if i == 3 || i == 4 {
			idle += *n
		}
	}
	last, oldIdle := s.total, s.idle
	s.total, s.idle = total, idle
	if last == 0 || total <= last || idle < oldIdle || idle-oldIdle > total-last {
		return nil
	}
	pct := 100 * (1 - float64(idle-oldIdle)/float64(total-last))
	return &pct
}
func (s *sampler) temperature() *float64 {
	zones, _ := filepath.Glob(filepath.Join(s.root, "sys/class/thermal/thermal_zone*"))
	for _, zone := range zones {
		kind, _ := os.ReadFile(filepath.Join(zone, "type"))
		switch strings.ToLower(strings.TrimSpace(string(kind))) {
		case "cpu-thermal", "cpu_thermal", "soc-thermal", "soc_thermal", "x86_pkg_temp", "cpu", "cpu-thermal-zone":
			raw, _ := os.ReadFile(filepath.Join(zone, "temp"))
			n, err := strconv.Atoi(strings.TrimSpace(string(raw)))
			if err == nil && n >= -100000 && n <= 250000 {
				temp := float64(n) / 1000
				return &temp
			}
		}
	}
	return nil
}
func (s *sampler) sample(now time.Time) Sample {
	s.seq++
	p := Sample{Seq: s.seq, At: now.UTC(), Monotonic: now.Sub(s.start).Milliseconds(), Interfaces: []Interface{},
		CPU: s.cpu(), Temp: s.temperature(), Used: number(s.read("proc/sys/net/netfilter/nf_conntrack_count")), Limit: number(s.read("proc/sys/net/netfilter/nf_conntrack_max"))}
	if p.Limit != nil && *p.Limit == 0 {
		p.Limit = nil
	}
	for _, name := range s.names {
		if link, err := s.network(name); err == nil {
			p.Interfaces = append(p.Interfaces, link)
		}
	}
	for _, line := range strings.Split(s.read("proc/meminfo"), "\n") {
		parts := strings.Fields(line)
		if len(parts) != 3 || parts[2] != "kB" {
			continue
		}
		n := number(parts[1])
		if n == nil || *n > (^uint64(0))/1024 {
			continue
		}
		*n *= 1024
		switch parts[0] {
		case "MemAvailable:":
			p.Available = n
		case "MemTotal:":
			p.Total = n
		}
	}
	if uptime, _, ok := strings.Cut(s.read("proc/uptime"), " "); ok {
		if sec, err := strconv.ParseFloat(uptime, 64); err == nil && sec >= 0 && sec < 1e11 {
			p.Uptime = &sec
		}
	}
	return p
}
