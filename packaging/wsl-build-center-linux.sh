#!/usr/bin/env bash
# WSL wrapper: ensure tools, then run build-center-linux.sh
set -euo pipefail
exec 2>&1

echo "[WSL] Center Server Linux build wrapper starting..."
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"
echo "[WSL] Repo: $ROOT_DIR"

ensure_tools() {
  local missing=()
  local c
  for c in curl wget tar; do
    command -v "$c" >/dev/null 2>&1 || missing+=("$c")
  done
  if ((${#missing[@]} == 0)); then
    echo "[WSL] Build tools OK (curl, wget, tar)"
    return 0
  fi
  echo "[WSL] Missing tools: ${missing[*]}" >&2
  if command -v apt-get >/dev/null 2>&1; then
    if sudo -n true 2>/dev/null; then
      echo "[WSL] Installing packages via apt (non-interactive)..."
      sudo DEBIAN_FRONTEND=noninteractive apt-get update -qq
      sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl wget tar ca-certificates
      echo "[WSL] Packages installed."
      return 0
    fi
    cat >&2 <<EOF
[WSL] sudo is not available without a password in this session.
Install tools once in Ubuntu, then re-run packaging:

  wsl -d Ubuntu
  sudo apt update
  sudo apt install -y curl wget tar ca-certificates

EOF
    exit 1
  fi
  echo "[WSL] Install curl, wget, tar manually in WSL." >&2
  exit 1
}

ensure_tools
echo "[WSL] Launching build-center-linux.sh $*"
exec bash "$ROOT_DIR/packaging/build-center-linux.sh" "$@"
