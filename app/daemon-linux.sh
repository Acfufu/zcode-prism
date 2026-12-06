#!/bin/sh
# daemon-linux.sh — single entry point for the Linux daemon.
# Used by the systemd user unit (ExecStart) and the XDG-autostart fallback.
# All stdout/stderr go to the state log so `prismctl-linux logs` works in
# both modes; the daemon itself never daemonizes.
set -u
DIR=$(cd "$(dirname "$0")" && pwd)

NODE_BIN="${ZPRISM_NODE_BIN:-}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN=$(command -v node 2>/dev/null || true)
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  for _cand in /opt/node24/bin/node /usr/local/bin/node /usr/bin/node; do
    if [ -x "$_cand" ]; then NODE_BIN=$_cand; break; fi
  done
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "zcode-prism: node not found (set ZPRISM_NODE_BIN)" >&2
  exit 1
fi

STATE_DIR="${ZPRISM_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/zcode-prism}"
LOG="$STATE_DIR/daemon.log"
mkdir -p "$STATE_DIR" 2>/dev/null || true

exec "$NODE_BIN" "$DIR/daemon.mjs" >>"$LOG" 2>&1
