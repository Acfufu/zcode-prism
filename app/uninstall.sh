#!/bin/zsh
# uninstall.sh — stop the agent, remove plist and state.
# ZCode 还原:退出 ZCode 后正常重开即无任何注入(载荷只在 daemon attach 时存在)。
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="dev.acfufu.zcode-prism"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null && echo "agent stopped" || echo "agent not loaded"
rm -f "$PLIST"
rm -rf "$HOME/Library/Application Support/zcode-prism"
echo "plist + state removed."
echo "残留 config/log 在 ${DIR}/config.json 与 ~/Library/Logs/zcode-prism.log(手动删)"
echo "如 ZCode 当前带调试端口运行:退出重开一次即完全还原。"
