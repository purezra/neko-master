package telemetry

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"time"
)

type Target struct {
	ID      string `json:"targetId"`
	Type    string `json:"type"`
	Address string `json:"address"`
}

type Probe struct {
	TargetID   string    `json:"targetId"`
	RunID      string    `json:"runId"`
	ObservedAt time.Time `json:"observedAt"`
	Result     string    `json:"result"`
	TotalMs    int64     `json:"totalMs"`
	StatusCode int       `json:"statusCode,omitempty"`
}

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,64}$`)
var dnsPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$`)

func (t Target) valid() bool {
	if !idPattern.MatchString(t.ID) {
		return false
	}
	if t.Type == "dns" {
		return dnsPattern.MatchString(t.Address)
	}
	u, err := url.Parse(t.Address)
	return t.Type == "http" && err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil
}

// Addresses are read exclusively from the operator-owned local file.
func (t Target) check(ctx context.Context) Probe {
	start := time.Now()
	c, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	p := Probe{TargetID: t.ID, RunID: nonce(), Result: "unknown"}
	if t.Type == "dns" {
		p.Result = "dns_error"
		if hosts, err := net.DefaultResolver.LookupHost(c, t.Address); err == nil && len(hosts) > 0 {
			p.Result = "ok"
		}
	} else {
		client := http.Client{Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: stopRedirect}
		request, err := http.NewRequestWithContext(c, http.MethodGet, t.Address, nil)
		if err == nil {
			p.Result = "connect_error"
			if resp, err := client.Do(request); err == nil {
				resp.Body.Close()
				p.StatusCode = resp.StatusCode
				p.Result = "unexpected_http"
				if resp.StatusCode >= 200 && resp.StatusCode < 300 {
					p.Result = "ok"
				}
			}
		}
	}
	if c.Err() == context.DeadlineExceeded {
		p.Result = "timeout"
	}
	p.ObservedAt = time.Now().UTC()
	p.TotalMs = time.Since(start).Milliseconds()
	return p
}

func runChecks(ctx context.Context, targets []Target, results chan<- Probe) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		for _, target := range targets {
			if ctx.Err() != nil {
				return
			}
			p := target.check(ctx)
			select {
			case results <- p:
			case <-ctx.Done():
				return
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
