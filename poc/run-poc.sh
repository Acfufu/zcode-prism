#!/bin/zsh
# ZCode Prism PoC 一键复现脚本
# 用法: ./run-poc.sh [port]   (默认 9266)
# 做的事:隔离 env 起第二实例 → 等 CDP → 等 boot → poc.mjs(探针+持久注入+截图)
#         → badge.mjs(活体角标+截图)→ 杀实例 → 确认清场
# 证据落在 ./evidence/
set -u
PORT=${1:-9266}
DIR="$(cd "$(dirname "$0")" && pwd)"
EV="$DIR/evidence"
mkdir -p "$EV"

# 三把钥匙:绕开主进程 setPath("userData") 导致的单实例锁静默暴毙
ENV_ARGS=(
  "ZCODE_DESKTOP_HOME_DIR=/tmp/zcode-prism-home"
  "ZCODE_DESKTOP_USER_DATA_DIR=/tmp/zcode-prism-poc-profile"
  "ZCODE_DESKTOP_SESSION_DATA_DIR=/tmp/zcode-prism-session"
  "ZCODE_HOME=/tmp/zcode-prism-home/.zcode"
  "HOME=/tmp/zcode-prism-home"
)

env "${ENV_ARGS[@]}" /Applications/ZCode.app/Contents/MacOS/ZCode --remote-debugging-port=$PORT >| "$EV/app.log" 2>&1 &
APP_PID=$!
echo "app pid=$APP_PID  log=$EV/app.log"

# 等 CDP
UP=""
for i in $(seq 1 40); do
  R=$(curl -s --max-time 2 "http://127.0.0.1:$PORT/json/version" 2>/dev/null)
  [ -n "$R" ] && { UP=1; echo "CDP UP after ${i}s"; break; }
  sleep 1
done
[ -z "$UP" ] && { echo "CDP NOT UP after 40s — 看 $EV/app.log"; kill $APP_PID 2>/dev/null; exit 1; }

# 等 UI boot(renderer 挂载)
sleep 12

node "$DIR/poc.mjs" "$PORT" "$EV/poc-screenshot.png"
node "$DIR/badge.mjs" "$PORT" "$EV/badge-screenshot.png"

# 收尾
kill $APP_PID 2>/dev/null; sleep 2; kill -9 $APP_PID 2>/dev/null
ps -p $APP_PID >/dev/null 2>&1 && echo "⚠ app 未退出,须手动处理" || echo "app 已清"
curl -s --max-time 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && echo "⚠ port $PORT 仍在" || echo "port $PORT 已关"
