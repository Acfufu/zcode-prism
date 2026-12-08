#!/bin/zsh
# install.sh — bootstrap the zcode-prism launchd agent (paused by default).
# Activation flow: install.sh → prismctl resume → consent dialog → gentle restart.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="dev.acfufu.zcode-prism"
PLIST="${ZPRISM_LAUNCH_PLIST:-$HOME/Library/LaunchAgents/${LABEL}.plist}"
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

NODE_VER="$("$NODE_BIN" -p 'process.versions.node')"
if [ "${NODE_VER%%.*}" -lt 24 ] 2>/dev/null; then
  echo "node >= 24 required (found $NODE_VER at $NODE_BIN)" >&2
  exit 1
fi
[ -f "$DIR/payload/boot.js" ] || { echo "payload/boot.js missing — rebuild with: node app/payload/build.mjs" >&2; exit 1; }

# ---- managed install (release artifact) vs in-place (dev repo) ----
# An artifact tree carries INSTALL.md next to daemon.mjs; it is copied into a
# stable runtime dir so the extract location (Downloads/…) may move or vanish.
# Dev checkouts (no INSTALL.md) keep running in place. Override: ZPRISM_INSTALL_MODE
# = auto | managed | inplace, ZPRISM_RUNTIME_DIR = target.
RUNTIME_DIR="${ZPRISM_RUNTIME_DIR:-$HOME/Library/Application Support/zcode-prism/runtime}"
INSTALL_MODE="${ZPRISM_INSTALL_MODE:-auto}"
if [ "$INSTALL_MODE" = auto ]; then
  if [ -f "$DIR/INSTALL.md" ]; then INSTALL_MODE=managed; else INSTALL_MODE=inplace; fi
fi
if [ "$INSTALL_MODE" = managed ] && [ "$DIR" != "$RUNTIME_DIR" ]; then
  STAGE="$RUNTIME_DIR.new"; OLD="$RUNTIME_DIR.old"
  rm -rf "$STAGE" "$OLD"
  mkdir -p "$STAGE"
  ( cd "$DIR" && cp -R . "$STAGE"/ )
  rm -f "$STAGE/config.json"
  if [ -f "$RUNTIME_DIR/config.json" ]; then cp "$RUNTIME_DIR/config.json" "$STAGE/config.json"; fi
  : > "$STAGE/.zprism-managed"
  if [ -d "$RUNTIME_DIR" ]; then mv "$RUNTIME_DIR" "$OLD"; fi
  mv "$STAGE" "$RUNTIME_DIR"
  rm -rf "$OLD"
  DIR="$RUNTIME_DIR"
  echo "runtime copied (atomic swap): $DIR"
elif [ "$INSTALL_MODE" = managed ]; then
  : > "$DIR/.zprism-managed"
fi

mkdir -p "$(dirname "$PLIST")" "$HOME/Library/Logs"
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

if [ "${ZPRISM_SKIP_LAUNCHCTL:-0}" != "1" ]; then
  launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  sleep 1
  echo "installed. label=${LABEL}"
  echo "log: ${LOG}"
  launchctl print "gui/$(id -u)/${LABEL}" 2>/dev/null | grep -E 'state|pid' | head -3 || true
else
  echo "installed (ZPRISM_SKIP_LAUNCHCTL=1: launchd registration skipped)"
fi
echo
echo "⚠ daemon starts PAUSED (config.json paused=true) — 不动真实 ZCode。"
echo "激活: ${DIR}/prismctl resume  (会弹一次确认框,然后温和重启 ZCode)"
