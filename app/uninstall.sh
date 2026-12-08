#!/bin/zsh
# uninstall.sh — stop the agent, remove plist, managed launcher, and runtime state.
# Preserves user custom.css by default unless --purge is passed.
# ZCode 还原:退出 ZCode 后正常重开即无任何注入(载荷只在 daemon attach 时存在)。
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="dev.acfufu.zcode-prism"
PLIST="${ZPRISM_LAUNCH_PLIST:-$HOME/Library/LaunchAgents/${LABEL}.plist}"
STATE_DIR="${ZPRISM_STATE_DIR:-$HOME/Library/Application Support/zcode-prism}"
LAUNCHER_DIR="${ZPRISM_LAUNCHER_DIR:-$HOME/Applications}"
LAUNCHER_BUNDLE="${LAUNCHER_DIR}/ZCode (Prism).app"
LAUNCHER_MARKER="${LAUNCHER_BUNDLE}/Contents/.zcode-prism-launcher"

PURGE=0
for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=1 ;;
    -h|--help)
      echo "usage: uninstall.sh [--purge]"
      exit 0
      ;;
    *)
      echo "unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [ "${ZPRISM_SKIP_LAUNCHCTL:-0}" != "1" ]; then
  launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null && echo "agent stopped" || echo "agent not loaded"
fi
rm -f "$PLIST"

if [ -d "$LAUNCHER_BUNDLE" ] && [ ! -L "$LAUNCHER_BUNDLE" ] && [ -f "$LAUNCHER_MARKER" ] && [ ! -L "$LAUNCHER_MARKER" ] && grep -q '^managed-by=zcode-prism$' "$LAUNCHER_MARKER" 2>/dev/null; then
  rm -rf "$LAUNCHER_BUNDLE"
  echo "managed launcher removed: ${LAUNCHER_BUNDLE}"
elif [ -e "$LAUNCHER_BUNDLE" ] || [ -L "$LAUNCHER_BUNDLE" ]; then
  echo "skipped unmanaged/symlink launcher: ${LAUNCHER_BUNDLE}"
fi

RUNTIME_DIR="${ZPRISM_RUNTIME_DIR:-$HOME/Library/Application Support/zcode-prism/runtime}"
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
  rm -f "$STATE_DIR/state.json" "$STATE_DIR/cooldown"
  if [ "$PURGE" -eq 1 ]; then
    rm -f "$STATE_DIR/custom.css"
    rm -rf "$STATE_DIR"
    echo "plist + state + custom.css purged."
  else
    if [ -e "$STATE_DIR/custom.css" ] || [ -L "$STATE_DIR/custom.css" ]; then
      echo "plist + runtime state removed; preserved custom.css at ${STATE_DIR}/custom.css (use --purge to delete)."
    else
      rmdir "$STATE_DIR" 2>/dev/null || true
      echo "plist + state removed."
    fi
  fi
else
  echo "plist removed."
fi

residual_cfg="$DIR/config.json"
[ -f "$RUNTIME_DIR/config.json" ] && residual_cfg="$RUNTIME_DIR/config.json"
echo "残留 config 在 ${residual_cfg} 与 ~/Library/Logs/zcode-prism.log(手动删)"
echo "如 ZCode 当前带调试端口运行:退出重开一次即完全还原。"
