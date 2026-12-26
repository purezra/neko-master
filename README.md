<p align="center">
  <img src="./apps/web/public/logo.png" width="200" alt="FlowLens Logo" style="margin-bottom: 16px;">
  <br>
  <b style="font-size: 32px;">观流 · FlowLens</b>
</p>

<p align="center">
  <b>See your network traffic clearly.</b><br>
  <span>Real-time monitoring · Traffic analytics · Connection troubleshooting · Multi-gateway support</span>
</p>

<p align="center">
  <b>English</b> | <a href="./README.zh.md">中文</a> | <a href="./README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/purezra/neko-master/stargazers"><img src="https://img.shields.io/github/stars/purezra/neko-master?style=flat-square&color=yellow" alt="Stars"></a>
  <a href="https://github.com/purezra/neko-master/blob/main/LICENSE"><img src="https://img.shields.io/github/license/purezra/neko-master?style=flat-square&color=green" alt="License"></a>
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js" alt="Node.js 22">
  <a href="https://github.com/purezra/neko-master/actions/workflows/docker-build.yml"><img src="https://img.shields.io/github/actions/workflow/status/purezra/neko-master/docker-build.yml?style=flat-square&label=Docker%20CI" alt="Docker CI"></a>
  <a href="./docs/architecture.en.md"><img src="https://img.shields.io/badge/docs-architecture-0ea5e9?style=flat-square" alt="Architecture Docs"></a>
</p>

> [!IMPORTANT]
> **Disclaimer**
>
> This project is a traffic analysis and visualization tool for local gateway environments.
>
> It does not provide any network access service, proxy subscription, or cross-network connectivity.
> All data is collected from your own network environment.
>
> This project is open-sourced under the MIT License. We assume no responsibility for any consequences resulting from the use of this software. Please use it in compliance with applicable laws and regulations.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/neko-master-overview-light.png" alt="FlowLens Preview (Light 1)" />
    </td>
    <td align="center" width="50%">
      <img src="./assets/neko-master-regions-light.png" alt="FlowLens Preview (Light 2)" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/neko-master-rules-dark.png" alt="FlowLens Preview (Dark 1)" />
    </td>
    <td align="center" width="50%">
      <img src="./assets/neko-master-domains-dark.png" alt="FlowLens Preview (Dark 2)" />
    </td>
  </tr>
</table>

## About FlowLens

**FlowLens (观流)** puts network traffic, connection routes and proxy health into a single view.

FlowLens is maintained by [purezra](https://github.com/purezra) and builds on [Neko Master](https://github.com/foru17/neko-master) by [foru17](https://github.com/foru17). The original project remains credited separately.

It is a lightweight, self-hosted analytics panel for home and edge gateway environments:

- **One panel, many proxy kernels.** Connect directly to Clash / Mihomo (OpenClash, Nikki), sing-box, Surge, and daeuniverse-native dae / Honk gateways — or deploy the Go agent for remote ones.
- **Runs where it is always on.** A NAS, an ARM single-board computer (LubanCat, Raspberry Pi), or an x86 mini PC. Docker images are built for both `linux/amd64` and `linux/arm64`.
- **Built for the LAN.** It polls the controllers of your routers over the local network, keeps everything in SQLite by default, and can move long-term traffic facts to optional ClickHouse.

## ✨ Highlights

- **Proxy kernel auto-detection** — type a router IP (or full URL) and let FlowLens probe the common controller ports (`9527` for Honk / dae, `9090` / `9091` for Clash / Mihomo / OpenClash / Nikki / sing-box, `6171` for Surge). It reports the detected engine and version, and tells you when credentials or first-time Doona setup are still required.
- **daeuniverse-native support** — first-class backends for **dae** and **Honk** through the Doona `/api/v1` API, including read-only connection diagnostics, Honk outbound counters, subscription quota snapshots, and a provider × policy-group usage history with attribution and coverage tracking.
- **Multi-backend diagnostics** — when more than one router is selected, watch live connections across all of them, filter by router / device / policy group, group by device or policy, choose a 0.5 s / 1 s / 2 s refresh cadence, and merge airport quota snapshots across routers that share the same subscriptions.
- **Connection troubleshooting** — inspect recent connections with their hit rules and actual policy chains, run node latency tests, switch nodes in selector groups, and disconnect individual connections (writes are limited to Clash-compatible / sing-box gateways; dae / Honk are read-only).
- **Airport usage trend** — remaining / used curves per subscription with clickable day segments that attribute consumption to domains and devices.
- **Gateway error logs** — the collector subscribes to the mihomo `/logs` stream itself, keeps history even after `/tmp/openclash.log` rotates, and exports JSON / Markdown reports.
- **Eight color palettes** — four light and four dark themes plus system-follow, a seven-entry navigation, PWA install, and Chinese / English UI.

## 📋 Table of Contents

- [About FlowLens](#about-flowlens)
- [Highlights](#-highlights)
- [Features](#-features)
- [Supported Gateways](#supported-gateways)
- [Interface Tour](#-interface-tour)
- [Deep Dives](#-deep-dives)
- [Quick Start](#-quick-start)
- [First Use](#-first-use)
- [Agent Deployment](#-agent-deployment)
- [Configuration](#-configuration)
- [Reverse Proxy & Tunnel](#-reverse-proxy--tunnel)
- [ClickHouse (Optional)](#-clickhouse-optional)
- [Authentication & Security](#-authentication--security)
- [Data, Retention & Backup](#-data-retention--backup)
- [Port Conflict Resolution](#-port-conflict-resolution)
- [FAQ](#-faq)
- [Architecture Guide](#-architecture-guide)
- [Feedback & Issues](#-feedback--issues)
- [Project Structure](#-project-structure)
- [Tech Stack](#-tech-stack)
- [Contributing](#-contributing)
- [License](#-license)

## ✨ Features

Every view shares the same backend selector and time range, so switching views never re-scopes what you are looking at.

| Area | What it does |
| --- | --- |
| 📊 **Overview** | Real-time up/down throughput and live speed, traffic trend chart with a traffic / speed toggle, and Top domains / proxies / regions — open any row (or press Enter) for its daily history or detail view |
| 🔍 **Compare** | Today vs yesterday, this week vs last week, or a custom period vs the preceding period, plus the airport usage trend and device / domain comparison dialogs |
| 🌐 **Flow** | Traffic by domain (with associated IPs), by IP (ASN + geolocation) and by region on a world map; all three keep the same scope |
| 📱 **Devices** | Per-device totals, editable display names and groups, device ⇄ domain ⇄ rule drilldowns, and a daily trend per device |
| 🛣️ **Routing** | Rule-side aggregation by top-level policy group (multi-hop chains collapse into the last hop) and proxy-side aggregation by full `proxy.chain`, plus the interactive rule-chain DAG |
| ❤️ **Gateway** | Health trend across all backends, connection diagnostics (single backend or aggregated multi-backend), Honk outbound stats, and the error log with JSON / Markdown export |
| 🧩 **Backends** | Clash / Mihomo, sing-box, Surge, dae and Honk direct backends plus Agent mode; kernel auto-detection; live and recorded version info; per-backend data isolation |
| 💾 **Export** | JSON / CSV / XLSX export for every entity, with scope selection, paging, per-device sheets and export history |
| 🗄️ **Storage** | SQLite by default; optional ClickHouse for long retention, with dual-write and automatic read routing |
| 🔐 **Access** | Token authentication, fixed cookie secret, per-backend isolation and a read-only showcase mode |
| 🌙 **Everyday** | PWA install, 8 color palettes (4 light / 4 dark) plus system-follow, and Chinese + English UI |

## Supported Gateways

| Gateway / Kernel | Backend type | How it connects | What FlowLens gets |
| --- | --- | --- | --- |
| Clash / Mihomo (OpenClash, Nikki) | `Clash / Mihomo` | WebSocket + REST (typically port `9090`) | Real-time traffic, rules / proxies, provider snapshots, gateway error log stream, connection diagnostics with node switching, latency tests and disconnect |
| sing-box | `sing-box` | Clash-compatible API (typically port `9090`) | Traffic, rules / proxies, connection diagnostics |
| Surge v5+ | `Surge` | HTTP API polling (typically port `6171`, `x-key` auth, ~2 s refresh) | Traffic, rules, proxies; gateway error log; direct diagnostics are not available |
| dae (Doona) | `dae / Doona` | daeuniverse native `/api/v1` (typically port `9527`) | Userspace TCP traffic, connections, read-only diagnostics |
| Honk (Doona) | `Honk / Doona` | daeuniverse native `/api/v1` (typically port `9527`) | Userspace TCP + UDP traffic, connections, read-only diagnostics, Honk outbound counters, subscription quota snapshots and provider × policy-group usage history |
| Agent (remote gateway) | `Clash / Mihomo` or `Surge` | Go probe runs near the gateway and reports to the panel over HTTP | Traffic, rules, proxies from remote or unreachable gateways; local diagnostics and Honk usage are not available |

> **Coverage notes**: Honk counts userspace TCP and UDP connections — kernel-bypass traffic and connections that end inside a sampling interval may be missed. dae counts userspace TCP connections; UDP and kernel-bypassed traffic are not included in device, domain and node traffic. The gateway error log stream currently comes from mihomo-compatible controllers.

## 🧭 Interface Tour

Seven entries in the sidebar:

| Entry | Sub-views | Notes |
| --- | --- | --- |
| **Overview** | — | Realtime cards, trend, Top lists |
| **Compare** | Ranges · Airport usage | Baseline comparison and the subscription curves |
| **Flow** | Domains · IP · Regions | Regions keeps the map visible at all times |
| **Devices** | — | Device list, names & groups, drilldowns |
| **Routing** | Rules · Proxies | Rule and proxy numbers are two different aggregations and are never summed |
| **Gateway** | Health · Diagnostics · Error logs | Health spans all backends; diagnostics and error logs cover the selected backend (diagnostics becomes an aggregated multi-backend view when several backends are selected) |
| **Export** | — | Reuses the query scope of the other views |

## 📚 Deep Dives

- [Airport usage trend](./docs/features/airport-usage.md) — sampling model, attribution rules, why curves break (Chinese)
- [Gateway error logs](./docs/features/gateway-logs.md) — log format, aggregation, export report (Chinese)
- [Architecture](./docs/architecture.en.md) — collection, aggregation, ClickHouse, realtime push
- [Docs index](./docs/README.md) — every document in this repo

## 🚀 Quick Start

### Where to run it

FlowLens is a long-running service that must reach your routers' controllers over the LAN and write to persistent storage:

- **NAS** (Synology, QNAP, Unraid, fnOS) — the best fit: always on, plenty of disk for SQLite / ClickHouse, simple backups, Docker support.
- **ARM single-board computer** (LubanCat, Raspberry Pi) — perfect for one to three routers with SQLite. Keep the data directory on a USB SSD / HDD rather than an SD card or eMMC, and back up `stats.db`.
- **x86 mini PC / soft router** — small footprint; fine to co-locate with other home services. Prefer running only the Go agent on the router OS itself.
- **VPS / remote server** — possible for centralized management, but the panel cannot reach LAN controllers directly; use Agent mode and enable authentication.
- **Not recommended**: running the full panel on the router itself, or on a machine that sleeps.

### Option 1: Docker Compose (recommended)

```bash
git clone https://github.com/purezra/neko-master.git
cd neko-master

# 1. Configure ports and COOKIE_SECRET (generate one with: openssl rand -hex 32)
cp .env.example .env

# 2. Build the image locally and start
docker compose up -d --build
```

Open <http://localhost:3000>.

> To use the prebuilt release candidate, set `FLOWLENS_IMAGE=ghcr.io/purezra/neko-master:1.6.0-rc.1` in `.env` and run `docker compose up -d --no-build`. Both AMD64 and ARM64 are supported. Offline archives are available from [Releases](https://github.com/purezra/neko-master/releases) for use with `docker load -i <archive.tar.gz>`.
>
> The bundled `docker-compose.yml` maps `3000/3001/3002` and includes ClickHouse behind the `clickhouse` profile (off by default).

### Option 2: Docker Run

```bash
git clone https://github.com/purezra/neko-master.git
cd neko-master
docker build -t neko-master:latest .

# Generate a fixed cookie secret first (for session persistence)
export COOKIE_SECRET="$(openssl rand -hex 32)"

# Minimal (only 3000 exposed)
docker run -d \
  --name neko-master \
  -p 3000:3000 \
  -v "$(pwd)/data:/app/data" \
  -e COOKIE_SECRET="$COOKIE_SECRET" \
  --restart unless-stopped \
  neko-master:latest

# Real-time WS (for direct WS access or reverse-proxy forwarding)
docker run -d \
  --name neko-master \
  -p 3000:3000 \
  -p 3002:3002 \
  -v "$(pwd)/data:/app/data" \
  -e COOKIE_SECRET="$COOKIE_SECRET" \
  --restart unless-stopped \
  neko-master:latest
```

Open <http://localhost:3000>.

> The frontend uses same-origin `/api` by default, so port 3001 is usually not required externally. If WS is not routed, realtime updates fall back to ~5 s HTTP polling.

### Option 3: Source Code

Requires Node.js 22 and pnpm 9.

```bash
# 1. Clone the repository
git clone https://github.com/purezra/neko-master.git
cd neko-master

# 2. Install dependencies
pnpm install

# 3. Prepare collector env (source mode reads apps/collector/.env)
cp apps/collector/.env.example apps/collector/.env

# 4. Start development services
pnpm dev
```

Open <http://localhost:3000>.

For a production deployment from source, build everything first and start the processes separately:

```bash
pnpm --filter @neko-master/shared build
pnpm --filter @neko-master/collector build
pnpm --filter @neko-master/web build

pnpm --filter @neko-master/collector start   # 3001 API + 3002 WS
pnpm --filter @neko-master/web start         # 3000 Web UI
```

> In source mode the collector listens on `3001/3002` and web listens on `3000` by default. If you changed `API_PORT`, set `API_URL` accordingly (for example `API_URL=http://localhost:4001`) so the web `/api` rewrite targets the correct API. `apps/collector/.env.local` takes precedence over `apps/collector/.env`. After pulling this fork, rebuild both apps and restart the collector and web processes.

## 📖 First Use

![First Use](./assets/neko-master-setup.png)

### Step 1 — open the dashboard

Open <http://localhost:3000>. The **Gateway Configuration** dialog appears on first visit.

### Step 2 — add a gateway

You can add a gateway in direct mode or let FlowLens detect it:

1. Click **Add Backend**.
2. **Auto-detect**: enter a router IP (for example `192.168.1.1`) or a full address, then click auto-detect. FlowLens probes the common ports and lists what it finds:
   - `9527` — Honk / dae (Doona native API)
   - `9090`, `9091` — Clash / Mihomo (OpenClash, Nikki) / sing-box
   - `6171` — Surge
3. Pick the detected kernel. If the dialog reports that credentials are required, fill in the token and test again. If it reports that Doona setup is required, initialize the admin account in Doona first.
4. **Manual** entry works the same way: choose the type, host, port and token.

| Gateway | Settings to enable | Token format |
| --- | --- | --- |
| OpenClash / Nikki / Mihomo | External control on port `9090` (default) | Controller `secret` (leave empty if unset) |
| sing-box | Clash-compatible API (usually `9090`) | API secret if configured |
| Surge v5+ | `http-api` (for example `0.0.0.0:6171`), optional `http-api-web-dashboard` | HTTP API password (`x-key`) |
| dae / Honk (Doona) | Doona's dae / Honk API on port `9527`; initialize the Doona admin first | Doona `username:password`, or a Honk / dae API token |

> The backend list also shows **version info**: the live engine version returned by the gateway API (`/api/v1/version` for Honk / dae, `/version` for Clash / Mihomo / sing-box), plus recorded package versions from `BACKEND_RECORDED_VERSIONS` for components the controller API does not expose (for example Nikki or OpenClash packages installed on OpenWrt).

### Surge HTTP API example

Enable the HTTP remote API in your Surge configuration:

```ini
[General]
http-api = 0.0.0.0:6171
http-api-tls = false
http-api-web-dashboard = true
```

Then add a **Surge** backend with the router IP, API port and password.

> Surge uses HTTP polling (~2 s refresh) instead of a WebSocket stream and does not support direct connection diagnostics.

## 🤖 Agent Deployment

Use **Agent mode** when you want one centralized FlowLens service and multiple remote devices (OpenWrt, Linux, macOS) collecting local gateway data. The agent runs near the gateway, pulls data, and reports to the panel — the panel never connects to the gateway directly.

Supported agent gateway types: **Clash / Mihomo** (WebSocket real-time) and **Surge v5+** (HTTP polling).

### Quick install (UI-generated command)

1. In the dashboard, go to **Settings → Backends**, add a backend and choose **Agent** mode, then select the gateway type.
2. Click **View Agent Script** and copy the one-line install command, then run it on the target host:

```bash
# Clash / Mihomo gateway example
curl -fsSL https://raw.githubusercontent.com/foru17/neko-master/main/apps/agent/install.sh \
  | env NEKO_SERVER='http://your-panel:3000' \
        NEKO_BACKEND_ID='1' \
        NEKO_BACKEND_TOKEN='ag_xxx' \
        NEKO_GATEWAY_TYPE='clash' \
        NEKO_GATEWAY_URL='http://127.0.0.1:9090' \
        sh

# Surge gateway example
curl -fsSL https://raw.githubusercontent.com/foru17/neko-master/main/apps/agent/install.sh \
  | env NEKO_SERVER='http://your-panel:3000' \
        NEKO_BACKEND_ID='2' \
        NEKO_BACKEND_TOKEN='ag_yyy' \
        NEKO_GATEWAY_TYPE='surge' \
        NEKO_GATEWAY_URL='http://127.0.0.1:6171' \
        sh
```

After install, manage instances with `nekoagent`:

```bash
nekoagent list               # list all instances
nekoagent status <instance>  # check running state
nekoagent logs <instance>    # tail live logs
nekoagent restart <instance> # restart
nekoagent upgrade            # global upgrade (CLI + binary)
```

> The script auto-detects an existing installation — if `neko-agent` is already present, it only adds the new instance without re-downloading. Multiple instances can run on the same host (different `NEKO_INSTANCE_NAME`), each pointing to a different gateway. Agent binaries are distributed from the upstream project's `agent-v*` GitHub releases.

### Agent documentation

- [Overview](./docs/agent/overview.en.md): architecture, Direct vs Agent comparison, security model
- [Quick Start](./docs/agent/quick-start.en.md): end-to-end setup from UI to running agent
- [Install Guide](./docs/agent/install.en.md): install methods, systemd / launchd / OpenWrt autostart
- [Configuration](./docs/agent/config.en.md): full flag and env variable reference
- [Release Flow](./docs/agent/release.en.md): versioning and compatibility policy
- [Troubleshooting](./docs/agent/troubleshooting.en.md): common errors and fixes

## ⚙️ Configuration

### Ports

| Port | Purpose | External required | Description |
| :--: | :---: | :---: | --- |
| 3000 | Web UI | ✅ | Frontend entry point |
| 3001 | API | Optional | The frontend uses same-origin `/api` by default; usually no public exposure is needed (mapped by the bundled Compose file) |
| 3002 | WebSocket | Optional | Real-time push endpoint; recommended for reverse proxy / tunnel forwarding (mapped by the bundled Compose file) |

### Environment Variables

Deployment variables:

| Variable | Default | Purpose | When to set |
| :-- | :-- | :-- | :-- |
| `WEB_PORT` | `3000` | Web listen port (inside container) | Usually unchanged |
| `API_PORT` | `3001` | API listen port (inside container) | Usually unchanged |
| `COLLECTOR_WS_PORT` | `3002` | WS listen port (inside container) | Usually unchanged |
| `DB_PATH` | `/app/data/stats.db` | SQLite data path | Custom data path |
| `WEB_EXTERNAL_PORT` | `3000` | External web port mapping in `docker-compose.yml` | External web port changed |
| `API_EXTERNAL_PORT` | `3001` | External API port mapping in `docker-compose.yml` | Direct external API access needed |
| `WS_EXTERNAL_PORT` | `3002` | External WS port mapping in `docker-compose.yml`; also used for direct WS port inference | Direct WS access without proxy and external WS port changed |
| `NEXT_PUBLIC_API_URL` | empty | Override frontend API base URL (e.g. `https://api.example.com`) | API is not same-origin `/api` |
| `NEXT_PUBLIC_WS_URL` | empty | Override frontend WS URL (absolute URL or `/custom_ws`) | Custom WS path / domain |
| `NEXT_PUBLIC_WS_PORT` | `3002` | WS direct-connection fallback port (**build-time only — no runtime effect in prebuilt images**; use `WS_EXTERNAL_PORT` instead) | Only for custom source builds |
| `API_URL` | `http://localhost:3001` | Next.js `/api` rewrite target (mainly source / custom builds) | API listen address changed |
| `COOKIE_SECRET` | auto-generated | Cookie signing secret; if not fixed, sessions can be invalidated after restart when the data dir is not persisted | Strongly recommended in production |
| `CORS_ORIGIN` | empty | Comma-separated allowed origins for cross-origin credentialed requests. Empty rejects all cross-origin requests; same-origin deployments need nothing | Dashboard and collector are served from different origins |
| `AGENT_HEARTBEAT_TIMEOUT_MS` | `90000` | How long (ms, minimum `15000`) an agent may go without a heartbeat/report before it is shown offline | Agents flap online/offline on slow links |
| `LOG_LEVEL` | `info` | Collector log level: `error`, `warn`, `info`, or `debug`; `console.error` is always emitted | Reduce collector log volume or enable debug output |
| `BACKEND_TLS_INSECURE` | empty | Set to `1` to skip TLS certificate verification for gateway APIs only (Surge `http-api-tls`, mihomo `external-controller-tls` with self-signed certs) | Gateway uses HTTPS with a self-signed / IP-mismatched certificate |
| `BACKEND_RECORDED_VERSIONS` | empty | JSON map of extra component versions per backend, keyed by `type@api-root-url` (see `.env.example`) | Record installed packages (Nikki, OpenClash, …) the controller API does not report |
| `GEOIP_LOOKUP_PROVIDER` | `online` | IP geolocation source (`online` / `local`) | Default to local MMDB lookup |
| `GEOIP_ONLINE_API_URL` | `https://api.ipinfo.es/ipinfo` | Online IP geolocation API endpoint (must be compatible with the response schema) | Set only when you deploy a compatible endpoint |
| `FORCE_ACCESS_CONTROL_OFF` | `false` | Force disable access control (emergency recovery) | Temporary use only when the token is lost |
| `SHOWCASE_SITE_MODE` | `false` | Read-only showcase mode (blocks sensitive write operations) | Public demo sites only |

Advanced tuning variables (optional):

| Variable | Default | Description |
| :-- | :-- | :-- |
| `FLUSH_INTERVAL_MS` | `30000` | Buffer flush interval for collector writes |
| `FLUSH_MAX_BUFFER_SIZE` | `5000` | Max buffer entries before early flush |
| `REALTIME_MAX_MINUTES` | `180` | Realtime in-memory window size (minutes) |
| `SURGE_POLICY_SYNC_INTERVAL_MS` | `600000` | Surge policy sync interval |
| `GATEWAY_POLL_INTERVAL_MS` | `1000` | Polling interval for gateways that use HTTP polling (Surge, agents) |
| `HONK_USAGE_POLL_MS` | `10000` | Background sampling interval for Honk subscriptions / outbound counters |
| `HONK_USAGE_MIN_INTERVAL_MS` | `1000` | Minimum interval between Honk usage samples |
| `WS_HEARTBEAT_INTERVAL_MS` | `10000` | Gateway WS ping / liveness check cadence |
| `WS_HEARTBEAT_TIMEOUT_MS` | `30000` | Silence timeout before a gateway WS connection is restarted |
| `WS_MAX_RECONNECT_INTERVAL_MS` | `60000` | Maximum exponential-backoff reconnect delay |
| `DB_RANGE_QUERY_CACHE_TTL_MS` | `8000` | Range-query cache TTL |
| `DB_HISTORICAL_QUERY_CACHE_TTL_MS` | `300000` | Historical-query cache TTL |
| `DB_RANGE_QUERY_CACHE_MAX_ENTRIES` | `1024` | Max range-query cache entries |
| `DB_RANGE_QUERY_CACHE_DISABLED` | empty | Set `1` to disable the range-query cache |
| `DEBUG_SURGE` | `false` | Enable Surge collector debug logs (`true`) |

### API / WS resolution priority

1. API client base: `runtime-config.API_URL` → `NEXT_PUBLIC_API_URL` → same-origin `/api`
2. `/api` server-side rewrite target: `API_URL` (default `http://localhost:3001`, applied in Next.js rewrites)
3. WS URL: `runtime-config.WS_URL` → `NEXT_PUBLIC_WS_URL` → auto candidates (when `runtime-config.WS_PORT` is set, the direct port is preferred; otherwise `/_cm_ws` is tried first)
4. WS port: `runtime-config.WS_PORT` (from `WS_EXTERNAL_PORT`) → `NEXT_PUBLIC_WS_PORT` → `3002`
5. In normal deployments, `NEXT_PUBLIC_WS_URL` is usually unnecessary unless you use a custom WS path or domain

### Production environment baseline (recommended)

```env
NODE_ENV=production
DB_PATH=/app/data/stats.db
COOKIE_SECRET=<at least 32-byte random string>

# Optional: default to local MMDB lookup
# GEOIP_LOOKUP_PROVIDER=local

# Keep false in normal operation
# FORCE_ACCESS_CONTROL_OFF=false
```

Generate the cookie secret with `openssl rand -hex 32`. Also:

1. Mount persistent storage (`./data:/app/data`) to avoid data loss.
2. For local MMDB lookup, mount `./geoip:/app/data/geoip:ro` and switch the source in **Settings → Preferences → IP Lookup Source**. Required files: `GeoLite2-City.mmdb` (required), `GeoLite2-ASN.mmdb` (required), `GeoLite2-Country.mmdb` (optional). Recommended source: <https://github.com/P3TERX/GeoLite.mmdb>.
3. Set `WS_EXTERNAL_PORT` if you use direct WS access on a non-default external port.

## 🌐 Reverse Proxy & Tunnel

Recommended approach: keep Web and WS under the same domain, with path routing: `/` → `3000`, `/_cm_ws` → `3002`.

### Nginx standard example

```nginx
server {
  listen 443 ssl http2;
  server_name flowlens.example.com;

  location / {
    proxy_pass http://<flowlens-host>:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location ^~ /_cm_ws {
    proxy_pass http://<flowlens-host>:3002;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 86400;
    proxy_send_timeout 86400;
    proxy_buffering off;
  }
}
```

### Cloudflare Tunnel standard example

`~/.cloudflared/config.yml`:

```yaml
tunnel: <your-tunnel-name-or-id>
credentials-file: /path/to/<credentials>.json

ingress:
  - hostname: flowlens.example.com
    path: /_cm_ws*
    service: http://localhost:3002
  - hostname: flowlens.example.com
    path: /*
    service: http://localhost:3000
  - service: http_status:404
```

For Zero Trust dashboard-managed routes (token mode), configure the same two routes and keep `/_cm_ws*` above `/*`.

> Key notes: do not use `ws` (without a leading slash) as the WS path — it can overmatch `/_next/static/...` and cause `426 Upgrade Required`. The WS route must be above the catch-all `/*`. Mapping only `3000` still works, but realtime falls back to HTTP polling (~5 s). `beacon.min.js` failures are unrelated to app API / WS data flow. No extra `/api` reverse-proxy rule is needed in most setups; the app handles internal forwarding to `3001`.

## 🗄️ ClickHouse (Optional)

SQLite is FlowLens's default storage engine and works well for most users. Consider enabling ClickHouse if you need:

- Very large datasets (hundreds of thousands of domain / IP entries)
- Fast aggregation queries over long time ranges (≥ 7 days)
- Separation of historical stats from configuration / metadata storage

> ClickHouse is entirely optional. SQLite remains the configuration and metadata store regardless of whether ClickHouse is enabled.

### How it works

When ClickHouse is enabled, the system enters **dual-write mode**:

```
BatchBuffer.flush()
    │
    ├──→ SQLite (config / metadata, always written)
    └──→ ClickHouse (stats traffic data, dual-write)
           └── Buffer tables → SummingMergeTree async merge
```

Read source is controlled by `STATS_QUERY_SOURCE` (default: `sqlite`). After `CH_UNHEALTHY_THRESHOLD` consecutive write failures, the system automatically marks ClickHouse as unhealthy and resumes SQLite writes — even with `CH_ONLY_MODE=1` — then re-marks it healthy once it recovers.

### Enable ClickHouse with Docker Compose

The bundled `docker-compose.yml` includes a ClickHouse service behind `profiles: [clickhouse]`:

```bash
# 1. Start ClickHouse alongside FlowLens
docker compose --profile clickhouse up -d

# 2. Add these to .env and restart:
# CH_ENABLED=1
# CH_WRITE_ENABLED=1
# STATS_QUERY_SOURCE=auto   # sqlite (default) / auto (smart routing) / clickhouse (force)
```

ClickHouse data is persisted to `./data/clickhouse`, separate from the main app data directory. The default connection settings match the bundled Compose file:

```env
CH_HOST=clickhouse
CH_PORT=8123
CH_DATABASE=neko_master
CH_USER=neko
CH_PASSWORD=neko_master
```

### ClickHouse environment variables

| Variable | Default | Description |
| :-- | :-- | :-- |
| `CH_ENABLED` | `0` | Enable ClickHouse connection (`1` to enable) |
| `CH_WRITE_ENABLED` | `0` | Enable dual-write (requires `CH_ENABLED=1`) |
| `CH_ONLY_MODE` | `0` | When CH is healthy, skip SQLite stats writes (CH-only mode) |
| `CH_HOST` | `clickhouse` | ClickHouse host address |
| `CH_PORT` | `8123` | ClickHouse HTTP port |
| `CH_DATABASE` | `neko_master` | Database name |
| `CH_USER` | `neko` | Username |
| `CH_PASSWORD` | `neko_master` | Password |
| `CH_SECURE` | `0` | Use HTTPS connection |
| `CH_REQUIRED` | `0` | Refuse to start if CH is unavailable |
| `CH_AUTO_CREATE_TABLES` | `1` | Auto-create tables on first start |
| `CH_WRITE_MAX_PENDING_BATCHES` | `200` | Max pending write batches |
| `CH_UNHEALTHY_THRESHOLD` | `5` | Consecutive failures before marking unhealthy (auto-fallback to SQLite) |
| `STATS_QUERY_SOURCE` | `sqlite` | Read source: `sqlite` / `auto` / `clickhouse` |
| `CH_COMPARE_ENABLED` | `0` | Enable SQLite ↔ ClickHouse consistency check |
| `CH_EXTERNAL_HTTP_PORT` | `8123` | ClickHouse HTTP external port (Compose mapping) |
| `CH_EXTERNAL_NATIVE_PORT` | `9000` | ClickHouse Native external port (Compose mapping) |

### Migration path for existing users

Upgrading from SQLite-only? Your SQLite file (`./data/stats.db`) is fully preserved. Recommended steps:

1. **Dual-write (observation)** — `CH_ENABLED=1`, `CH_WRITE_ENABLED=1`, `STATS_QUERY_SOURCE=sqlite`. Watch `[ClickHouse Writer]` logs to confirm writes.
2. **Switch reads** — `STATS_QUERY_SOURCE=auto` (smart routing) or `clickhouse` (force).
3. **Migrate history (optional)**

```bash
# Standard migration (truncate CH then re-import, with consistency check)
./scripts/ch-migrate-docker.sh

# Append mode (keep existing CH data, incremental import)
./scripts/ch-migrate-docker.sh --append

# Specific time window
./scripts/ch-migrate-docker.sh --from 2026-02-01T00:00:00Z --to 2026-02-20T00:00:00Z
```

4. **CH-only mode (optional)** — once stable, set `CH_ONLY_MODE=1`. Even then, ClickHouse failures automatically fall back to SQLite writes.

To revert to SQLite-only:

```env
CH_ENABLED=0
CH_WRITE_ENABLED=0
CH_ONLY_MODE=0
STATS_QUERY_SOURCE=sqlite
```

Restart and everything returns to pure SQLite mode. Historical data remains intact.

## 🔐 Authentication & Security

FlowLens supports access authentication to protect dashboard data.

1. Set a fixed `COOKIE_SECRET` (otherwise sessions may be invalidated after restart).
2. Do not keep `FORCE_ACCESS_CONTROL_OFF=true` enabled in normal operation.
3. Use `SHOWCASE_SITE_MODE=true` only for public demo environments (write operations are restricted).

### Enable / disable authentication

1. Open the dashboard and click **Settings** in the lower-left sidebar.
2. Go to the **Security** tab.
3. Enable / disable access control and set your token.

### Forgot token (emergency reset)

Temporarily set `FORCE_ACCESS_CONTROL_OFF=true` (Docker Compose: add it under `environment:` in `docker-compose.yml`; docker run: pass `-e FORCE_ACCESS_CONTROL_OFF=true`), restart, reset the token in **Settings → Security**, then remove the variable immediately and restart again.

## 💾 Data, Retention & Backup

- Container data lives in `/app/data`. Mount it to the host (`./data:/app/data`) to persist `stats.db` and the auto-generated cookie secret.
- Retention is configured in the dashboard under **Settings → Preferences → Data retention** (preset profiles or custom day counts for each stats table). Gateway error log retention is a separate setting (default 7 days, 1–30 days).
- **Backup**:

```bash
cp -r ./data ./data-backup-$(date +%Y%m%d)
```

- **Restore**:

```bash
docker compose down
cp -r ./data-backup-YYYYMMDD/. ./data/
docker compose up -d
```

## 🔧 Port Conflict Resolution

If you see a "port already in use" error:

### Solution 1: Use the `.env` file

Create / edit `.env` next to `docker-compose.yml`:

```env
WEB_EXTERNAL_PORT=8080    # Web UI port
API_EXTERNAL_PORT=8081    # API port
WS_EXTERNAL_PORT=8082     # External WS port (only needed for direct WS access)
COOKIE_SECRET=your-long-random-secret
```

Then restart:

```bash
docker compose down
docker compose up -d
```

Now access <http://localhost:8080>.

### Solution 2: Modify `docker-compose.yml` directly

```yaml
ports:
  - "8080:3000" # External 8080 → Internal 3000
  - "8082:3002" # External 8082 → Internal 3002 (for proxy/tunnel WS forwarding)
```

> If you use direct WS access (no reverse proxy) and the external WS port is not `3002`, set `WS_EXTERNAL_PORT=<external-ws-port>`.

## ❓ FAQ

### Q: Can I run normally with only `3000:3000` exposed?

**A:** Yes. Core features still work. If WS is not routed, the app automatically falls back to ~5 s HTTP polling. For the full realtime experience, route `/_cm_ws` to `3002`.

### Q: Where is the best place to run the panel?

**A:** On an always-on machine in the same LAN as your routers — a NAS (Docker) is the most convenient, followed by an ARM SBC (LubanCat, Raspberry Pi) or an x86 mini PC. Avoid running the full panel on the router itself; deploy the Go agent there if needed. Use a real disk (SSD/HDD) for `stats.db` rather than SD cards or eMMC, and back it up regularly. Move to NAS / x86 plus optional ClickHouse when you need months of retention or many backends.

### Q: Port conflict or inaccessible after port changes?

**A:** Create / update `.env` (`WEB_EXTERNAL_PORT`, `API_EXTERNAL_PORT`, `WS_EXTERNAL_PORT`) and restart with `docker compose down && docker compose up -d`.

### Q: Why does login / session disappear after restart?

**A:** Usually because `COOKIE_SECRET` is not fixed or the data directory is not persisted. Set a fixed `COOKIE_SECRET` and mount `./data:/app/data`.

### Q: Which files are required for local MMDB lookup?

**A:** Create `./geoip` next to `docker-compose.yml` and place `GeoLite2-City.mmdb` (required), `GeoLite2-ASN.mmdb` (required), `GeoLite2-Country.mmdb` (optional). Recommended source: <https://github.com/P3TERX/GeoLite.mmdb>. Keep the mount `./geoip:/app/data/geoip:ro`.

### Q: Auto-detect found nothing — what should I check?

**A:** Make sure the router is reachable from the panel host and that the proxy kernel's controller API is enabled. Auto-detect probes `9527` (Honk / dae), `9090` / `9091` (Clash / Mihomo / sing-box) and `6171` (Surge); if your kernel listens elsewhere, enter the full address with its port. For Honk / dae, initialize the Doona admin first if the dialog says setup is required.

### Q: Failed to connect OpenClash / gateway?

**A:** Check that external control is enabled on the gateway, the host / port are correct, the token / secret matches, and the container can reach the gateway over the network. If the gateway uses HTTPS with a self-signed certificate (Surge `http-api-tls`, mihomo `external-controller-tls`), set `BACKEND_TLS_INSECURE=1`.

### Q: How to backup and restore data?

**A:** Back up `./data` (see [Data, Retention & Backup](#-data-retention--backup)).

## 🏗️ Architecture Guide

Read in this order to understand the system design:

1. **System Architecture**: end-to-end layering and module responsibilities → [docs/architecture.en.md](./docs/architecture.en.md)
2. **Data Flow**: Clash / Mihomo, sing-box, Surge, dae / Honk and Agent collection pipelines
3. **Data Model & Storage**: SQLite schema, ClickHouse Buffer tables, retention policy
4. **Realtime Channel**: `RealtimeStore` merge strategy and WS push
5. **ClickHouse Module**: dual-write architecture, health fallback, read routing

Full documentation index: [docs/README.md](./docs/README.md)

## 🤝 Feedback & Issues

This project uses GitHub Issue templates (Bug / Feature / Support). Please include at least:

1. Deployment method (Docker Compose / Docker Run / Source)
2. Version info (image tag or commit)
3. Key env vars (masked, e.g. `COOKIE_SECRET=***`)
4. Reproduction steps and expected vs actual behavior
5. Key logs (`docker logs`, browser console, network errors)

## 📁 Project Structure

```
flowlens/
├── docker-compose.yml      # Docker Compose config (builds locally)
├── Dockerfile              # Docker image build
├── .env.example            # Environment template
├── setup.sh                # Setup helper script
├── docker-start.sh         # Docker container startup script
├── start.sh                # Source code dev startup script
├── docs/                   # Documentation (see docs/README.md)
│   ├── README.md           # Documentation index (English default)
│   ├── README.zh.md        # Documentation index (Chinese)
│   ├── architecture.md     # System architecture (Chinese)
│   ├── architecture.en.md  # System architecture (English)
│   ├── features/           # Feature deep dives (airport usage, gateway logs)
│   ├── fork-features.md    # Fork-specific implementation notes
│   ├── release-checklist.md
│   ├── agent/              # Agent docs (bilingual)
│   │   ├── overview.md / overview.en.md
│   │   ├── quick-start.md / quick-start.en.md
│   │   ├── install.md / install.en.md
│   │   ├── config.md / config.en.md
│   │   ├── release.md / release.en.md
│   │   └── troubleshooting.md / troubleshooting.en.md
│   ├── research/           # Research reports
│   └── dev/                # Internal development docs
├── assets/                 # Screenshots and icons
├── apps/
│   ├── collector/          # Data collection service (Node.js + WebSocket)
│   │   └── src/
│   │       ├── database/schema.ts          # Single source of truth for table DDL
│   │       ├── database/repositories/      # traffic-writer, rule, backend, honk-usage, gateway-log ...
│   │       └── modules/                    # collector, realtime, stats, diagnostics, clickhouse, cleanup
│   ├── agent/              # Agent daemon (Go)
│   └── web/                # Next.js frontend app
│       ├── app/[locale]/dashboard/         # Dashboard routes
│       ├── components/features/            # overview, compare, flow, devices, routing, gateway, export
│       ├── lib/                            # api client, query keys, tab routing
│       └── messages/{zh,en}.json           # i18n strings
└── packages/
    └── shared/             # Shared types and utilities
```

## 🛠️ Tech Stack

- **Frontend**: [Next.js 16](https://nextjs.org/) + [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/)
- **Charts**: [Recharts](https://recharts.org/) and hand-rolled SVG (airport curves, rule-chain DAG)
- **Data fetching**: [React Query](https://tanstack.com/query) over the REST API, plus a dashboard WebSocket for realtime pushes
- **i18n**: [next-intl](https://next-intl-docs.vercel.app/) (Chinese default, English mirror)
- **Backend**: [Node.js](https://nodejs.org/) + [Fastify](https://www.fastify.io/) + WebSocket
- **Database**: [SQLite](https://www.sqlite.org/) ([better-sqlite3](https://github.com/WiseLibs/better-sqlite3)) + [ClickHouse](https://clickhouse.com/) (optional)
- **Agent**: [Go](https://go.dev/) (single static binary)
- **Build**: [pnpm](https://pnpm.io/) + [Turborepo](https://turbo.build/)

## 🤝 Contributing

Contributions are welcome!

- 🐛 [Submit Bug](https://github.com/purezra/neko-master/issues/new)
- 💡 [Request Feature](https://github.com/purezra/neko-master/issues/new)
- 🔧 [Contribute Code](https://github.com/purezra/neko-master/pulls)

Before opening a PR, read [CONTRIBUTING.md](./CONTRIBUTING.md) (workflow, checks, i18n / dark-mode requirements).

**Developing with an AI coding tool?** (Claude Code, Copilot, Cursor, Codex, ...) Point it at [AGENTS.md](./AGENTS.md) — conventions, key contracts, and the project map — plus the task-specific workflow guides in [`.claude/skills/`](./.claude/skills/). Claude Code picks both up automatically.

## 📄 License

[MIT](LICENSE) © [foru17](https://github.com/foru17). Fork maintained by [purezra](https://github.com/purezra).

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=purezra/neko-master&type=date&legend=top-left)](https://www.star-history.com/#purezra/neko-master&type=date&legend=top-left)

---

<p align="center">
  <sub>Based on <a href="https://github.com/foru17/neko-master">Neko Master</a> by <a href="https://github.com/foru17">@foru17</a> · Maintained by <a href="https://github.com/purezra">purezra</a></sub><br>
  <sub>If this project helps you, please consider giving it a ⭐</sub>
</p>
