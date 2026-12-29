#!/bin/sh
# Installs or updates SolidShape on a Mac or Linux computer and starts it in the background. In a terminal:
#   curl -fsSL https://raw.githubusercontent.com/1stMidnight1/solidshape/master/install.sh | sh
set -eu
main() {
  dir="${SOLIDSHAPE_HOME:-$HOME/solidshape}"
  temp="$(mktemp -d)"
  trap 'rm -rf "$temp"' EXIT

  # Node.js: the one that is installed, or a copy just for SolidShape.
  own="$dir/bin/node/bin/node"
  node="$(command -v node || true)"
  [ -x "$own" ] && node="$own"
  if [ -z "$node" ] || [ "$("$node" -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    echo 'Downloading Node.js...'
    case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo 'Install Node.js 22 or newer first: https://nodejs.org' >&2; exit 1 ;; esac
    case "$(uname -m)" in arm64 | aarch64) arch=arm64 ;; *) arch=x64 ;; esac
    from='https://nodejs.org/dist/latest-v24.x'
    curl -fsSL "$from/SHASUMS256.txt" -o "$temp/sums"
    line="$(grep -E " node-v[0-9.]+-$os-$arch\.tar\.gz\$" "$temp/sums")"
    name="$(echo "$line" | awk '{print $2}')"
    curl -fsSL "$from/$name" -o "$temp/$name"
    if command -v shasum >/dev/null; then sum="$(shasum -a 256 "$temp/$name")"; else sum="$(sha256sum "$temp/$name")"; fi
    [ "${sum%% *}" = "${line%% *}" ] || { echo 'The download is damaged. Run the installer again.' >&2; exit 1; }
    rm -rf "$dir/bin/node"
    mkdir -p "$dir/bin/node"
    tar -xzf "$temp/$name" -C "$dir/bin/node" --strip-components 1
    node="$own"
  fi

  if [ -d "$dir/.git" ]; then
    git -C "$dir" pull --ff-only
    "$node" "$dir/setup.mjs" --start
  else
    echo 'Downloading SolidShape...'
    curl -fsSL 'https://github.com/1stMidnight1/solidshape/archive/refs/heads/master.tar.gz' | tar -xz -C "$temp"
    "$node" "$temp/solidshape-master/setup.mjs" --into "$dir" --start
  fi
}
# Called at the end, so that a download that breaks off does nothing.
main
