package telemetry

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sync/atomic"
	"time"

	"github.com/foru17/neko-master/apps/agent/internal/config"
)

type localConfig struct {
	Token      string   `json:"token"`
	Revision   int64    `json:"bindingRevision"`
	BackendID  int      `json:"backendId"`
	AgentID    string   `json:"agentId"`
	Interfaces []string `json:"interfaces"`
	Targets    []Target `json:"targets"`
}
type report struct {
	Protocol  int      `json:"protocolVersion"`
	BackendID int      `json:"backendId"`
	AgentID   string   `json:"agentId"`
	Revision  int64    `json:"bindingRevision"`
	Session   string   `json:"sessionId"`
	Boot      string   `json:"bootId"`
	Request   string   `json:"requestId"`
	Dropped   uint64   `json:"dropped"`
	Samples   []Sample `json:"samples"`
	Probes    []Probe  `json:"probes,omitempty"`
}
type Observer struct {
	cfg           config.Config
	local         localConfig
	revision      atomic.Int64
	dropped       atomic.Uint64
	session, boot string
	sampler       *sampler
	client        http.Client
	Close         func()
}

func nonce() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func stopRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

func load(cfg config.Config) (localConfig, error) {
	var local localConfig
	u, err := url.Parse(cfg.ServerAPIBase)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return local, errors.New("invalid telemetry server URL")
	}
	raw, err := os.ReadFile(cfg.TelemetryConfig)
	if err != nil {
		return local, err
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err = dec.Decode(&local); err != nil || dec.Decode(&struct{}{}) != io.EOF {
		return local, errors.New("invalid telemetry JSON")
	}
	if !regexp.MustCompile(`^tl_[a-zA-Z0-9_-]{43}$`).MatchString(local.Token) || local.Revision < 1 || local.AgentID != cfg.AgentID || local.BackendID != cfg.BackendID || !idPattern.MatchString(local.AgentID) || len(local.Interfaces) < 1 || len(local.Interfaces) > 8 || len(local.Targets) > 8 {
		return local, errors.New("invalid telemetry binding")
	}
	seen := map[string]bool{}
	pattern := regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]{0,14}$`)
	for _, name := range local.Interfaces {
		if !pattern.MatchString(name) || seen[name] {
			return local, errors.New("invalid or duplicate interface")
		}
		seen[name] = true
	}
	targets := map[string]bool{}
	for _, target := range local.Targets {
		if !target.valid() || targets[target.ID] {
			return local, errors.New("invalid or duplicate local target")
		}
		targets[target.ID] = true
	}
	return local, nil
}

func New(cfg config.Config) (*Observer, error) {
	local, err := load(cfg)
	if err != nil {
		return nil, err
	}
	s, boot, closeAll, err := openSampler(local.Interfaces)
	if err != nil {
		return nil, err
	}
	o := &Observer{cfg: cfg, local: local, sampler: s, session: nonce(), boot: boot, Close: closeAll,
		client: http.Client{Timeout: min(10*time.Second, cfg.RequestTimeout), CheckRedirect: stopRedirect}}
	o.revision.Store(local.Revision)
	return o, nil
}

func (o *Observer) send(ctx context.Context, b report) error {
	body, err := json.Marshal(b)
	if err != nil {
		return err
	}
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Duration(attempt) * time.Second):
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.cfg.ServerAPIBase+"/telemetry/report", bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bearer "+o.local.Token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := o.client.Do(req)
		if err != nil {
			continue
		}
		var ack struct {
			Code            string
			BindingRevision int64
			Duplicate       *bool
		}
		decodeErr := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&ack)
		resp.Body.Close()
		if resp.StatusCode == 200 && decodeErr == nil && ack.Duplicate != nil {
			return nil
		}
		if resp.StatusCode == 409 && ack.Code == "revision_changed" && ack.BindingRevision > b.Revision {
			// Never relabel an old batch. Start a fresh baseline on the next tick.
			o.revision.Store(ack.BindingRevision)
		}
		if resp.StatusCode < 500 && resp.StatusCode != 429 {
			return fmt.Errorf("telemetry rejected, HTTP %d", resp.StatusCode)
		}
	}
	return errors.New("telemetry delivery failed")
}

func (o *Observer) enqueue(q chan report, b report) {
	select {
	case q <- b:
	default:
		o.dropped.Add(uint64(len(b.Samples)))
	}
}

func (o *Observer) Run(ctx context.Context) {
	q := make(chan report, 4)
	delivery, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for b := range q {
			if b.Revision != o.revision.Load() {
				o.dropped.Add(uint64(len(b.Samples)))
				continue
			}
			if err := o.send(delivery, b); err != nil {
				log.Printf("[telemetry] %v", err)
				o.dropped.Add(uint64(len(b.Samples)))
			}
		}
	}()
	results := make(chan Probe, 8)
	checksDone := make(chan struct{})
	if len(o.local.Targets) > 0 {
		go func() { defer close(checksDone); runChecks(ctx, o.local.Targets, results) }()
	} else {
		close(checksDone)
	}
	sampleTick := time.NewTicker(o.cfg.SampleInterval)
	defer sampleTick.Stop()
	flushTick := time.NewTicker(15 * time.Second)
	defer flushTick.Stop()
	var b report
	take := func() {
		revision := o.revision.Load()
		if b.Revision != revision {
			o.dropped.Add(uint64(len(b.Samples)))
			b = report{Protocol: config.AgentProtocolVersion, BackendID: o.cfg.BackendID, AgentID: o.cfg.AgentID,
				Revision: revision, Session: o.session, Boot: o.boot, Request: nonce()}
		}
		b.Samples = append(b.Samples, o.sampler.sample(time.Now()))
	}
	flush := func() {
		if len(b.Samples) == 0 {
			return
		}
		for len(results) > 0 {
			p := <-results
			if !p.ObservedAt.Before(b.Samples[0].At.Add(-15 * time.Second)) {
				b.Probes = append(b.Probes, p)
			}
		}
		b.Dropped = o.dropped.Load()
		o.enqueue(q, b)
		b = report{}
	}
	take()
	for {
		select {
		case <-sampleTick.C:
			take()
		case <-flushTick.C:
			flush()
		case <-ctx.Done():
			flush()
			close(q)
			timer := time.AfterFunc(5*time.Second, cancel)
			<-done
			timer.Stop()
			<-checksDone
			if n := o.dropped.Load(); n != 0 {
				log.Printf("[telemetry] dropped %d samples", n)
			}
			return
		}
	}
}
