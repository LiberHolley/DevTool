#!/usr/bin/env bash
# DevTool Center Server — enter version only, build all supported Linux platforms.
#
# Usage:
#   ./package-center.sh
#   ./package-center.sh -Version 0.1.0
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
PACKAGING_DIR="$ROOT_DIR/packaging"
CENTER_CONFIG="$ROOT_DIR/center_server/config.py"

# Linux-side supported platforms (win64 is built via package-center.bat on Windows)
CENTER_PLATFORMS=(linux-x64)

VERSION=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    -Version) VERSION="$2"; shift 2 ;;
    -Platform)
      echo "Note: -Platform is ignored; all supported Linux platforms are built." >&2
      shift 2
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

step() { printf '\n==> %s\n' "$1"; }

read_version() {
  if [[ -n "$VERSION" ]]; then
    echo "$VERSION"
    return
  fi
  local current="0.0.0"
  printf '\nDevTool Center Server packaging\n'
  printf 'Linux platforms: %s\n' "${CENTER_PLATFORMS[*]}"
  if [[ -f "$CENTER_CONFIG" ]]; then
    current="$(grep -E '^VERSION\s*=' "$CENTER_CONFIG" | sed -E 's/^VERSION\s*=\s*"([^"]+)".*/\1/')"
  elif [[ -f "$ROOT_DIR/app_config.json" ]]; then
    current="$(python3 -c "import json; print(json.load(open('$ROOT_DIR/app_config.json')).get('version','0.0.0'))" 2>/dev/null || echo 0.0.0)"
  fi
  read -r -p "Enter version [$current]: " input
  input="${input:-$current}"
  if [[ ! "$input" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[[:alnum:].]+)?$ ]]; then
    echo "Invalid version format, use semver e.g. 0.1.0" >&2
    exit 1
  fi
  echo "$input"
}

set_center_version() {
  local ver="$1"
  if [[ ! -f "$CENTER_CONFIG" ]]; then
    echo "center_server/config.py not found" >&2
    exit 1
  fi
  sed -i.bak -E "s/^VERSION\s*=.*/VERSION = \"$ver\"/" "$CENTER_CONFIG"
  rm -f "${CENTER_CONFIG}.bak"
}

can_build_platform() {
  local plat="$1"
  local host
  host="$(uname -m)"
  case "$plat" in
    linux-x64)
      if [[ "$host" != "x86_64" ]]; then
        printf 'Skip linux-x64: host is %s\n' "$host" >&2
        return 1
      fi
      ;;
  esac
  return 0
}

ver="$(read_version)"
set_center_version "$ver"

step "Version $ver | building Linux platform(s)"
built=()
skipped=()

for plat in "${CENTER_PLATFORMS[@]}"; do
  if ! can_build_platform "$plat"; then
    skipped+=("$plat")
    continue
  fi
  output_name="CenterServer-${ver}-${plat}"
  step "[$plat] -> dist/$output_name"
  "$PACKAGING_DIR/build-center-linux.sh" -Platform "$plat" -Version "$ver" -OutputName "$output_name"
  built+=("$plat")
done

printf '\nCenter Server packaging complete\n'
for plat in "${built[@]}"; do
  output_name="CenterServer-${ver}-${plat}"
  printf '  [%s] %s/dist/%s\n' "$plat" "$ROOT_DIR" "$output_name"
  if [[ -f "$ROOT_DIR/dist/${output_name}.tar.gz" ]]; then
    printf '  [%s] %s/dist/%s.tar.gz\n' "$plat" "$ROOT_DIR" "$output_name"
  fi
done

if ((${#skipped[@]} > 0)); then
  printf '\nSkipped on this machine: %s\n' "${skipped[*]}"
fi

if ((${#built[@]} == 0)); then
  echo "No platforms built on this host." >&2
  exit 1
fi
