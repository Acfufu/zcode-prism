#!/usr/bin/env bash
# install-linux.sh — bootstrap the zcode-prism daemon on Linux.
#
# Primary supervisor: a systemd *user* unit (Restart=on-failure, KillMode=process
# so restarting the daemon never kills the ZCode app it spawned). Fallback for
# non-systemd desktops: an XDG autostart entry, which runs inside the graphical
# session (and therefore inherits DISPLAY / WAYLAND_DISPLAY).
#
# The daemon starts PAUSED (config.json paused=true) exactly like macOS: it
# never touches ZCode until `prismctl-linux resume` records the human opt-in.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
UNIT_NAME="zcode-prism.service"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_FILE="$UNIT_DIR/$UNIT_NAME"
AUTOSTART_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
AUTOSTART="$AUTOSTART_DIR/zcode-prism.desktop"
STATE_DIR="${ZPRISM_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/zcode-prism}"
LOG="$STATE_DIR/daemon.log"
APP_PATH="${ZPRISM_APP_PATH:-/opt/ZCode/zcode}"

NODE_BIN="${ZPRISM_NODE_BIN:-$(command -v node || true)}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  for _cand in /opt/node24/bin/node /usr/local/bin/node /usr/bin/node; do
    if [ -x "$_cand" ]; then NODE_BIN="$_cand"; break; fi
  done
fi
[ -x "$NODE_BIN" ] || { echo "node not found (set ZPRISM_NODE_BIN)" >&2; exit 1; }

NODE_VER="$("$NODE_BIN" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VER%%.*}"
if [ "$NODE_MAJOR" -lt 24 ] 2>/dev/null; then
  echo "node >= 24 required (found $NODE_VER at $NODE_BIN)" >&2
  exit 1
fi

[ -f "$DIR/daemon.mjs" ] || { echo "daemon.mjs missing next to install-linux.sh" >&2; exit 1; }
[ -f "$DIR/payload/boot.js" ] || { echo "payload/boot.js missing — run: node app/payload/build.mjs" >&2; exit 1; }
[ -x "$APP_PATH" ] || echo "⚠ ZCode binary not found at $APP_PATH (set ZPRISM_APP_PATH after installing the deb/rpm/AppImage)" >&2

mkdir -p "$STATE_DIR"
[ -f "$DIR/config.json" ] || cp "$DIR/config.default.json" "$DIR/config.json"

# Desktop Entry Exec quoting: escape \ " ` $ and turn literal % into %%.
desktop_exec_arg() {
  printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/`/\\`/g' -e 's/\$/\\$/g' -e 's/%/%%/g')"
}
# systemd ExecStart quoting: same idea, but % is the only special specifier
# character we need to escape for paths.
unit_exec_arg() {
  printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g')"
}

has_systemd_user() {
  command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1
}

write_unit() {
  mkdir -p "$UNIT_DIR"
  cat >| "$UNIT_FILE" <<EOF
[Unit]
Description=ZCode Prism daemon (local CDP injection)
After=graphical-session.target
PartOf=graphical-session.target

[Service]
Type=simple
ExecStart=/bin/sh $(unit_exec_arg "$DIR/daemon-linux.sh")
Environment=ZPRISM_NODE_BIN=$(unit_exec_arg "$NODE_BIN")
Restart=on-failure
RestartSec=3
# Never take the ZCode app down with the daemon: it is spawned into this
# unit's cgroup, and the default control-group kill would TERM it on restart.
KillMode=process
TimeoutStopSec=5

[Install]
WantedBy=default.target
EOF
}

write_autostart() {
  mkdir -p "$AUTOSTART_DIR"
  cat >| "$AUTOSTART" <<EOF
[Desktop Entry]
Type=Application
Name=ZCode Prism
Comment=Local CDP injection daemon for ZCode
Exec=/bin/sh $(desktop_exec_arg "$DIR/daemon-linux.sh")
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
EOF
}

remove_foreign_autostart() {
  if [ -f "$AUTOSTART" ] && grep -q 'daemon-linux.sh' "$AUTOSTART" 2>/dev/null; then
    rm -f "$AUTOSTART"
  fi
}

if [ "${ZPRISM_SKIP_SYSTEMD:-0}" != "1" ] && has_systemd_user; then
  remove_foreign_autostart
  write_unit
  systemctl --user daemon-reload
  systemctl --user enable "$UNIT_NAME" >/dev/null
  systemctl --user restart "$UNIT_NAME"
  echo "installed (systemd user unit): $UNIT_FILE"
  echo "daemon: $(systemctl --user is-active "$UNIT_NAME" 2>/dev/null || true) — log: $LOG"
else
  write_autostart
  echo "installed (XDG autostart fallback): $AUTOSTART"
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    setsid /bin/sh "$DIR/daemon-linux.sh" </dev/null >/dev/null 2>&1 &
    echo "daemon: started in this graphical session — log: $LOG"
  else
    echo "daemon: will start at next graphical login (no DISPLAY/WAYLAND_DISPLAY here)"
  fi
fi

echo
echo "⚠ daemon starts PAUSED (config.json paused=true) — ZCode is untouched."
echo "激活: ${DIR}/prismctl-linux resume  (终端确认一次,然后温和重启 ZCode)"
