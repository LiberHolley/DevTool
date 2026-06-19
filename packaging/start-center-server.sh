#!/usr/bin/env bash
# DevTool Center Server — Linux portable launcher
set -euo pipefail
cd "$(dirname "$0")"

PY="./python/bin/python3"
MAIN="center_server/main.py"
CONSOLE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --console) CONSOLE=1; shift ;;
    *) break ;;
  esac
done

USER_DATA_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/DevToolCenter"
BACKUP_DIR="${CENTER_BACKUP_DIR:-$USER_DATA_ROOT/backups}"
LOG_DIR="${CENTER_LOG_DIR:-$USER_DATA_ROOT/log}"
export CENTER_BACKUP_DIR="$BACKUP_DIR"
export CENTER_LOG_DIR="$LOG_DIR"
: "${CENTER_MONGO_URI:=mongodb://127.0.0.1:27017}"
: "${CENTER_MONGO_DB:=DevToolCenter}"
export CENTER_MONGO_URI CENTER_MONGO_DB

if [[ ! -x "$PY" ]]; then
  echo "[Center] Embedded Python not found: $(pwd)/$PY"
  echo "Build with: ./packaging/build-center-linux.sh"
  exit 1
fi

if [[ ! -f "$MAIN" ]]; then
  echo "[Center] Missing $MAIN in $(pwd)"
  exit 1
fi

if [[ "$CONSOLE" -eq 0 ]]; then
  nohup "$PY" "$MAIN" >/dev/null 2>&1 &
  echo "[Center] DevTool Center Server started in background."
  echo "[Center] Admin UI: http://127.0.0.1:55666/admin/"
  echo "[Center] MongoDB: $CENTER_MONGO_URI / $CENTER_MONGO_DB"
  echo "[Center] Backup dir: $BACKUP_DIR"
  echo "[Center] Log dir: $LOG_DIR"
  exit 0
fi

echo "[Center] DevTool Center Server (console mode)"
echo "[Center] Admin UI: http://127.0.0.1:55666/admin/"
echo "[Center] MongoDB: $CENTER_MONGO_URI / $CENTER_MONGO_DB"
echo "[Center] Backup dir: $BACKUP_DIR"
echo "[Center] Log dir: $LOG_DIR"
echo

if command -v xdg-open >/dev/null 2>&1; then
  ( sleep 2 && xdg-open "http://127.0.0.1:55666/admin/" ) >/dev/null 2>&1 &
fi

exec "$PY" "$MAIN" --console "$@"
