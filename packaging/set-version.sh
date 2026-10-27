#!/bin/sh
# Sets the version everywhere it is written: CLI, packages, helper. A test checks they agree.
# usage: packaging/set-version.sh 0.1.0
set -eu
v="${1:?usage: packaging/set-version.sh X.Y.Z}"
echo "$v" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "not a version: $v" >&2; exit 2; }
root=$(cd "$(dirname "$0")/.." && pwd)
sed -i '' "s/^export const VERSION = \".*\";/export const VERSION = \"$v\";/" "$root/packages/vodca/src/version.ts"
sed -i '' "s/^let helperVersion = \".*\"/let helperVersion = \"$v\"/" "$root/helper/Sources/VodcaHelper/main.swift"
for p in "$root/package.json" "$root/packages/vodca/package.json" "$root/packages/client/package.json"; do
  grep -q '"version"' "$p" && sed -i '' "s/^  \"version\": \".*\",/  \"version\": \"$v\",/" "$p"
done
echo "$v"
