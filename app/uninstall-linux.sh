#!/usr/bin/env bash
# uninstall-linux.sh — stop the Linux daemon, remove its systemd unit /
# autostart entry, and clear runtime state. Preserves user custom.css by
# default unless --purge is passed.
#
# ZCode itself is untouched: quit and reopen it normally and no injection
# remains (the payload only lives in attached renderer pages).
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
UNIT_NAME="zcode-prism.service"
UNIT_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$UNIT_NAME"
AUTOSTART="${XDG_CONFIG_HOME:-$HOME/.config}/autostart/zcode-prism.desktop"
STATE_DIR="${ZPRISM_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/zcode-prism}"
LOG="$STATE_DIR/daemon.log"
PID_FILE="$STATE_DIR/daemon.pid"

PURGE=0
for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=1 ;;
    -h|--help)
      echo "usage: uninstall-linux.sh [--purge]"
      exit 0
      ;;
    *)
      echo "unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [ "${ZPRISM_SKIP_SYSTEMD:-0}" != "1" ] && command -v systemctl >/dev/null 2>&1 && [ -f "$UNIT_FILE" ]; then
  systemctl --user disable --now "$UNIT_NAME" >/dev/null 2>&1 || true
  rm -f "$UNIT_FILE"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  echo "systemd unit stopped & removed: $UNIT_FILE"
fi

# Fallback mode (or a unit that failed to stop): terminate the daemon by pid.
if [ -f "$PID_FILE" ]; then
  PID="$(tr -dc '0-9' < "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    if [ -r "/proc/$PID/cmdline" ] && ! tr '\0' ' ' < "/proc/$PID/cmdline" | grep -q 'daemon.mjs'; then
      echo "pid $PID is not the prism daemon; leaving it alone" >&2
    else
      kill -TERM "$PID" 2>/dev/null || true
      for _ in 1 2 3 4 5 6 7 8 9 10; do
        kill -0 "$PID" 2>/dev/null || break
        sleep 0.3
      done
      echo "daemon stopped (pid $PID)"
    fi
  fi
  rm -f "$PID_FILE"
fi

if [ -f "$AUTOSTART" ] && grep -q 'daemon-linux.sh' "$AUTOSTART" 2>/dev/null; then
  rm -f "$AUTOSTART"
  echo "autostart entry removed: $AUTOSTART"
fi

RUNTIME_DIR="${ZPRISM_RUNTIME_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/zcode-prism/runtime}"
if [ -f "$RUNTIME_DIR/.zprism-managed" ] && [ -d "$RUNTIME_DIR" ] && [ ! -L "$RUNTIME_DIR" ]; then
  if [ "$PURGE" -eq 1 ]; then
    rm -rf "$RUNTIME_DIR"
    echo "managed runtime purged: $RUNTIME_DIR"
  elif [ -f "$RUNTIME_DIR/config.json" ]; then
    CFG_KEEP="$(mktemp)"
    cp "$RUNTIME_DIR/config.json" "$CFG_KEEP"
    rm -rf "$RUNTIME_DIR"
    mkdir -p "$RUNTIME_DIR"
    mv "$CFG_KEEP" "$RUNTIME_DIR/config.json"
    echo "managed runtime removed; preserved config.json at $RUNTIME_DIR/config.json (use --purge to delete)."
  else
    rm -rf "$RUNTIME_DIR"
    echo "managed runtime removed: $RUNTIME_DIR"
  fi
fi

if [ -d "$STATE_DIR" ] && [ ! -L "$STATE_DIR" ]; then
  rm -f "$STATE_DIR/state.json" "$STATE_DIR/cooldown" "$STATE_DIR/daemon.pid"
  if [ "$PURGE" -eq 1 ]; then
    rm -f "$STATE_DIR/custom.css"
    rm -rf "$STATE_DIR"
    echo "state + custom.css purged."
  else
    if [ -e "$STATE_DIR/custom.css" ] || [ -L "$STATE_DIR/custom.css" ]; then
      echo "runtime state removed; preserved custom.css at ${STATE_DIR}/custom.css (use --purge to delete)."
    else
      echo "runtime state removed."
    fi
    [ -f "$LOG" ] && echo "log kept: $LOG (delete manually or use --purge)"
  fi
fi

residual_cfg="$DIR/config.json"
[ -f "$RUNTIME_DIR/config.json" ] && residual_cfg="$RUNTIME_DIR/config.json"
echo "残留 config 在 ${residual_cfg}(手动删)"
echo "如 ZCode 当前带调试端口运行: 退出重开一次即完全还原。"
