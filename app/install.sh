#!/bin/zsh
# install.sh — bootstrap the zcode-prism launchd agent (paused by default).
# Activation flow: install.sh → prismctl resume → consent dialog → gentle restart.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="dev.acfufu.zcode-prism"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG="$HOME/Library/Logs/zcode-prism.log"

# `|| true` keeps the friendly check below reachable under set -e (without it
# a missing node exits silently right here, before any message)
NODE_BIN="${ZPRISM_NODE_BIN:-$(command -v node || true)}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  for _cand in /opt/homebrew/bin/node /usr/local/bin/node; do
    if [ -x "$_cand" ]; then
      NODE_BIN="$_cand"
      break
    fi
  done
fi
[ -x "$NODE_BIN" ] || { echo "node not found" >&2; exit 1; }
[ -f "$DIR/daemon.mjs" ] || { echo "daemon.mjs missing next to install.sh"; exit 1; }

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
[ -f "$DIR/config.json" ] || cp "$DIR/config.default.json" "$DIR/config.json"

cat >| "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${DIR}/daemon.mjs</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin:${NODE_BIN:h}</string>
  </dict>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
sleep 1
echo "installed. label=${LABEL}"
echo "log: ${LOG}"
prismctl_status() { launchctl print "gui/$(id -u)/${LABEL}" 2>/dev/null | grep -E 'state|pid' | head -3; }
prismctl_status
echo
echo "⚠ daemon starts PAUSED (config.json paused=true) — 不动真实 ZCode。"
echo "激活: ${DIR}/prismctl resume  (会弹一次确认框,然后温和重启 ZCode)"
