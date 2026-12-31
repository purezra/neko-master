#!/usr/bin/env sh
# Offline regression for the systemd/procd runner and the local installer path.
set -eu
cd "$(dirname "$0")"
base="$(mktemp -d)"
trap 'rm -rf "$base"' EXIT
export PATH="$base:$PATH"
export NEKO_AGENT_CONFIG_DIR="$base/config" NEKO_AGENT_STATE_DIR="$base/state"
export NEKO_AGENT_BIN="$base/neko-agent" NEKO_AUTO_START=false NEKO_AGENT_VERSION=agent-v2.0.0
export NEKO_MODE=telemetry-only NEKO_AGENT_ID=wan NEKO_BACKEND_ID=2 NEKO_SERVER=https://collector.test
export NEKO_TELEMETRY_CONFIG="$base/wan.json"
printf '{}\n' > "$NEKO_TELEMETRY_CONFIG"
cp nekoagent "$base/nekoagent"
cat > "$base/neko-agent" <<'EOF'
#!/usr/bin/env sh
if [ "$1" = --version ]; then echo 2.0.0; exit; fi
printf '%s\n' "$@"
EOF
printf '%s\n' '#!/usr/bin/env sh' 'case "$1" in -s) echo Linux ;; *) echo x86_64 ;; esac' > "$base/uname"
for tool in curl wget systemctl; do
  printf '%s\n' '#!/usr/bin/env sh' 'exit 1' > "$base/$tool"
done
chmod +x "$base"/*
sh install.sh >/dev/null
unset NEKO_MODE NEKO_AGENT_ID NEKO_BACKEND_ID NEKO_SERVER NEKO_TELEMETRY_CONFIG
# Source functions without invoking a service manager.
sed '/^main "\$@"/,$d' nekoagent > "$base/functions"
. "$base/functions"
load_config wan-2
runner="$(generate_runner_script wan-2)"
sh "$runner" > "$base/args"
grep -qx telemetry-only "$base/args"
grep -qx -- --telemetry-config "$base/args"
if grep -Eq -- 'backend-token|gateway-url' "$base/args"; then exit 1; fi
unset NEKO_MODE NEKO_AGENT_ID NEKO_TELEMETRY_CONFIG
cmd_init old NEKO_SERVER=https://collector.test NEKO_BACKEND_ID=1 "NEKO_BACKEND_TOKEN=te'st" NEKO_GATEWAY_TYPE=clash NEKO_GATEWAY_URL=http://localhost
runner="$(generate_runner_script old)"
sh "$runner" > "$base/args"
grep -qx "te'st" "$base/args"
grep -qx -- --gateway-url "$base/args"
if grep -q -- --telemetry-config "$base/args"; then exit 1; fi
echo 'Telemetry installer and legacy traffic runner passed'
