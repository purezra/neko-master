package telemetry

import (
	"context"
	"encoding/json"
	"github.com/foru17/neko-master/apps/agent/internal/config"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T, dir, path, data string) string {
	t.Helper()
	full := filepath.Join(dir, path)
	if err := os.MkdirAll(filepath.Dir(full), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	return full
}

func TestDualWANFixture(t *testing.T) {
	root := t.TempDir()
	file := func(path, data string) { fixture(t, root, path, data) }
	file("proc/stat", "cpu  100 0 0 200 0 0 0 0 400")
	file("proc/meminfo", "MemAvailable:   512 kB\nMemTotal: 1024 kB\n")
	file("sys/class/net/pppoe-wan/ifindex", "12")
	file("sys/class/net/pppoe-wan/statistics/rx_bytes", "18446744073709551615")
	file("sys/class/net/pppoe-wan/statistics/tx_bytes", "0")
	file("sys/class/net/wan2/ifindex", "3")
	file("proc/net/dev", "wan2: 123 0 0 0 0 0 0 0 999 0 0 0 0 0 0 0")
	s := sampler{root: root, names: []string{"pppoe-wan", "wan2"}, start: time.Now()}
	p := s.sample(s.start)
	if p.CPU != nil || p.Temp != nil || p.Used != nil || *p.Available != 524288 || len(p.Interfaces) != 2 || p.Interfaces[0].RX != "18446744073709551615" || p.Interfaces[1].TX != "999" {
		t.Fatalf("%+v", p)
	}
	file("proc/stat", "cpu 105 0 0 215 0 0 0 0 900")
	file("sys/class/net/pppoe-wan/ifindex", "13")
	file("sys/class/net/pppoe-wan/statistics/rx_bytes", "1")
	file("sys/class/thermal/thermal_zone0/type", "cpu-thermal")
	file("sys/class/thermal/thermal_zone0/temp", "48500")
	p = s.sample(s.start.Add(5 * time.Second))
	if *p.CPU != 25 || *p.Temp != 48.5 || p.Monotonic != 5000 || p.Interfaces[0].Index != 13 || p.Interfaces[0].RX != "1" {
		t.Fatalf("%+v", p)
	}
	b, _ := json.Marshal(p)
	if !strings.Contains(string(b), `"memoryAvailableBytes":"524288"`) {
		t.Fatal(string(b))
	}
}

func TestDeliveryAndShutdown(t *testing.T) {
	var attempts int
	var first string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/telemetry/report" || r.Header.Get("Authorization") != "Bearer secret" {
			t.Error("unexpected endpoint")
		}
		data, _ := io.ReadAll(r.Body)
		attempts++
		if attempts == 1 {
			first = string(data)
			w.WriteHeader(503)
			return
		}
		if attempts == 2 && first != string(data) {
			t.Error("retry changed")
		}
		if attempts == 3 {
			w.WriteHeader(409)
			io.WriteString(w, `{"code":"revision_changed","bindingRevision":4}`)
			return
		}
		io.WriteString(w, `{"duplicate":false}`)
	}))
	defer server.Close()
	o := Observer{cfg: config.Config{ServerAPIBase: server.URL + "/api", SampleInterval: 5 * time.Second}, local: localConfig{Token: "secret"}, sampler: &sampler{root: t.TempDir(), start: time.Now()}}
	o.revision.Store(3)
	b := report{Revision: 3, Request: nonce()}
	if err := o.send(context.Background(), b); err != nil {
		t.Fatal(err)
	}
	if err := o.send(context.Background(), b); err == nil || o.revision.Load() != 4 {
		t.Error("old revision accepted")
	}
	q := make(chan report, 1)
	b.Samples = []Sample{{Seq: 1}}
	o.enqueue(q, b)
	o.enqueue(q, b)
	if o.dropped.Load() != 1 {
		t.Error("missing overload evidence")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	o.Run(ctx)
	if attempts != 4 {
		t.Fatalf("expected one final delivery, got %d attempts", attempts)
	}
}

func TestConfigAndTargets(t *testing.T) {
	raw := `{"agentId":"test","backendId":1,"interfaces":["wan0"],"bindingRevision":2,"token":"tl_` + strings.Repeat("a", 43) + `"}`
	file := fixture(t, t.TempDir(), "config.json", raw)
	cfg, err := config.Parse([]string{"--mode", "telemetry-only", "--agent-id", "test", "--telemetry-config", file, "--server-url", "https://example.test", "--backend-id", "1"})
	if err != nil || !cfg.TelemetryOnly {
		t.Fatal(err)
	}
	if _, err = load(cfg); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"../proc", "wan0\",\"wan0"} {
		cfg.TelemetryConfig = fixture(t, t.TempDir(), "config.json", strings.Replace(raw, "wan0", bad, 1))
		if _, err = load(cfg); err == nil {
			t.Fatal("accepted invalid interface")
		}
	}
	if (Target{"id", "icmp", "example.test"}).valid() || (Target{"id", "http", "file:///etc"}).valid() {
		t.Error("unauthorized type")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Header().Set("Location", "/next"); w.WriteHeader(302) }))
	defer server.Close()
	p := Target{"health", "http", server.URL}.check(context.Background())
	if p.StatusCode != 302 || p.Result != "unexpected_http" {
		t.Errorf("%+v", p)
	}
}
