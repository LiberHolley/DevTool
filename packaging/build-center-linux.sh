#!/usr/bin/env bash
# Build DevTool Center Server Linux portable package (bundled Python).
#
# Usage:
#   ./packaging/build-center-linux.sh
#   ./packaging/build-center-linux.sh -Platform linux-x64 -Version 0.1.0
set -euo pipefail
exec 2>&1

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PACKAGING_DIR="$ROOT_DIR/packaging"
WINDOWS_DIST=""
NATIVE_WORK=""
DIST_ROOT="$ROOT_DIR/dist"
CENTER_CONFIG="$ROOT_DIR/center_server/config.py"
REQ_FILE="$PACKAGING_DIR/center-requirements.txt"
CACHE_DIR="$ROOT_DIR/packaging/.cache"
mkdir -p "$CACHE_DIR"

if [[ "$ROOT_DIR" == /mnt/* ]]; then
  WINDOWS_DIST="$ROOT_DIR/dist"
  NATIVE_WORK="$(mktemp -d /tmp/devtool-center-build.XXXXXX)"
  DIST_ROOT="$NATIVE_WORK/dist"
  mkdir -p "$DIST_ROOT"
  echo "[WSL] Using native Linux build dir: $NATIVE_WORK"
  echo "[WSL] Python cache (shared): $CACHE_DIR"
  echo "[WSL] Source repo: $ROOT_DIR"
fi

PYTHON_RELEASE="${PYTHON_RELEASE:-20241016}"
PYTHON_VERSION="${PYTHON_VERSION:-3.11.10}"
PLATFORM=""
VERSION=""
OUTPUT_NAME=""
SKIP_PIP_CACHE=0

usage() {
  cat <<'EOF'
Usage: build-center-linux.sh [options]

  -Platform linux-x64                   Target platform (default: linux-x64)
  -Version x.y.z                     Package version
  -OutputName NAME                   Output directory name under dist/
  -SkipPipCache                      Pass --no-cache-dir to pip
  -h                                 Show help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -Platform) PLATFORM="$2"; shift 2 ;;
    -Version) VERSION="$2"; shift 2 ;;
    -OutputName) OUTPUT_NAME="$2"; shift 2 ;;
    -SkipPipCache) SKIP_PIP_CACHE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

step() { printf '\n==> %s\n' "$1"; }

get_default_version() {
  if [[ -n "$VERSION" ]]; then
    echo "$VERSION"
    return
  fi
  if [[ -f "$CENTER_CONFIG" ]]; then
    local v
    v="$(grep -E '^VERSION\s*=' "$CENTER_CONFIG" | sed -E 's/^VERSION\s*=\s*"([^"]+)".*/\1/')"
    if [[ -n "$v" ]]; then echo "$v"; return; fi
  fi
  if [[ -f "$ROOT_DIR/app_config.json" ]]; then
    python3 -c "import json; print(json.load(open('$ROOT_DIR/app_config.json')).get('version','0.0.0'))" 2>/dev/null && return
  fi
  echo "0.0.0"
}

platform_arch() {
  case "$1" in
    linux-x64|x64|amd64) echo "x86_64" ;;
    *) echo "unsupported" ;;
  esac
}

PLATFORM="${PLATFORM:-linux-x64}"
ARCH="$(platform_arch "$PLATFORM")"
if [[ "$ARCH" == "unsupported" ]]; then
  echo "Unsupported platform: $PLATFORM (use linux-x64)" >&2
  exit 1
fi

VER="$(get_default_version)"
if [[ -z "$OUTPUT_NAME" ]]; then
  OUTPUT_NAME="CenterServer-${VER}-${PLATFORM}"
fi

OUT_DIR="$DIST_ROOT/$OUTPUT_NAME"
TARBALL_NAME="cpython-${PYTHON_VERSION}+${PYTHON_RELEASE}-${ARCH}-unknown-linux-gnu-install_only.tar.gz"
TARBALL_URL="https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_RELEASE}/${TARBALL_NAME}"
TARBALL_CACHE="$CACHE_DIR/$TARBALL_NAME"
PYTHON_DIR="$OUT_DIR/python"
PYTHON_BIN="$PYTHON_DIR/bin/python3"

step "Clean output: $OUT_DIR"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR" "$CACHE_DIR"

step "Download Python ${PYTHON_VERSION} (${ARCH})"
if [[ ! -f "$TARBALL_CACHE" ]]; then
  echo "    URL: $TARBALL_URL"
  echo "    (first run may take a few minutes; ~30MB download)"
  if command -v curl >/dev/null 2>&1; then
    curl -fL --progress-bar "$TARBALL_URL" -o "$TARBALL_CACHE"
    echo ""
  elif command -v wget >/dev/null 2>&1; then
    wget --show-progress -q "$TARBALL_URL" -O "$TARBALL_CACHE"
  else
    echo "Need curl or wget to download Python" >&2
    exit 1
  fi
else
  echo "    Using cached: $TARBALL_CACHE"
fi

step "Extract Python to $PYTHON_DIR"
tar -xzf "$TARBALL_CACHE" -C "$OUT_DIR"

step "Install pip dependencies"
echo "    Installing from $REQ_FILE ..."
if ! "$PYTHON_BIN" -m pip --version >/dev/null 2>&1; then
  GET_PIP="$CACHE_DIR/get-pip.py"
  if [[ ! -f "$GET_PIP" ]]; then
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL https://bootstrap.pypa.io/get-pip.py -o "$GET_PIP"
    else
      wget -q https://bootstrap.pypa.io/get-pip.py -O "$GET_PIP"
    fi
  fi
  "$PYTHON_BIN" "$GET_PIP" --no-warn-script-location
fi
PIP_ARGS=(-m pip install -r "$REQ_FILE")
if [[ "$SKIP_PIP_CACHE" -eq 1 ]]; then
  PIP_ARGS+=(--no-cache-dir)
fi
"$PYTHON_BIN" "${PIP_ARGS[@]}"

step "Copy application files"
mkdir -p "$OUT_DIR/center_server" "$OUT_DIR/backend"
cp -a "$ROOT_DIR/center_server/." "$OUT_DIR/center_server/"
cp "$ROOT_DIR/backend/server_util.py" "$OUT_DIR/backend/server_util.py"
find "$OUT_DIR/center_server" -type d -name '__pycache__' -prune -exec rm -rf {} + 2>/dev/null || true
find "$OUT_DIR/center_server" -name '*.pyc' -delete 2>/dev/null || true

step "Exclude runtime data"
rm -rf "$OUT_DIR/center_server/data"
rm -rf "$OUT_DIR/center_server/log"

step "Verify output has no user data"
if find "$OUT_DIR" -path '*/center_server/data/*' -print -quit 2>/dev/null | grep -q .; then
  echo "Package contains center_server/data — aborting" >&2
  exit 1
fi

step "Copy launcher"
cp "$PACKAGING_DIR/start-center-server.sh" "$OUT_DIR/start-center-server.sh"
chmod +x "$OUT_DIR/start-center-server.sh" "$PYTHON_BIN"

if [[ ! -x "$PYTHON_BIN" ]]; then
  echo "Python binary missing: $PYTHON_BIN" >&2
  exit 1
fi

step "Prune unnecessary Python files (symlinks break on /mnt/c,d)"
rm -rf "$OUT_DIR/python/share/terminfo" 2>/dev/null || true

step "Write BUILD_INFO.txt"
cat >"$OUT_DIR/BUILD_INFO.txt" <<EOF
DevTool Center Server portable build
Version: $VER
Platform: Linux ${ARCH} (${PLATFORM})
Python standalone: ${PYTHON_VERSION}+${PYTHON_RELEASE}
Built at: $(date '+%Y-%m-%d %H:%M:%S')
Output: $OUTPUT_NAME
Admin UI: http://127.0.0.1:55666/admin/
Default admin: admin / 123456 (change after first login)
Data store: JSON files in \$XDG_DATA_HOME/DevToolCenter/data (Linux) or %LOCALAPPDATA%\\DevToolCenter\\data (Windows)
Backup dir: \$XDG_DATA_HOME/DevToolCenter/backups
Log dir: \$XDG_DATA_HOME/DevToolCenter/log
Default: background. Console: ./start-center-server.sh --console
EOF

ARCHIVE="$DIST_ROOT/${OUTPUT_NAME}.tar.gz"
step "Create archive: $ARCHIVE"
tar -czf "$ARCHIVE" -C "$DIST_ROOT" "$OUTPUT_NAME"

if [[ -n "$WINDOWS_DIST" ]]; then
  step "Copy artifacts to Windows dist: $WINDOWS_DIST"
  mkdir -p "$WINDOWS_DIST"
  rm -rf "$WINDOWS_DIST/$OUTPUT_NAME"
  cp -f "$ARCHIVE" "$WINDOWS_DIST/"
  # cp -a breaks on drvfs (NTFS): Python terminfo uses symlinks / case-sensitive paths
  if cp -rL "$OUT_DIR" "$WINDOWS_DIST/" 2>/dev/null; then
    echo "    Copied folder (symlinks dereferenced): $WINDOWS_DIST/$OUTPUT_NAME"
  else
    echo "    Folder copy skipped; deployment package: $WINDOWS_DIST/${OUTPUT_NAME}.tar.gz"
    echo "    (Extract on Linux: tar -xzf ${OUTPUT_NAME}.tar.gz)"
  fi
fi

if [[ -n "$NATIVE_WORK" ]]; then
  rm -rf "$NATIVE_WORK"
fi

printf '\nBuild complete: %s\n' "$OUT_DIR"
if [[ -n "$WINDOWS_DIST" ]]; then
  printf 'Windows dist:   %s/%s\n' "$WINDOWS_DIST" "$OUTPUT_NAME"
  printf 'Windows archive:%s/%s.tar.gz\n' "$WINDOWS_DIST" "$OUTPUT_NAME"
fi
printf 'Archive:        %s\n' "$ARCHIVE"
printf 'Run:            %s/start-center-server.sh\n' "$OUT_DIR"
printf 'Admin:          http://127.0.0.1:55666/admin/\n'
