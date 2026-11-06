#!/bin/sh
# Rebuilds dist/release/SHA256SUMS from the current version's zips on disk: one line per file,
# replaced atomically, never appended to (review 13). Run by release.sh; safe to run on its own.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
version="${VODCA_VERSION:-$(node -p "require('$root/packages/vodca/package.json').version")}"
out="${VODCA_RELEASE_DIR:-$root/dist/release}"
cd "$out"
set -- VoDCA-"$version"-*.zip
[ -e "$1" ] || { echo "no zips for $version in $out" >&2; exit 1; }
tmp="SHA256SUMS.$$"
shasum -a 256 "$@" > "$tmp"
mv "$tmp" SHA256SUMS
cat SHA256SUMS
