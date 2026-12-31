# Linux interface and host telemetry

Leave direct Honk backends configured as they are. The protocol 2 probe uses a separate, revocable credential and posts only to `/api/telemetry/report`. It needs no gateway URL or traffic token. Other operating systems still support the existing traffic mode.

## Upgrade order

Keep backups of the collector database, binaries, manager and instance files. Build matching binaries and manager from this revision or use a verified protocol 2 release. Upgrade existing traffic agents first, with system metrics disabled. Verify heartbeats, configuration and traffic on the old collector. The new agent passed these checks against a local fixture running collector `62a3a6f8`. After all agents support protocol 2, upgrade the collector. It rejects missing or older protocols with HTTP 426, even if `MIN_AGENT_PROTOCOL_VERSION` is set to 1. Check the optional `MIN_AGENT_VERSION` for existing traffic agents too. For rollback, stop telemetry, revoke its binding, roll back the collector and only then restore older agents.

## Provisioning

Enable dashboard login. Select one backend, open the system view and issue a probe configuration. Confirm interface identities with `ip route` and `ip -d link` on the authorized device. Use one accounting layer. Avoid monitoring a PPPoE interface together with its underlying VLAN, physical port or bridge. Only confirm router mode when RX is download and TX is upload. Host measurements and multiple interfaces are excluded from automatic WAN reconciliation. Capacity is optional and specified in decimal Mbps per interface.

Save the one-time JSON as `/etc/neko-agent/wan7.json` with mode `0600`. The agent checks the backend ID, agent ID and interface allowlist before sampling. One binding is allowed per backend. API provisioning and sample JSON are shown in the [full setup guide](./telemetry.md). To enable local checks, allow target IDs in the binding and explicitly add up to eight targets in the local JSON, for example `"targets":[{"targetId":"dns1","type":"dns","address":"example.org"}]`. HTTP checks accept HTTP(S) URLs and never follow redirects. Checks run once a minute, with four seconds per target. Local probes cannot verify forwarded traffic paths.

Build the binary for your platform from `apps/agent`, e.g. `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o neko-agent .`. Put it and this version of the `nekoagent` manager in the same directory. Try the first command in the foreground and stop it before enabling the service.

```sh
./neko-agent --mode telemetry-only --server-url https://collector.example \
  --backend-id 7 --agent-id edge7 --telemetry-config /etc/neko-agent/wan7.json

export NEKO_INSTALL_DIR=/usr/local/bin
nekoagent init wan7 NEKO_MODE=telemetry-only NEKO_SERVER=https://collector.example \
  NEKO_BACKEND_ID=7 NEKO_AGENT_ID=edge7 NEKO_TELEMETRY_CONFIG=/etc/neko-agent/wan7.json
nekoagent enable-autostart wan7
nekoagent status wan7
```

Use a unique name. `init` overwrites an instance of the same name. For the installer, export those five `NEKO_` settings, `NEKO_INSTANCE_NAME` and a confirmed protocol 2 `NEKO_AGENT_VERSION` before running `sh install.sh`. Alternatively, add `--system-metrics --agent-id edge7 --telemetry-config /etc/neko-agent/wan7.json` to a Clash or Surge traffic agent. Do not run both on the same interface. Interface locks prevent conflicting local agents.

## Reading results

Samples default to 5 seconds (`--sample-interval` accepts 2s–15s). The queue holds four 15-second batches, with up to three attempts per batch. Each retry uses the same request ID. Allow five seconds for shutdown. After a clear, the collector rotates the binding revision. The agent discards the old batch and learns the new revision without rewriting the local file. Pause rejects reports. Stop the local service to stop local checks.

`GET /api/telemetry/latest?backendId=7` and `GET /api/telemetry/series?backendId=7&start=2027-01-01T00:00:00Z&end=2027-01-02T00:00:00Z` accept an optional `interface` filter. Samples count in UTC buckets by end time, using closed minutes inside a half-open range. Resets, restarts, clock drift, missing samples and interface changes break the baseline. Missing sensors remain empty. Default retention follows the 7-day minute and 30-day hourly policies. A 90-day view needs sufficient hourly history. SQLite retains telemetry state and buckets in all modes. With CH writes enabled, versioned projections and purge requests are retried every 10 seconds. Strict reads fail on missing versions. The ordinary mode indicates SQLite fallback.
